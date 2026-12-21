// Writes magi.config.json (models, temperatures, persona prompts, search terms, URLs)
// into MAGI_workflow.json, so that file is the only place you edit.
//   npm run apply-config            rewrite MAGI_workflow.json
//   npm run apply-config -- --check exit 1 if MAGI_workflow.json is out of date
// After applying: re-import MAGI_workflow.json into n8n and Publish it.
// The UI reads magi.config.json directly (model names on idle panels, predicted queries).
import fs from 'node:fs';

const CONFIG = 'magi.config.json';
const WORKFLOW = 'MAGI_workflow.json';
const CHECK = process.argv.includes('--check');
const UNIT_IDS = ['MELCHIOR-1', 'BALTHASAR-2', 'CASPER-3'];

const fail = (msg) => {
  console.error(`[apply-config] ERROR: ${msg}`);
  process.exit(1);
};

const cfg = JSON.parse(fs.readFileSync(CONFIG, 'utf8'));
const wfText = fs.readFileSync(WORKFLOW, 'utf8');
const wf = JSON.parse(wfText);

// ---- validate ----
if (!/^https?:\/\//.test(cfg.ollamaUrl || '')) fail('ollamaUrl must be an http(s) URL');
if (!/^https?:\/\//.test(cfg.searxngUrl || '')) fail('searxngUrl must be an http(s) URL');
if (!(typeof cfg.keepAlive === 'number' || typeof cfg.keepAlive === 'string')) fail('keepAlive must be a number (0) or a string like "5m"');
for (const id of UNIT_IDS) {
  const u = cfg.units?.[id];
  if (!u) fail(`units.${id} is missing`);
  for (const k of ['model', 'persona', 'system', 'searchTerms']) {
    if (typeof u[k] !== 'string' || !u[k].trim()) fail(`units.${id}.${k} must be a non-empty string`);
  }
  if (typeof u.temperature !== 'number' || u.temperature < 0 || u.temperature > 2) fail(`units.${id}.temperature must be 0-2`);
  if (u.think !== undefined && typeof u.think !== 'boolean') fail(`units.${id}.think must be true/false (or omitted)`);
}

// ---- rewrite the constants at the top of the code nodes ----
function node(name) {
  const n = wf.nodes.find((x) => x.name === name);
  if (!n) fail(`node "${name}" not found in ${WORKFLOW}`);
  return n;
}
function replaceOnce(src, re, value, what) {
  if (!re.test(src)) fail(`${what} not found (was the node code restructured?)`);
  return src.replace(re, () => value);
}

const units = {};
for (const id of UNIT_IDS) {
  const u = cfg.units[id];
  units[id] = {
    persona: u.persona,
    model: u.model,
    temperature: u.temperature,
    ...(u.think !== undefined ? { think: u.think } : {}),
    system: u.system,
  };
}
const prep = node('単体整形');
let code = prep.parameters.jsCode;
code = replaceOnce(code, /^const OLLAMA_URL = .*;$/m, `const OLLAMA_URL = ${JSON.stringify(cfg.ollamaUrl)};`, 'OLLAMA_URL');
code = replaceOnce(code, /^const KEEP_ALIVE = .*;$/m, `const KEEP_ALIVE = ${JSON.stringify(cfg.keepAlive)};`, 'KEEP_ALIVE');
code = replaceOnce(code, /^const UNITS = \{[\s\S]*?\n\};$/m, `const UNITS = ${JSON.stringify(units, null, 2)};`, 'UNITS');
prep.parameters.jsCode = code;

const pad = Math.max(...UNIT_IDS.map((id) => id.length)) + 3;
const terms = UNIT_IDS.map((id) => `  ${`'${id}':`.padEnd(pad)} ${JSON.stringify(cfg.units[id].searchTerms).replace(/^"|"$/g, "'")}, // ${cfg.units[id].persona}`).join('\n');
const query = node('検索語生成');
let qcode = query.parameters.jsCode;
qcode = replaceOnce(qcode, /^const SEARXNG_URL = .*;$/m, `const SEARXNG_URL = ${JSON.stringify(cfg.searxngUrl)};`, 'SEARXNG_URL');
qcode = replaceOnce(qcode, /^const ADD_TERMS = \{[\s\S]*?\n\};$/m, `const ADD_TERMS = {\n${terms}\n};`, 'ADD_TERMS');
query.parameters.jsCode = qcode;

const out = JSON.stringify(wf, null, 2) + '\n';
const summary = UNIT_IDS.map((id) => `${id}=${cfg.units[id].model}`).join('  ');
if (CHECK) {
  if (out.replace(/\r\n/g, '\n') !== wfText.replace(/\r\n/g, '\n')) fail(`${WORKFLOW} is out of date: run npm run apply-config`);
  console.log(`[apply-config] ${WORKFLOW} is up to date (${summary})`);
} else if (out.replace(/\r\n/g, '\n') === wfText.replace(/\r\n/g, '\n')) {
  console.log(`[apply-config] no changes (${summary})`);
} else {
  fs.writeFileSync(WORKFLOW, out);
  console.log(`[apply-config] updated ${WORKFLOW} (${summary})`);
  console.log('[apply-config] next: re-import MAGI_workflow.json into n8n and Publish it.');
}
