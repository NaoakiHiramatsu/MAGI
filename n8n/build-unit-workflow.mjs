// Generates MAGI_unit_workflow.json (one unit per webhook call) from MAGI_decision_system.json,
// so persona prompts / models / Ollama URL stay identical between the two workflows.
// Usage: node n8n/build-unit-workflow.mjs
import fs from 'node:fs';

const SRC = 'MAGI_decision_system.json';
const OUT = 'MAGI_unit_workflow.json';
const KEEP_ALIVE = process.env.KEEP_ALIVE ?? '0';

const wf = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const cfg = Object.fromEntries(
  wf.nodes.find((n) => n.name === '議題整形').parameters.assignments.assignments.map((a) => [a.name, a.value]),
);

function bodyOf(nodeName) {
  const expr = wf.nodes
    .find((n) => n.name === nodeName)
    .parameters.jsonBody.replace(/^=\{\{\s*/, '')
    .replace(/\s*\}\}$/, '');
  const $ = () => ({ item: { json: { ...cfg, proposal: '__PROPOSAL__' } } });
  return JSON.parse(new Function('$', `return ${expr}`)($));
}

const PERSONA = { 'MELCHIOR-1': '科学者', 'BALTHASAR-2': '母', 'CASPER-3': '女' };
const units = {};
let format;
for (const name of Object.keys(PERSONA)) {
  const b = bodyOf(name);
  format = b.format;
  units[name] = {
    persona: PERSONA[name],
    model: b.model,
    temperature: b.options?.temperature ?? 0.3,
    ...(b.think !== undefined ? { think: b.think } : {}),
    system: b.messages.find((m) => m.role === 'system').content,
  };
}

const prepCode = `// MAGI 単体審議: 指定ユニット1つ分の Ollama リクエストを組み立てる
const OLLAMA_URL = ${JSON.stringify(cfg.ollama_url)};
// 0 = 推論後すぐモデルをメモリから外す（メモリに載るモデルを常に1つにする）。'5m' などにすると保持する
const KEEP_ALIVE = ${/^\d+$/.test(KEEP_ALIVE) ? KEEP_ALIVE : JSON.stringify(KEEP_ALIVE)};
const FORMAT = ${JSON.stringify(format)};
const UNITS = ${JSON.stringify(units, null, 2)};

const body = $input.first().json.body || {};
const unit = String(body.unit || '');
const proposal = String(body.proposal || '').trim();
const u = UNITS[unit];
if (!u) throw new Error('unknown unit: ' + unit);
if (!proposal) throw new Error('proposal is empty');

const request = {
  model: u.model,
  stream: false,
  keep_alive: KEEP_ALIVE,
  format: FORMAT,
  options: { temperature: u.temperature },
  messages: [
    { role: 'system', content: u.system },
    { role: 'user', content: '【審議議題】\\n' + proposal },
  ],
};
if (u.think !== undefined) request.think = u.think;

return [{ json: { unit, persona: u.persona, model: u.model, proposal, ollama_url: OLLAMA_URL, request } }];
`;

const parseCode = `// MAGI 単体審議: Ollama の応答を1ユニット分の結果に整形する
const cfg = $('単体整形').first().json;
const res = $input.first().json || {};

function parse(raw) {
  if (!raw) return null;
  const text = String(raw).replace(/<think>[\\s\\S]*?<\\/think>/g, '').trim();
  const m = text.match(/\\{[\\s\\S]*\\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch (e) { return null; }
}
function thinkingOf(r) {
  const m = (r && r.message) || {};
  if (m.thinking) return String(m.thinking).trim() || null;
  const t = String(m.content || '').match(/<think>([\\s\\S]*?)<\\/think>/);
  return t ? (t[1].trim() || null) : null;
}

const p = parse(res.message && res.message.content);
const v = p ? String(p.vote || '').toLowerCase() : '';
const vote = /承認|賛成|可決|approve|yes/.test(v) ? '承認'
           : /否決|反対|却下|reject|no/.test(v) ? '否決' : '棄権';
const err = res.error ? (res.error.message || JSON.stringify(res.error)) : '応答を解析できません';

return [{
  json: {
    unit: cfg.unit,
    persona: cfg.persona,
    model: res.model || null,
    vote,
    confidence: p ? (Number(p.confidence) || 0) : 0,
    reason: p ? String(p.reason || '') : '応答エラー: ' + err,
    thinking: thinkingOf(res),
    proposal: cfg.proposal,
    decided_at: new Date().toISOString(),
  },
}];
`;

const id = (n) => `b2000000-0000-4000-8000-00000000000${n}`;
const out = {
  name: 'MAGI 単体審議 (Ollama)',
  nodes: [
    {
      parameters: { httpMethod: 'POST', path: 'magi-unit', responseMode: 'responseNode', options: {} },
      id: id(1),
      name: '単体議題受付',
      type: 'n8n-nodes-base.webhook',
      typeVersion: 2,
      position: [0, 300],
      webhookId: '7a1c2b30-4e5f-4a6b-8c7d-magiunit0001',
    },
    {
      parameters: { jsCode: prepCode },
      id: id(2),
      name: '単体整形',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [220, 300],
    },
    {
      parameters: {
        method: 'POST',
        url: '={{ $json.ollama_url }}/api/chat',
        sendBody: true,
        specifyBody: 'json',
        jsonBody: '={{ JSON.stringify($json.request) }}',
        options: { timeout: 300000 },
      },
      id: id(3),
      name: 'Ollama 推論',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [440, 300],
      onError: 'continueRegularOutput',
    },
    {
      parameters: { jsCode: parseCode },
      id: id(4),
      name: '単体集計',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [660, 300],
    },
    {
      parameters: { respondWith: 'firstIncomingItem', options: {} },
      id: id(5),
      name: '単体回答',
      type: 'n8n-nodes-base.respondToWebhook',
      typeVersion: 1.1,
      position: [880, 300],
    },
  ],
  connections: {
    単体議題受付: { main: [[{ node: '単体整形', type: 'main', index: 0 }]] },
    単体整形: { main: [[{ node: 'Ollama 推論', type: 'main', index: 0 }]] },
    'Ollama 推論': { main: [[{ node: '単体集計', type: 'main', index: 0 }]] },
    単体集計: { main: [[{ node: '単体回答', type: 'main', index: 0 }]] },
  },
  settings: { executionOrder: 'v1' },
  pinData: {},
};

fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${OUT} (keep_alive=${KEEP_ALIVE})`);
