// The preview has only a placeholder key. Only this loopback gateway can authorize billable requests.
import { createServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';

const panel = JSON.parse(readFileSync('tests/fixtures/unseen-panel-2026-12-14.json','utf8'));
const turns = panel.flatMap(c => c.turns);
const input = turns.reduce((sum,t) => sum + 4000 + Math.ceil(Buffer.byteLength(t.text)/3), 0);
const output = turns.length * 750;
const cost = (i,o) => (i*0.4 + o*1.6)/1e6;
console.log({ turns:turns.length, input, output, estimatedUSD:cost(input,output).toFixed(2), capUSD:2 });
if (!process.argv.includes('--live')) process.exit(0);

const key = process.env.PANEL_GATEWAY_KEY;
if (!key || process.env.PANEL_ISOLATED !== 'yes') throw Error('Requires an isolated local preview and separate gateway key');
let reserved = 0;
let denied = false;
const gateway = createServer(async (req,res) => {
  try {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions' || req.headers.authorization !== 'Bearer panel-placeholder') throw Error();
    let raw = '';
    req.setEncoding('utf8');
    for await (const part of req) {
      raw += part;
      if (raw.length > 100000) throw Error();
    }
    const body = JSON.parse(raw);
    if (body.model !== 'gpt-4.1-mini' || body.stream || body.tools || body.functions || body.audio ||
        body.prediction || body.web_search_options || (body.n ?? 1) !== 1 ||
        !Array.isArray(body.messages) || body.messages.some(m => typeof m.content !== 'string')) throw Error();
    // Reserve before sending, including retries and failures. No refunds. Plain text only.
    const limit = Math.min(4096,body.max_completion_tokens ?? body.max_tokens ?? 4096);
    if (!Number.isSafeInteger(limit) || limit < 1) throw Error();
    const charge = cost(Buffer.byteLength(raw) + 4096 + 100 * body.messages.length,limit);
    if (reserved + charge > 2) throw Error();
    reserved += charge;
    const upstream = await fetch('https://api.openai.com/v1/chat/completions', {
      method:'POST', redirect:'error', headers:{ Authorization:'Bearer '+key,'Content-Type':'application/json' },
      body:JSON.stringify({ model:body.model,messages:body.messages.map(({role,content}) => ({role,content})),
        temperature:body.temperature,response_format:body.response_format, max_completion_tokens:limit, service_tier:'default' }),
    });
    if (!upstream.ok) throw Error();
    res.writeHead(200,{'Content-Type':'application/json'}).end(await upstream.text());
  } catch {
    denied = true;
    res.writeHead(403).end();
  }
});
gateway.listen(4892,'127.0.0.1');
await once(gateway,'listening');
try {
  const rows = [];
  for (const c of panel) {
    const conversationHistory = [];
    const turns = [];
    let state = {};
    for (const t of c.turns) {
      const response = await fetch('http://127.0.0.1:4891/api/meal-assistant', {
        method:'POST', redirect:'error',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({message:t.text,context:{},state,conversationHistory}),
      });
      if (denied || !response.ok) throw Error('Stopped on preview error or gateway refusal. No partial score.');
      const b = await response.json();
      state = b.next_state;
      conversationHistory.push({role:'user',text:t.text},{role:'assistant',text:b.assistant_reply ?? ''});
      turns.push({...t,asked:Boolean(b.should_ask_clarification || b.clarification_question),
        actual:(b.meal?.items ?? []).map(i => ({name:i.food_name, qty:i.quantity, unit:i.unit, kcal:i.calories,label:i.confidence_label}))});
    }
    rows.push({id:c.id,turns});
  }
  if (!reserved) throw Error('Preview never called the gateway');
  writeFileSync('tmp/live-panel.json',JSON.stringify(rows),{flag:'wx'});
} finally { gateway.close(); console.log({reservedUSD:reserved}); }
