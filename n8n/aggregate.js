// MAGI 決議集計
const units = [
  { id: 'MELCHIOR-1', persona: '科学者' },
  { id: 'BALTHASAR-2', persona: '母' },
  { id: 'CASPER-3', persona: '女' },
];
const cfg = $('議題整形').first().json;

// <think>タグや前後の余計な文字を除いてJSONを取り出す
function parse(raw) {
  if (!raw) return null;
  const text = String(raw).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch (e) { return null; }
}

// 思考ログ: Ollama の message.thinking、または content 内の <think> を取り出す
function thinkingOf(res) {
  const m = (res && res.message) || {};
  if (m.thinking) return String(m.thinking).trim() || null;
  const t = String(m.content || '').match(/<think>([\s\S]*?)<\/think>/);
  return t ? (t[1].trim() || null) : null;
}

const results = units.map(u => {
  let res = {};
  try { res = $(u.id).first().json || {}; } catch (e) { res = {}; }
  const p = parse(res.message && res.message.content);
  // 小型モデル向け：表記ゆれを吸収
  const v = p ? String(p.vote || '').toLowerCase() : '';
  const vote = /承認|賛成|可決|approve|yes/.test(v) ? '承認'
             : /否決|反対|却下|reject|no/.test(v) ? '否決' : '棄権';
  const err = res.error ? (res.error.message || JSON.stringify(res.error)) : '応答を解析できません';
  return {
    unit: u.id,
    persona: u.persona,
    model: res.model || null,
    vote,
    confidence: p ? (Number(p.confidence) || 0) : 0,
    reason: p ? String(p.reason || '') : '応答エラー: ' + err,
    thinking: thinkingOf(res),
  };
});

const approve = results.filter(r => r.vote === '承認').length;
const reject = results.filter(r => r.vote === '否決').length;
const abstain = 3 - approve - reject;
const rule = cfg.rule === 'unanimous' ? 'unanimous' : 'majority';
const need = rule === 'unanimous' ? 3 : 2;
const decision = approve >= need ? '可決' : '否決';

const display = [
  '━━━━━━ MAGI SYSTEM ━━━━━━',
  '議題: ' + cfg.proposal,
  ...results.map(r => r.unit.padEnd(12) + ' [' + r.persona + '] ' + r.vote + ' (' + r.confidence + ')  ' + r.reason),
  '━━━━━━━━━━━━━━━━━━━━━',
  '決議: ' + decision + '  (承認' + approve + ' / 否決' + reject + ' / 棄権' + abstain + '  規則: ' + (rule === 'unanimous' ? '全会一致' : '多数決') + ')',
].join('\n');

return [{
  json: {
    proposal: cfg.proposal,
    rule,
    decision,
    approve,
    reject,
    abstain,
    units: results,
    display,
    decided_at: new Date().toISOString(),
  },
}];
