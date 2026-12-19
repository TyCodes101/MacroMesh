import { mkdirSync, writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { draftReview, reportFixture } from './report-fixture.mjs';

const args = process.argv.slice(2);
const id = args.includes('--fixture') ? args[args.indexOf('--fixture')+1] : undefined;
const take = args.includes('--limit') ? Number(args[args.indexOf('--limit')+1]) : 10;
if (!process.env.DATABASE_URL || !Number.isInteger(take) || take < 1 || take > 100 || (args.includes('--fixture') && !id)) {
  console.error('Supply a read-only DATABASE_URL and --limit 1..100 or --fixture <id>.');
  process.exit(1);
}
const client = new PrismaClient();
const clean = value => String(value ?? '').replace(/[^\p{L}\p{N} .,_/-]/gu,' ').slice(0,200);
try {
  const rows = await client.$transaction(async db => {
    await db.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    return db.appEvent.findMany({ where:{ name:'food_reported', ...(id ? {id} : {}) },
      select:{ id:true, props:true }, orderBy:{ createdAt:'desc' }, take });
  });
  if (id) {
    if (!rows.length) throw Error();
    const fixture = reportFixture(rows[0].props);
    const dir = 'tests/fixtures/reports';
    mkdirSync(dir,{recursive:true});
    const path = dir+'/'+fixture.id+'.json';
    writeFileSync(path,JSON.stringify(fixture,null,2)+'\n',{flag:'wx'});
    console.log(JSON.stringify({ draftFoodHotfix: draftReview(fixture) }));
    console.log(path,'Review food words and supply an independent expected answer before grading.');
  } else {
    console.table(rows.map(({id,props:p}) => ({ id, reason:clean(p.reason), food:clean(p.foodKey),
      source:clean(p.sourceType ?? p.rung), label:clean(p.decision?.label ?? p.label),
      amount:clean(p.decision ? [p.decision.quantity,p.decision.unit,p.decision.basis].join(' ') : ''),
      note:clean(p.note) })));
  }
} catch {
  console.error('Could not read or anonymize report. Check connection, report ID and approved food words.');
  process.exitCode = 1;
} finally { await client.$disconnect(); }
