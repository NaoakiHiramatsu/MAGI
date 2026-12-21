import { useState, type ReactNode } from 'react';
import { safeUrl } from '../api';
import { UNIT_DEFS } from '../config';
import { formatElapsed } from '../format';
import type { UnitResult, UnitSearch } from '../types';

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

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Reason text with [n] markers turned into hoverable citations (only for ids that exist). */
function Reason({ text, ids, onHover }: { text: string; ids: Set<number>; onHover: (n: number | null) => void }) {
  if (!text) return <p className="log-reason">（理由の記載なし）</p>;
  const parts: ReactNode[] = [];
  const re = /\[(\d+)\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const n = Number(m[1]);
    if (!ids.has(n)) continue;
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push(
      <span
        key={m.index}
        className="cite"
        tabIndex={0}
        onMouseEnter={() => onHover(n)}
        onMouseLeave={() => onHover(null)}
        onFocus={() => onHover(n)}
        onBlur={() => onHover(null)}
      >
        [{n}]
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <p className="log-reason">{parts}</p>;
}

function Sources({
  search,
  cited,
  hover,
  usedContext,
}: {
  search: UnitSearch;
  cited: Set<number>;
  hover: number | null;
  usedContext: boolean;
}) {
  const failed = !!search.error;
  const count = search.results.length;
  return (
    <div className={`refs${failed ? ' refs--failed' : ''}`}>
      <div className="refs-head">
        <span className="refs-title">参考資料</span>
        <span className="tag">
          {failed ? 'NO SIGNAL' : `${count} RECORD${count === 1 ? '' : 'S'}`}
          {!failed && count > 0 && ` · CITED ${cited.size}`}
          {!failed && count > 0 && !usedContext && ' · NOT PASSED'}
        </span>
      </div>
      <div className="refs-query tag">QUERY: {search.query || '—'}</div>
      {failed ? (
        <p className="refs-empty">検索に失敗したため、参考資料なしで審議しました。（{search.error}）</p>
      ) : count === 0 ? (
        <p className="refs-empty">検索結果が0件だったため、参考資料なしで審議しました。</p>
      ) : (
        <ol className="refs-list">
          {search.results.map((r) => {
            const url = safeUrl(r.url);
            const cls = [
              'refs-item',
              cited.has(r.id) ? 'is-cited' : 'is-dim',
              hover === r.id ? 'is-hover' : '',
            ].join(' ');
            return (
              <li key={r.id} className={cls}>
                <span className="refs-no">[{r.id}]</span>
                {url ? (
                  <a href={url} target="_blank" rel="noopener noreferrer" className="refs-link">
                    {r.title}
                  </a>
                ) : (
                  <span className="refs-link">{r.title}</span>
                )}
                <span className="refs-domain">{url ? domainOf(url) : ''}</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function LogBody({ data }: { data: UnitResult }) {
  const [hover, setHover] = useState<number | null>(null);
  const search = data.search ?? null;
  const ids = new Set((search?.results ?? []).map((r) => r.id));
  const cited = new Set((data.sources ?? []).filter((n) => ids.has(n)));
  return (
    <>
      <Reason text={data.reason} ids={ids} onHover={setHover} />
      {search && <Sources search={search} cited={cited} hover={hover} usedContext={!!data.usedContext} />}
      <div className="tag">
        MODEL: {data.model ?? 'N/A'} · CONFIDENCE: {data.confidence}/100
        {data.durationMs !== undefined && ` · TIME: ${formatElapsed(data.durationMs)}`}
      </div>
      <ThinkLog text={data.thinking} />
    </>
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
          const refCount = data?.search && !data.search.error ? data.search.results.length : null;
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
                  {data?.search && (
                    <span
                      className={`log-think-badge log-ref-badge${data.search.error ? ' is-failed' : ''}`}
                      title={data.search.error ? '外部参照失敗' : `参考資料 ${refCount}件`}
                    >
                      REF {data.search.error ? '×' : `${data.sources?.length ?? 0}/${refCount}`}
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
                {data && <LogBody data={data} />}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
