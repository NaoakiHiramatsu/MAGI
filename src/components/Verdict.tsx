import type { MagiError } from '../api';
import { RULE_LABEL } from '../config';
import { formatElapsed } from '../format';
import type { MagiResult, Phase } from '../types';

interface Props {
  phase: Phase;
  result: MagiResult | null;
  verdictShown: boolean;
  error: MagiError | null;
  elapsedMs: number;
  /** sequential mode: unit currently processing */
  activeUnit?: string | null;
  doneCount?: number;
}

function DocNote({ result }: { result: MagiResult }) {
  switch (result.docRef) {
    case 'ok': {
      const refs = new Set(result.units.flatMap((u) => (u.docRefs ?? []).map((r) => r.id))).size;
      const cited = new Set(result.units.flatMap((u) => (u.sources ?? []).filter((id) => id[0] === 'D'))).size;
      return (
        <div className="verdict-note is-doc">
          <span className="jp">添付資料あり</span>
          <span className="tag">
            {refs} REFS · CITED {cited}
          </span>
        </div>
      );
    }
    case 'none':
      return (
        <div className="verdict-note is-partial">
          <span className="jp">添付資料未参照</span>
          <span className="tag">NO USABLE DOCUMENT · DELIBERATED WITHOUT DOCUMENTS</span>
        </div>
      );
    case 'failed':
      return (
        <div className="verdict-note is-failed">
          <span className="jp">添付資料参照失敗</span>
          <span className="tag">DOC LINK DOWN · DELIBERATED WITHOUT DOCUMENTS</span>
        </div>
      );
    default:
      return null;
  }
}

function ExternalNote({ result }: { result: MagiResult }) {
  if (result.external === 'failed') {
    return (
      <div className="verdict-note is-failed">
        <span className="jp">外部参照失敗</span>
        <span className="tag">REF LINK DOWN · DELIBERATED WITHOUT SOURCES</span>
      </div>
    );
  }
  if (result.external === 'ok') {
    const lost = result.units.filter((u) => u.search?.error).length;
    const total = result.units.reduce((n, u) => n + (u.search?.results.length ?? 0), 0);
    return (
      <div className={`verdict-note${lost ? ' is-partial' : ''}`}>
        <span className="jp">外部参照あり</span>
        <span className="tag">
          {total} RECORDS{lost ? ` · ${lost} UNIT${lost > 1 ? 'S' : ''} NO SIGNAL` : ''}
        </span>
      </div>
    );
  }
  return null;
}

const ERROR_TEXT: Record<MagiError['kind'], { main: string; sub: string; hint: string }> = {
  network: {
    main: '通信途絶',
    sub: 'LINK LOST // UPSTREAM UNREACHABLE',
    hint: 'n8n に接続できません。n8n が起動しているか、.env の N8N_BASE_URL を確認してください。',
  },
  notfound: {
    main: '回線未確立',
    sub: 'ERR 404 // WEBHOOK NOT REGISTERED',
    hint: 'Webhook が見つかりません。ワークフローを Active にするか、テスト時は N8N_WEBHOOK_PATH=/webhook-test/magi にして n8n 側で Listen してください。',
  },
  http: {
    main: '応答なし',
    sub: 'UPSTREAM FAULT',
    hint: 'n8n がエラーを返しました。n8n の Executions を確認してください。',
  },
  parse: {
    main: '信号解読不能',
    sub: 'MALFORMED RESPONSE',
    hint: 'レスポンスを解読できませんでした。「決議回答」ノードの出力を確認してください。',
  },
  aborted: {
    main: '審議中断',
    sub: 'ABORTED BY OPERATOR',
    hint: 'オペレーターにより審議が中断されました。※n8n 側の処理は継続している可能性があります。',
  },
};

export function Verdict({ phase, result, verdictShown, error, elapsedMs, activeUnit, doneCount = 0 }: Props) {
  if (phase === 'error' && error) {
    const t = ERROR_TEXT[error.kind];
    return (
      <section className={`verdict verdict--error verdict--${error.kind}`} role="alert">
        <div className="verdict-label tag">
          SYSTEM ALERT · {error.status ? `STATUS ${error.status}` : 'NO CARRIER'}
        </div>
        <div className="verdict-main">{t.main}</div>
        <div className="verdict-sub">{t.sub}</div>
        <p className="verdict-hint">{t.hint}</p>
        <div className="tag verdict-detail">DETAIL: {error.message}</div>
      </section>
    );
  }

  if (verdictShown && result && result.decision === '保留') {
    return (
      <section className="verdict verdict--hold" aria-live="assertive">
        <div className="verdict-label tag">RESOLUTION · {RULE_LABEL[result.rule]} · DOC REF REQUIRED</div>
        <div className="verdict-main">保留</div>
        <div className="verdict-sub">RESOLUTION SUSPENDED</div>
        <p className="verdict-hint">
          {result.holdReason ?? '必須の添付資料を参照できません'}。資料を添付し直すか、添付資料を「参照（ON）」にして再度審議してください。
        </p>
        <ExternalNote result={result} />
      </section>
    );
  }

  if (verdictShown && result) {
    const pass = result.decision === '可決';
    return (
      <section className={`verdict ${pass ? 'verdict--pass' : 'verdict--fail'}`} aria-live="assertive">
        <div className="verdict-label tag">
          RESOLUTION · {RULE_LABEL[result.rule]} · T+{formatElapsed(elapsedMs)}
        </div>
        <div className="verdict-main">{result.decision}</div>
        <div className="verdict-sub">{pass ? 'RESOLUTION ADOPTED' : 'RESOLUTION DENIED'}</div>
        <div className="verdict-counts">
          <span className="c-a">承認 {result.approve}</span>
          <span className="c-r">否決 {result.reject}</span>
          <span className="c-b">棄権 {result.abstain}</span>
        </div>
        <div className="verdict-notes">
          <ExternalNote result={result} />
          <DocNote result={result} />
        </div>
      </section>
    );
  }

  const label =
    phase === 'searching' ? '外部参照中' : phase === 'docref' ? '資料照合中' : phase === 'deliberating' ? '審議中' : phase === 'revealing' || phase === 'done' ? '集計中' : '待機中';
  const sub =
    phase === 'searching'
      ? 'SEARCHING — COLLECTING EXTERNAL RECORDS'
      : phase === 'docref'
        ? 'DOCUMENT REFERENCE — SELECTING PASSAGES PER UNIT'
      : phase === 'deliberating'
      ? activeUnit
        ? `${activeUnit} PROCESSING — ${doneCount}/3 RESOLVED`
        : 'DELIBERATION IN PROGRESS — DO NOT DISCONNECT'
      : phase === 'idle'
        ? 'AWAITING PROPOSAL'
        : 'TALLYING VOTES';
  return (
    <section
      className={`verdict verdict--pending verdict--${phase}${phase === 'searching' || phase === 'docref' ? ' verdict--deliberating' : ''}`}
      aria-live="polite"
    >
      <div className="verdict-label tag">RESOLUTION · PENDING</div>
      <div className="verdict-main small">{label}</div>
      <div className="verdict-sub">{sub}</div>
    </section>
  );
}
