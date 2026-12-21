import { UNIT_DEFS } from '../config';
import { formatElapsed } from '../format';
import type { UnitResult } from '../types';

interface Props {
  shown: (UnitResult | null)[];
  selected: string | null;
  onSelect: (unit: string) => void;
}

const VOTE_CLASS = { 承認: 'approve', 否決: 'reject', 棄権: 'abstain' } as const;

function ThinkLog({ text }: { text: string | null | undefined }) {
  if (!text) {
    return (
      <div className="think think--none">
        <span className="think-title">思考ログ</span>
        <span className="tag">NO THOUGHT TRACE</span>
        <p>このモデルは思考出力に対応していないか、応答に含まれていません。</p>
      </div>
    );
  }
  return (
    <div className="think">
      <div className="think-head">
        <span className="think-title">思考ログ</span>
        <span className="tag">THOUGHT TRACE · {text.length.toLocaleString()} CHARS</span>
      </div>
      <pre className="think-body" tabIndex={0}>
        {text}
      </pre>
    </div>
  );
}

export function UnitLog({ shown, selected, onSelect }: Props) {
  return (
    <section className="log" aria-label="各ユニットの判断理由">
      <header className="section-head">
        <span className="section-title">審議記録</span>
        <span className="tag">UNIT LOG · CLICK TO EXPAND</span>
      </header>
      <ul>
        {UNIT_DEFS.map((def, i) => {
          const data = shown[i];
          const open = selected === def.unit;
          const panelId = `log-${def.unit}`;
          return (
            <li key={def.unit} className={`log-row ${data ? `log-row--${VOTE_CLASS[data.vote]}` : 'log-row--empty'}`}>
              <button
                type="button"
                className="log-head"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => onSelect(def.unit)}
                disabled={!data}
              >
                <span className="log-unit">
                  {def.unit}
                  {data?.thinking && (
                    <span className="log-think-badge" title="思考ログあり">
                      THINK
                    </span>
                  )}
                </span>
                <span className="log-persona jp">{data?.persona ?? def.persona}</span>
                <span className="log-vote">{data ? data.vote : '———'}</span>
                <span className="log-bar" aria-hidden="true">
                  <i style={{ width: `${data?.confidence ?? 0}%` }} />
                </span>
                <span className="log-conf">{data ? `${data.confidence}%` : '--'}</span>
                <span className="log-caret" aria-hidden="true">
                  {open ? '−' : '+'}
                </span>
              </button>
              <div id={panelId} className="log-body" hidden={!open || !data}>
                {data && (
                  <>
                    <p className="log-reason">{data.reason || '（理由の記載なし）'}</p>
                    <div className="tag">
                      MODEL: {data.model ?? 'N/A'} · CONFIDENCE: {data.confidence}/100
                      {data.durationMs !== undefined && ` · TIME: ${formatElapsed(data.durationMs)}`}
                    </div>
                    <ThinkLog text={data.thinking} />
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
