import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { it, vi } from 'vitest';
import { gradeMenuPhoto, menuPhotos } from './fixtures/menu-photos.mjs';
import { ReplayStore, withReplay } from '@/lib/testing/replay-fetch';

// Sends real menu photos through the menu scan route with the real AI. Costs money, so it only runs when
// MENU_PHOTOS_STORE is set, and nothing goes out unless MENU_PHOTOS_LIVE_USD allows it.
const storeDir = process.env.MENU_PHOTOS_STORE;
const liveUsd = Number(process.env.MENU_PHOTOS_LIVE_USD) || 0;

vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: vi.fn(async () => null), hasDatabaseConnectionString: () => false }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: vi.fn(async () => null), aiLogIdentity: () => 'anon' }));

it.skipIf(!storeDir)('reads real menu photos', async () => {
  const dir = storeDir!;
  mkdirSync(dir, { recursive: true });
  const store = new ReplayStore(dir, 'replay', { maxLiveCalls: liveUsd ? menuPhotos.length : 0, maxLiveUsd: liveUsd });
  if (!liveUsd) vi.stubEnv('OPENAI_API_KEY', 'offline-placeholder');
  const network = globalThis.fetch;
  let raw = '';
  const ai = withReplay(network, store, 'replay');
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await ai(input, init);
    raw = await response.clone().text();
    return response;
  });
  const { POST } = await import('@/app/api/menu-scan/route');
  const out = `${dir}/results.jsonl`;
  writeFileSync(out, '');
  // One at a time, so the budget is checked against what every earlier photo really cost.
  for (const photo of menuPhotos) {
    if (store.stats.openaiBlocked) break;
    raw = '';
    const imageBase64 = readFileSync(`${process.env.MENU_PHOTOS_DIR}/${photo.id}.jpg`).toString('base64');
    const started = Date.now();
    const response = await POST(new Request('http://localhost/api/menu-scan', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-macromesh-ai-consent': 'granted' },
      body: JSON.stringify({ imageBase64, mimeType: 'image/jpeg' }),
    }));
    const body = await response.json();
    const grade = gradeMenuPhoto(photo, body.dishes ?? []);
    console.log(photo.id, response.status, body.code ?? '', `${Date.now() - started} ms`, `${grade.found}/${grade.total}`, `extra ${grade.extra.length}`);
    appendFileSync(out, `${JSON.stringify({ id: photo.id, status: response.status, ms: Date.now() - started, grade, body, raw })}\n`);
  }
  console.log(JSON.stringify(store.stats));
}, 1_500_000);
