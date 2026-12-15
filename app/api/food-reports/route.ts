import { z } from 'zod';

import { boundedJson, bodyErrorResponse } from '@/lib/rate-limit/body';
import { limitRequest } from '@/lib/rate-limit/policy';
import { prisma } from '@/lib/prisma';
import { getCurrentUserId } from '@/lib/current-user';
import { foodKey, rungForSource, reportReasons } from '@/lib/nutrition/trust/feedback';

// The optional note on a "wrong food" report. The report itself is a food_reported event on
// /api/events; this stores only what the person chose to type, up to 200 characters.
const report = z.object({
  installId: z.string().uuid(),
  path: z.enum(['search', 'chat', 'barcode']),
  reason: z.enum(reportReasons),
  foodKey: z.string().max(80).regex(/^[a-z0-9 ]*$/),
  note: z.string().trim().min(1).max(200),
});


const saved = z.object({
  mealId: z.string().min(1).max(128), food: z.string().trim().min(1).max(512),
  reason: z.enum(reportReasons), platform: z.enum(['web', 'ios']), note: z.string().trim().max(200).optional(),
});
const evidence = z.object({ items:z.array(z.object({
  food:z.string(), quantity:z.number(), unit:z.string().nullable(), calories:z.number(),
  label:z.string().nullish(), basis:z.string().nullish(), grams:z.number().nullish(),
  scale:z.number().nullish(), source:z.string().nullish(),
  steps:z.array(z.object({code:z.string(),value:z.string()})).optional(),
})) });

async function reportSaved(request: Request, input: z.infer<typeof saved>) {
  const userId = await getCurrentUserId();
  if (!userId) return Response.json({ accepted:false }, { status:401 });
  const limited = await limitRequest(request.headers, 'events', userId);
  if (limited) return limited;
  const meal = await prisma.meal.findFirst({
    where: { id:input.mealId, userId },
    select: {
      items:{ where:{ foodName:input.food }, select:{ foodName:true, quantity:true, unit:true, calories:true, nutritionSourceType:true, nutritionSourceName:true } },
      decisions:{ orderBy:{ createdAt:'desc' }, take:1, select:{ snapshot:true } },
    },
  });
  const item = meal?.items[0];
  if (!item || meal?.items.length !== 1) return Response.json({ accepted:false }, { status:404 });
  const snapshot = evidence.safeParse(meal.decisions[0]?.snapshot);
  const matches = snapshot.data?.items.filter(i => i.food === item.foodName && i.quantity === item.quantity && i.unit === item.unit);
  const decision = matches?.length === 1 ? matches[0] : null;
  const label = decision?.label;
  const note = input.note?.replaceAll('\0','');
  await prisma.appEvent.create({ data:{
    installId:crypto.randomUUID(), name:'food_reported', platform:input.platform, occurredAt:new Date(),
    props:{
      reason:input.reason, foodKey:foodKey(item.foodName), sourceType:decision?.source ?? item.nutritionSourceType,
      rung:rungForSource(item.nutritionSourceType,item.nutritionSourceName),
      label:label === 'Verified' || label === 'Matched' ? 'verified' : label === 'Estimated' ? 'estimate' : 'review',
      ...(note ? {note} : {}),
      decision:decision ?? { food:item.foodName, quantity:item.quantity, unit:item.unit, calories:item.calories, label:null },
    },
  } });
  return Response.json({accepted:true}, {status:202});
}

export async function POST(request: Request) {
  try {
    const body = z.union([saved,report]).safeParse(await boundedJson(request, 4 * 1024));
    if (!body.success) return Response.json({ error: 'Invalid report.' }, { status: 400 });
    if ('mealId' in body.data) {
      if (!process.env.DATABASE_URL) return Response.json({accepted:false}, {status:503});
      return await reportSaved(request, body.data);
    }
    const installId = body.data.installId.toLowerCase();
    const limited = await limitRequest(request.headers, 'events', installId);
    if (limited) return limited;
    if (!process.env.DATABASE_URL) return Response.json({ accepted: false }, { status: 202 });
    try {
      await prisma.appEvent.create({
        data: {
          installId,
          name: 'food_report_note',
          platform: 'ios',
          occurredAt: new Date(),
          props: { path: body.data.path, reason: body.data.reason, foodKey: body.data.foodKey, note: body.data.note.replace(/\u0000/g, '') },
        },
      });
    } catch {
      console.warn('food_reports.storage_unavailable');
      return Response.json({ accepted: false }, { status: 202 });
    }
    return Response.json({ accepted: true }, { status: 202 });
  } catch (error) {
    return bodyErrorResponse(error) ?? Response.json({ error: 'Invalid report.' }, { status: 400 });
  }
}
