// Generates MAGI_search_workflow.json: POST /webhook/magi-search
// proposal -> per-unit query (code only, no LLM) -> SearXNG -> trimmed results + context text per unit.
// Usage: node n8n/build-search-workflow.mjs        (env SEARXNG_URL overrides http://searxng:8080)
import fs from 'node:fs';

const OUT = 'MAGI_search_workflow.json';
const SEARXNG_URL = (process.env.SEARXNG_URL || 'http://searxng:8080').replace(/\/+$/, '');

const queryCode = `// MAGI 外部参照: 議題からユニットごとの検索語を作る（モデルは使わない）
// 検索語 = 議題の基本語（記号を除いて先頭 BASE_MAX_CHARS 字）＋ 人格ごとの追加語
const SEARXNG_URL = ${JSON.stringify(SEARXNG_URL)};
const BASE_MAX_CHARS = 60;
const ADD_TERMS = {
  'MELCHIOR-1': 'データ 統計 費用',   // 科学者：データと費用対効果
  'BALTHASAR-2': 'リスク 安全 影響',  // 母：安全とリスク
  'CASPER-3': '評判 口コミ 体験談',   // 女：人の受け止め方
};
// 空白に置き換える記号・括弧（% や数字は検索に効くので残す）
const SYMBOLS = /[\\r\\n\\t「」『』（）()\\[\\]{}【】〔〕〈〉《》<>＜＞"'“”‘’・、。，．,.!?！？:：;；\\/\\\\|#＃*＊~〜…_=+＋^]/g;

const body = $input.first().json.body || {};
const proposal = String(body.proposal || '').trim();
if (!proposal) throw new Error('proposal is empty');

const wanted = Array.isArray(body.units) && body.units.length ? body.units.map(String) : Object.keys(ADD_TERMS);
const units = wanted.filter((u, i) => ADD_TERMS[u] && wanted.indexOf(u) === i);
if (!units.length) throw new Error('no known units in: ' + wanted.join(','));

const base = Array.from(proposal.replace(SYMBOLS, ' ').replace(/\\s+/g, ' ').trim())
  .slice(0, BASE_MAX_CHARS).join('').trim();

return units.map((unit) => ({
  json: { unit, query: (base + ' ' + ADD_TERMS[unit]).trim(), proposal, searxng_url: SEARXNG_URL },
}));
`;

const shapeCode = `// MAGI 外部参照: SearXNG の結果を上位件数・文字数で絞り、ユニットごとの context を組み立てる
const MAX_RESULTS = 5;    // 1ユニットあたりの件数
const MAX_SNIPPET = 200;  // 要約文1件の長さ
const MAX_TITLE = 80;     // タイトルの長さ
const MAX_CONTEXT = 1500; // context 全体の長さ

const reqs = $('検索語生成').all();
const res = $input.all();

// 【】は単体審議の見出しに使うので置き換える（見出しの偽装を防ぐ）
const clean = (s) => String(s || '').replace(/【/g, '〔').replace(/】/g, '〕').replace(/\\s+/g, ' ').trim();
const cut = (s, n) => { const a = Array.from(s); return a.length > n ? a.slice(0, n - 1).join('') + '…' : s; };
const errText = (e) => (typeof e === 'string' ? e : (e && (e.message || e.description)) || JSON.stringify(e));

const units = {};
reqs.forEach((req, i) => {
  const { unit, query } = req.json;
  const j = (res[i] && res[i].json) || {};
  let error = null;
  let raw = [];

  if (j.error) {
    const m = errText(j.error);
    error = /403/.test(m) ? 'SearXNGのJSON出力が無効 (403)' : 'SearXNGに接続できません: ' + m;
  } else {
    const status = Number(j.statusCode) || 200;
    let data = j.body !== undefined ? j.body : j;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { /* not JSON */ } }
    if (status === 403) error = 'SearXNGのJSON出力が無効 (403)';
    else if (status >= 400) error = 'SearXNG HTTP ' + status;
    else if (!data || typeof data !== 'object' || !Array.isArray(data.results)) error = 'SearXNGの応答を解析できません';
    else raw = data.results;
  }

  // 重複URLを除き、http(s) のものだけ上位から採用。context が上限を超える手前で打ち切る
  const results = [];
  const blocks = [];
  let length = 0;
  const seen = new Set();
  for (const r of raw) {
    if (results.length >= MAX_RESULTS) break;
    const url = String((r && r.url) || '');
    if (!/^https?:\\/\\//i.test(url) || seen.has(url)) continue;
    const title = cut(clean(r.title) || url, MAX_TITLE);
    const snippet = cut(clean(r.content), MAX_SNIPPET);
    const id = results.length + 1;
    let block = '[' + id + '] ' + title + (snippet ? '\\n' + snippet : '');
    const add = (blocks.length ? 2 : 0) + block.length;
    if (length + add > MAX_CONTEXT) {
      if (blocks.length) break;
      block = cut(block, MAX_CONTEXT);
    }
    seen.add(url);
    results.push({ id, title, url, snippet, engine: String((r && (r.engine || (r.engines || [])[0])) || '') });
    blocks.push(block);
    length += (blocks.length > 1 ? 2 : 0) + block.length;
  }

  units[unit] = { query, results, context: blocks.join('\\n\\n'), error };
});

return [{
  json: {
    proposal: reqs.length ? reqs[0].json.proposal : '',
    searched_at: new Date().toISOString(),
    units,
  },
}];
`;

const id = (n) => `c3000000-0000-4000-8000-00000000000${n}`;
const out = {
  name: 'MAGI 外部参照 (SearXNG)',
  nodes: [
    {
      parameters: { httpMethod: 'POST', path: 'magi-search', responseMode: 'responseNode', options: {} },
      id: id(1),
      name: '検索議題受付',
      type: 'n8n-nodes-base.webhook',
      typeVersion: 2,
      position: [0, 300],
      webhookId: '9d4e1f20-6a7b-4c8d-9e0f-magisearch01',
    },
    {
      parameters: { jsCode: queryCode },
      id: id(2),
      name: '検索語生成',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [220, 300],
    },
    {
      parameters: {
        url: '={{ $json.searxng_url }}/search',
        sendQuery: true,
        queryParameters: {
          parameters: [
            { name: 'q', value: '={{ $json.query }}' },
            { name: 'format', value: 'json' },
            { name: 'language', value: 'ja' },
            { name: 'safesearch', value: '1' },
          ],
        },
        options: {
          timeout: 15000,
          response: { response: { fullResponse: true, neverError: true } },
        },
      },
      id: id(3),
      name: 'SearXNG検索',
      type: 'n8n-nodes-base.httpRequest',
      typeVersion: 4.2,
      position: [440, 300],
      onError: 'continueRegularOutput',
    },
    {
      parameters: { jsCode: shapeCode },
      id: id(4),
      name: '結果整形',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [660, 300],
    },
    {
      parameters: { respondWith: 'firstIncomingItem', options: {} },
      id: id(5),
      name: '検索回答',
      type: 'n8n-nodes-base.respondToWebhook',
      typeVersion: 1.1,
      position: [880, 300],
    },
  ],
  connections: {
    検索議題受付: { main: [[{ node: '検索語生成', type: 'main', index: 0 }]] },
    検索語生成: { main: [[{ node: 'SearXNG検索', type: 'main', index: 0 }]] },
    SearXNG検索: { main: [[{ node: '結果整形', type: 'main', index: 0 }]] },
    結果整形: { main: [[{ node: '検索回答', type: 'main', index: 0 }]] },
  },
  settings: { executionOrder: 'v1' },
  pinData: {},
};

fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${OUT} (searxng=${SEARXNG_URL})`);
