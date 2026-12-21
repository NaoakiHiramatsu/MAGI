import { useState, type ReactNode } from 'react';
import { safeUrl, toRefId } from '../api';
import { UNIT_DEFS } from '../config';
import { formatElapsed } from '../format';
import type { DocRef, UnitResult, UnitSearch } from '../types';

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

/**
 * Reason text with [W1] / [D3] markers turned into hoverable citations (only for ids that exist).
 * Old history entries cite bare numbers ([1]); those are web results.
 */
function Reason({ text, ids, onHover }: { text: string; ids: Set<string>; onHover: (id: string | null) => void }) {
  if (!text) return <p className="log-reason">（理由の記載なし）</p>;
  const parts: ReactNode[] = [];
  const re = /\[([WDwd]?\d+)\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const id = toRefId(m[1], 'W');
    if (!id || !ids.has(id)) continue;
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push(
      <span
        key={m.index}
        className={`cite cite--${id[0] === 'D' ? 'doc' : 'web'}`}
        tabIndex={0}
        onMouseEnter={() => onHover(id)}
        onMouseLeave={() => onHover(null)}
        onFocus={() => onHover(id)}
        onBlur={() => onHover(null)}
      >
        [{id}]
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <p className="log-reason">{parts}</p>;
}

const itemClass = (id: string, cited: Set<string>, hover: string | null) =>
  ['refs-item', cited.has(id) ? 'is-cited' : 'is-dim', hover === id ? 'is-hover' : ''].join(' ');

function WebSources({ search, cited, hover, used }: { search: UnitSearch; cited: Set<string>; hover: string | null; used: boolean }) {
  const failed = !!search.error;
  const count = search.results.length;
  const citedHere = search.results.filter((r) => cited.has(r.id)).length;
  return (
    <div className={`refs${failed ? ' refs--failed' : ''}`}>
      <div className="refs-head">
        <span className="refs-title">参考資料（ウェブ）</span>
        <span className="tag">
          {failed ? 'NO SIGNAL' : `${count} RECORD${count === 1 ? '' : 'S'}`}
          {!failed && count > 0 && ` · CITED ${citedHere}`}
          {!failed && count > 0 && !used && ' · NOT PASSED'}
        </span>
      </div>
      <div className="refs-query tag">QUERY: {search.query || '—'}</div>
      {failed ? (
        <p className="refs-empty">検索に失敗したため、ウェブの資料なしで審議しました。（{search.error}）</p>
      ) : count === 0 ? (
        <p className="refs-empty">検索結果が0件だったため、ウェブの資料なしで審議しました。</p>
      ) : (
        <ol className="refs-list">
          {search.results.map((r) => {
            const url = safeUrl(r.url);
            return (
              <li key={r.id} className={itemClass(r.id, cited, hover)}>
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

function DocSources({
  refs,
  cited,
  hover,
  dropped,
}: {
  refs: DocRef[];
  cited: Set<string>;
  hover: string | null;
  dropped: string[];
}) {
  const citedHere = refs.filter((r) => cited.has(r.id)).length;
  const kept = refs.filter((r) => !dropped.includes(r.id));
  const files = new Set(refs.map((r) => r.filename)).size;
  return (
    <div className="refs refs--doc">
      <div className="refs-head">
        <span className="refs-title">添付資料</span>
        <span className="tag">
          {kept.length} REF{kept.length === 1 ? '' : 'S'} · {files} FILE{files === 1 ? '' : 'S'} · CITED {citedHere}
        </span>
      </div>
      {refs.length === 0 ? (
        <p className="refs-empty">議題に関連する記述が見つからなかったため、添付資料なしで審議しました。</p>
      ) : (
        <ol className="refs-list">
          {refs.map((r) => {
            const isDropped = dropped.includes(r.id);
            return (
              <li key={r.id} className={`${itemClass(r.id, cited, hover)} refs-item--doc${isDropped ? ' is-dropped' : ''}`}>
                <span className="refs-no">[{r.id}]</span>
                <span className="refs-link">
                  {r.filename}
                  {r.kind === 'summary' && <span className="refs-kind">集計</span>}
                </span>
                <span className="refs-domain">{r.label || '—'}</span>
                {r.excerpt ? (
                  <span className="refs-excerpt">{r.excerpt}</span>
                ) : (
                  <span className="refs-excerpt is-none">抜粋は保存していません（履歴には出典の位置のみ残ります）</span>
                )}
                {isDropped && <span className="refs-excerpt is-none">文字数の上限を超えたため、モデルには渡していません</span>}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function LogBody({ data }: { data: UnitResult }) {
  const [hover, setHover] = useState<string | null>(null);
  const search = data.search ?? null;
  const docRefs = data.docRefs ?? null;
  const ids = new Set([...(search?.results ?? []).map((r) => r.id), ...(docRefs ?? []).map((r) => r.id)]);
  const cited = new Set((data.sources ?? []).filter((id) => ids.has(id)));
  const dropped = data.droppedRefs ?? [];
  return (
    <>
      <Reason text={data.reason} ids={ids} onHover={setHover} />
      {search && <WebSources search={search} cited={cited} hover={hover} used={!!data.usedContext} />}
      {docRefs && <DocSources refs={docRefs} cited={cited} hover={hover} dropped={dropped} />}
      {docRefs && docRefs.length > 0 && !data.usedDocContext && data.model && (
        <p className="refs-empty tag">※ このユニットには添付資料が渡されていません（文字数の上限を超過）</p>
      )}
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
          const webCount = data?.search && !data.search.error ? data.search.results.length : null;
          const webCited = (data?.sources ?? []).filter((id) => id[0] === 'W').length;
          const docCited = (data?.sources ?? []).filter((id) => id[0] === 'D').length;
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
                      title={data.search.error ? '外部参照失敗' : `ウェブ資料 ${webCount}件`}
                    >
                      WEB {data.search.error ? '×' : `${webCited}/${webCount}`}
                    </span>
                  )}
                  {data?.docRefs && (
                    <span
                      className={`log-think-badge log-ref-badge log-doc-badge${data.docRefs.length ? '' : ' is-failed'}`}
                      title={`添付資料 ${data.docRefs.length}箇所`}
                    >
                      DOC {docCited}/{data.docRefs.length}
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
