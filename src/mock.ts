import { MagiError, normalizeResult, normalizeUnit } from './api';
import { buildQuery, UNIT_DEFS } from './config';
import type { DocChunk, DocRef, MagiResult, ParsedDoc, Rule, UnitDocContext, UnitResult, UnitSearch, Vote } from './types';

type Row = [vote: Vote, confidence: number, reason: string];

export interface MockScenario {
  id: string;
  label: string;
  delayMs: number;
  /** MELCHIOR, BALTHASAR, CASPER */
  rows?: [Row, Row, Row];
  error?: () => MagiError;
  /** External reference: the whole /magi-search call fails. */
  searchFail?: boolean;
  /** External reference: these unit indexes get NO SIGNAL (SearXNG error). */
  searchNoSignal?: number[];
}

export const MOCK_SCENARIOS: MockScenario[] = [
  {
    id: 'split',
    label: '承認2・否決1',
    delayMs: 5200,
    rows: [
      ['承認', 82, '導入コストは3年で回収可能と試算される。技術的リスクは既存基盤で十分に管理できる。'],
      ['承認', 64, '現場の負担が減るなら、守るべき人たちのためになる。ただし段階的な導入を条件としたい。'],
      ['否決', 71, '理屈はわかるけど、正直わくわくしない。みんなが本当に使いたいと思うかは疑問。'],
    ],
  },
  {
    id: 'unanimous',
    label: '全会一致で承認',
    delayMs: 4200,
    rows: [
      ['承認', 91, '費用対効果は明白で、失敗時の損失も限定的である。実行を推奨する。'],
      ['承認', 78, '誰も傷つかず、長く続けられる取り組みだと思う。安心して任せられる。'],
      ['承認', 88, 'これは素直にいいと思う。やる人も受け取る人も嬉しくなるはず。'],
    ],
  },
  {
    id: 'reject',
    label: '否決2・承認1',
    delayMs: 6000,
    rows: [
      ['否決', 76, '根拠となるデータが不足しており、成功確率を見積もれない。現時点での実行は非合理的である。'],
      ['否決', 85, '失敗したときに取り返しがつかない。守るべきものを危険にさらす判断はできない。'],
      ['承認', 58, '怖いけど、やらずに後悔するほうが嫌。挑戦する姿勢は大事にしたい。'],
    ],
  },
  {
    id: 'abstain',
    label: '承認1・否決1・棄権1（外部参照：BALTHASAR 断）',
    delayMs: 4800,
    searchNoSignal: [1],
    rows: [
      ['承認', 70, '期待値はわずかに正である。実験的導入としては妥当と判断する。'],
      ['棄権', 0, '応答エラー: 応答を解析できません'],
      ['否決', 66, 'なんだか気が進まない。もっと別のやり方がある気がする。'],
    ],
  },
  {
    id: 'search-fail',
    label: '外部参照失敗（審議は続行）',
    delayMs: 4600,
    searchFail: true,
    rows: [
      ['承認', 68, '入手できる範囲の情報では、費用に見合う効果が見込める。'],
      ['否決', 62, '影響を確かめる材料が足りない。慎重に進めるべきだと思う。'],
      ['承認', 60, 'やってみたい気持ちが勝つ。反応を見ながら直せばいい。'],
    ],
  },
  {
    id: 'err-network',
    label: 'エラー：通信途絶',
    delayMs: 3000,
    error: () => new MagiError('network', 'Failed to fetch'),
  },
  {
    id: 'err-404',
    label: 'エラー：Webhook未登録',
    delayMs: 1500,
    error: () => new MagiError('notfound', 'webhook not registered', 404),
  },
];

const UNITS = ['MELCHIOR-1', 'BALTHASAR-2', 'CASPER-3'];
const PERSONAS = UNIT_DEFS.map((d) => d.persona);
const MODELS = UNIT_DEFS.map((d) => d.model);

/** Sample thinking traces. Only CASPER has one (many small models, e.g. llama3.2, return none). */
const THINKING: (string | null)[] = [
  null,
  null,
  `Okay, let me think about this. The proposal is to move all regular meetings online.

Hmm, logically it saves time. But how does it actually feel? Honestly, an all-online week sounds kind of lonely.
People lose the small chats before and after meetings... that's where a lot of trust is built.

Is it exciting? Not really. Would people be happy? Some would, some would quietly hate it.

I think my gut says no. Confidence maybe around 70. Let me write the reason in Japanese, short and honest.`,
];

/** Sample search hits per unit (example.* domains only). */
const MOCK_HITS: [title: string, url: string, snippet: string][][] = [
  [
    ['業務会議のオンライン化に関する調査レポート 2026', 'https://research.example.com/report/online-meetings', '回答企業の62%が移動コストの削減を確認。会議1回あたりの平均時間は18%短縮した。'],
    ['リモート会議の費用対効果を試算する', 'https://biz.example.jp/articles/remote-roi', '機材とライセンスの初期費用は、出張費の削減により平均14か月で回収できるとの試算。'],
    ['統計で見るハイブリッドワーク', 'https://stats.example.org/hybrid-work', '週2日以上の在宅勤務者は全体の41%。生産性の自己評価は横ばい。'],
    ['会議時間の削減と生産性の関係', 'https://journal.example.net/meeting-time', '会議時間の削減が直接生産性に結びつくかはデータが割れている。'],
    ['オンライン会議ツール比較表', 'https://tools.example.com/compare', '主要5ツールの料金と同時接続数を比較。'],
  ],
  [
    ['オンライン会議の情報漏えいリスクと対策', 'https://security.example.jp/meeting-risk', '録画データの管理不備や、招待URLの共有による第三者参加が主な事故原因。'],
    ['長時間のビデオ会議が心身に与える影響', 'https://health.example.org/video-fatigue', '連続した会議は疲労感を高める。休憩をはさむ運用が推奨される。'],
    ['新人の孤立を防ぐためにできること', 'https://hr.example.com/onboarding-remote', '対面の機会が減ると、新人が質問しづらくなるという声が多い。'],
    ['通信障害時の業務継続計画', 'https://bcp.example.net/network-outage', '回線断に備え、電話会議などの代替手段を決めておくことが重要。'],
  ],
  [
    ['オンライン会議に切り替えた職場の体験談', 'https://voice.example.jp/stories/online', '「通勤がなくなって楽」という声の一方で、「雑談が減って寂しい」という意見も。'],
    ['リモート会議の評判をSNSで調べてみた', 'https://trend.example.com/sns-remote', '肯定的な投稿が55%、否定的な投稿が30%。カメラオフ文化への賛否が分かれる。'],
    ['口コミで人気の会議ツールランキング', 'https://review.example.org/meeting-apps', '使いやすさの評価が高いツールほど、社内の定着率も高い傾向。'],
  ],
];

function contextOf(results: UnitSearch['results']): string {
  return results.map((r) => `[${r.id}] ${r.title}\n${r.snippet}`).join('\n\n');
}

/** Mock of /magi-search. */
export function mockSearch(proposal: string, scenarioId: string, signal: AbortSignal): Promise<Record<string, UnitSearch>> {
  const sc = findScenario(scenarioId);
  return delay(1800, signal).then(() => {
    if (sc.searchFail) throw new MagiError('http', 'HTTP 500', 500);
    const out: Record<string, UnitSearch> = {};
    UNIT_DEFS.forEach((def, i) => {
      const query = buildQuery(proposal, def);
      if (sc.searchNoSignal?.includes(i)) {
        out[def.unit] = { query, results: [], context: '', error: 'SearXNGに接続できません: timeout of 15000ms exceeded' };
        return;
      }
      const results = MOCK_HITS[i].map(([title, url, snippet], k) => ({ id: `W${k + 1}`, title, url, snippet, engine: 'mock' }));
      out[def.unit] = { query, results, context: contextOf(results), error: null };
    });
    return out;
  });
}

/** Web source ids each unit "cites" in the mocks when it gets context. */
const MOCK_CITES = [
  ['W1', 'W2'],
  ['W1', 'W3'],
  ['W1', 'W2'],
];

// ------------------------------------------------------------------ document reference mocks
/** Mock of /magi-document: names containing "broken" fail, "scan" has no text. */
export function mockParse(filename: string, size: number, signal: AbortSignal): Promise<ParsedDoc> {
  const ext = (filename.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
  return delay(900 + Math.min(1500, size / 2000), signal).then((): ParsedDoc => {
    const base = { doc_id: `d-mock-${filename.length}-${size}`, filename, type: ext, size, warnings: [] as string[], stats: {} as Record<string, number> };
    if (/broken/i.test(filename)) {
      return { ...base, status: 'failed' as const, error: 'ファイルが壊れているか、形式が拡張子と一致しません', chunks: [] };
    }
    if (/scan/i.test(filename)) {
      return { ...base, status: 'empty' as const, error: 'テキストを抽出できませんでした（スキャン画像の PDF などは対象外です）', chunks: [], stats: { pages: 3, chunks: 0, chars: 0 } };
    }
    const chunks = MOCK_CHUNKS[ext] ?? MOCK_CHUNKS.txt;
    const chars = chunks.reduce((n, c) => n + c.text.length, 0);
    const warnings = ext === 'xlsx' ? ['計算結果が保存されていない数式セルが 1 個あります（値は推測していません）'] : [];
    return { ...base, status: 'ready' as const, error: null, warnings, chunks, stats: { chunks: chunks.length, chars } };
  });
}

const MOCK_CHUNKS: Record<string, DocChunk[]> = {
  pdf: [
    { n: 1, kind: 'text', heading: null, text: '御見積書　システム導入一式　合計 3,850,000 円（税込）。保守費は年額 420,000 円。', loc: { page: 1 } },
    { n: 2, kind: 'text', heading: null, text: '納期は契約締結後 4 か月。障害時は翌営業日までに一次回答する。', loc: { page: 2 } },
  ],
  xlsx: [
    { n: 1, kind: 'table', heading: 'シート「収支計画」', text: '項目 | 金額\n人件費 | 1,200,000\nサーバー費 | 300,000\n保守費 | 150,000', loc: { sheet: '収支計画', range: 'A2:B4', row_start: 2, row_end: 4 } },
    { n: 2, kind: 'summary', heading: 'シート「収支計画」', text: 'シート「収支計画」 の数値列の集計（コードで計算）\n金額: 件数 3、合計 1,650,000、平均 550,000、最小 150,000、最大 1,200,000', loc: { sheet: '収支計画', range: 'A2:B4', row_start: 2, row_end: 4 } },
  ],
  csv: [
    { n: 1, kind: 'table', heading: 'CSV', text: '部署 | 回答数 | 満足度\n営業 | 40 | 3.2\n開発 | 65 | 4.1', loc: { row_start: 2, row_end: 3 } },
    { n: 2, kind: 'summary', heading: 'CSV', text: 'CSV の数値列の集計（コードで計算）\n回答数: 件数 2、合計 105、平均 52.5', loc: { row_start: 2, row_end: 3 } },
  ],
  docx: [
    { n: 1, kind: 'text', heading: '2. 非機能要件', text: '2. 非機能要件\n障害時は 4 時間以内に復旧すること。個人情報の漏えいリスクに対策する。', loc: { heading: '2. 非機能要件' } },
    { n: 2, kind: 'table', heading: '表1（2. 非機能要件）', text: '項目 | 目標\n可用性 | 99.9%\n復旧時間 | 4時間', loc: { heading: '2. 非機能要件', table: 1, row_start: 2, row_end: 3 } },
  ],
  md: [
    { n: 1, kind: 'text', heading: '利用者アンケート', text: '利用者アンケート\n回答者 120 名のうち 78% が電子化に賛成。高齢の社員からは操作への不安の声も。', loc: { heading: '利用者アンケート' } },
  ],
  txt: [{ n: 1, kind: 'text', heading: null, text: '議事メモ：現場からは、紙の申請は承認まで平均 5 日かかり負担が大きいという意見が多かった。', loc: {} }],
};

function docLabel(c: DocChunk): string {
  const l = c.loc;
  if (l.page) return `p.${l.page}`;
  if (l.sheet) return `${l.sheet}!${l.range ?? ''}`;
  if (l.row_start) return `${l.row_start}〜${l.row_end}行`;
  return l.heading ?? '';
}

/** Mock of /magi-document-context: run-wide D ids, each unit gets a different slice. */
export function mockSelect(documents: ParsedDoc[], signal: AbortSignal): Promise<Record<string, UnitDocContext>> {
  return delay(700, signal).then(() => {
    const flat: (DocRef & { text: string })[] = [];
    for (const d of documents) {
      if (d.status !== 'ready') continue;
      for (const c of d.chunks) {
        flat.push({ id: `D${flat.length + 1}`, docId: d.doc_id, filename: d.filename, type: d.type, kind: c.kind, loc: c.loc, label: docLabel(c), excerpt: c.text, text: c.text });
      }
    }
    const out: Record<string, UnitDocContext> = {};
    UNIT_DEFS.forEach((def, i) => {
      const picked = flat.filter((_, k) => (k + i) % 3 !== 2).slice(0, 4); // every unit misses a different third
      const refs = picked.map(({ text: _text, ...r }) => r);
      out[def.unit] = {
        context: picked.map((r) => `[${r.id}] ${r.filename}${r.label ? ` / ${r.label}` : ''}\n${r.text}`).join('\n\n'),
        refs,
        chars: picked.reduce((n, r) => n + r.text.length, 0),
        files: new Set(refs.map((r) => r.docId)).size,
      };
    });
    return out;
  });
}

export function mockDeliberate(
  proposal: string,
  rule: Rule,
  scenarioId: string,
  signal: AbortSignal,
): Promise<MagiResult> {
  const sc = findScenario(scenarioId);
  return delay(sc.delayMs, signal).then(() => {
    if (sc.error) throw sc.error();
    const raw = { proposal, rule, units: [0, 1, 2].map((i) => rawUnit(sc, i)), decided_at: new Date().toISOString() };
    // decision is derived from the rule, same as the backend
    return normalizeResult(raw, proposal, rule);
  });
}

/** Sequential mode mock: one unit per call (relative share of the scenario delay). */
const UNIT_WEIGHT = [0.35, 0.3, 0.35];
export function mockUnit(
  unitIndex: number,
  scenarioId: string,
  signal: AbortSignal,
  context?: string,
  docContext?: string,
): Promise<UnitResult> {
  const sc = findScenario(scenarioId);
  return delay(sc.delayMs * UNIT_WEIGHT[unitIndex], signal).then(() => {
    if (sc.error) throw sc.error();
    const raw = rawUnit(sc, unitIndex);
    const docIds = [...(docContext ?? '').matchAll(/^\[(D\d+)\]/gm)].map((m) => m[1]).slice(0, 2);
    const cites = raw.vote !== '棄権' ? [...(context ? MOCK_CITES[unitIndex] : []), ...docIds] : [];
    return normalizeUnit(UNIT_DEFS[unitIndex], {
      ...raw,
      reason: cites.length ? `${raw.reason}（参考：${cites.map((n) => `[${n}]`).join('')}）` : raw.reason,
      used_context: !!context,
      used_doc_context: !!docContext,
      sources: cites,
    });
  });
}

function findScenario(id: string): MockScenario {
  return MOCK_SCENARIOS.find((s) => s.id === id) ?? MOCK_SCENARIOS[0];
}

function rawUnit(sc: MockScenario, i: number) {
  const [vote, confidence, reason] = sc.rows![i];
  return {
    unit: UNITS[i],
    persona: PERSONAS[i],
    model: vote === '棄権' ? null : MODELS[i],
    vote,
    confidence,
    reason,
    thinking: vote === '棄権' ? null : THINKING[i],
  };
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new MagiError('aborted', 'aborted by operator'));
    const t = window.setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      window.clearTimeout(t);
      reject(new MagiError('aborted', 'aborted by operator'));
    });
  });
}
