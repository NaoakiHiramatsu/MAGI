import { MagiError, normalizeResult, normalizeUnit } from './api';
import { UNIT_DEFS } from './config';
import type { MagiResult, Rule, UnitResult, Vote } from './types';

type Row = [vote: Vote, confidence: number, reason: string];

export interface MockScenario {
  id: string;
  label: string;
  delayMs: number;
  /** MELCHIOR, BALTHASAR, CASPER */
  rows?: [Row, Row, Row];
  error?: () => MagiError;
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
    label: '承認1・否決1・棄権1',
    delayMs: 4800,
    rows: [
      ['承認', 70, '期待値はわずかに正である。実験的導入としては妥当と判断する。'],
      ['棄権', 0, '応答エラー: 応答を解析できません'],
      ['否決', 66, 'なんだか気が進まない。もっと別のやり方がある気がする。'],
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
const PERSONAS = ['科学者', '母', '女'];
const MODELS = ['phi4-mini:latest', 'gemma4:e2b', 'qwen3:1.7b'];

/** Sample thinking traces. MELCHIOR (phi4-mini) has none, like the real model. */
const THINKING: (string | null)[] = [
  null,
  `Thinking Process:

1.  **Analyze the Request:** I am BALTHASAR-2, the "mother" persona. I must decide 承認 or 否決 on the proposal.
2.  **Who is affected?** Employees, their families, people with caregiving duties.
3.  **Safety / long-term impact:** Fewer commutes, less exposure risk. Possible isolation of newer members.
4.  **Irreversible harm?** No. The change can be rolled back.
5.  **Decision:** Approve, but with a condition: introduce gradually and keep channels for people who struggle.
6.  **Format:** JSON with vote, confidence, reason (Japanese, max 3 sentences).`,
  `Okay, let me think about this. The proposal is to move all regular meetings online.

Hmm, logically it saves time. But how does it actually feel? Honestly, an all-online week sounds kind of lonely.
People lose the small chats before and after meetings... that's where a lot of trust is built.

Is it exciting? Not really. Would people be happy? Some would, some would quietly hate it.

I think my gut says no. Confidence maybe around 70. Let me write the reason in Japanese, short and honest.`,
];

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

/** Sequential mode mock: one unit per call. BALTHASAR is the slow one, like gemma4 in reality. */
const UNIT_WEIGHT = [0.3, 0.45, 0.25];
export function mockUnit(unitIndex: number, scenarioId: string, signal: AbortSignal): Promise<UnitResult> {
  const sc = findScenario(scenarioId);
  return delay(sc.delayMs * UNIT_WEIGHT[unitIndex], signal).then(() => {
    if (sc.error) throw sc.error();
    return normalizeUnit(UNIT_DEFS[unitIndex], rawUnit(sc, unitIndex));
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
