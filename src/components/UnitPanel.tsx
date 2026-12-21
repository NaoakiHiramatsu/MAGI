import { useEffect, useState } from 'react';
import type { UnitDef } from '../config';
import type { UnitResult, UnitState } from '../types';

const STATUS_TEXT: Record<UnitState, string> = {
  idle: '待機',
  searching: '検索中',
  docref: '資料照合',
  queued: '順番待ち',
  thinking: '審議中',
  collating: '照合中',
  approve: '承認',
  reject: '否決',
  abstain: '棄権',
  hold: '保留',
  offline: '応答なし',
};

const STATUS_SUB: Record<UnitState, string> = {
  idle: 'STANDBY',
  searching: 'SEARCHING',
  docref: 'DOC SCAN',
  queued: 'QUEUED',
  thinking: 'PROCESSING',
  collating: 'COLLATING',
  approve: 'APPROVE',
  reject: 'REJECT',
  abstain: 'ABSTAIN',
  hold: 'ON HOLD',
  offline: 'NO SIGNAL',
};

/** External reference row: searching (typed query) -> done (N RECORDS) / failed (NO SIGNAL). */
export interface RefInfo {
  status: 'searching' | 'done' | 'failed';
  query: string;
  count: number;
}

/** Document reference row: which files and how much text this unit receives. */
export interface DocInfo {
  status: 'selecting' | 'done' | 'none' | 'held';
  refs: number;
  chars: number;
  files: string[];
}

interface Props {
  def: UnitDef;
  index: number;
  data: UnitResult | null;
  state: UnitState;
  refInfo: RefInfo | null;
  docInfo: DocInfo | null;
  selected: boolean;
  onSelect: () => void;
  slot: 'top' | 'left' | 'right';
}

const TYPE_MS = 45;

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Terminal-style typing of the search query, one character at a time. */
function TypeLine({ text, delayMs }: { text: string; delayMs: number }) {
  const chars = Array.from(text);
  const [n, setN] = useState(() => (prefersReducedMotion() ? chars.length : 0));
  useEffect(() => {
    if (prefersReducedMotion()) {
      setN(chars.length);
      return;
    }
    setN(0);
    let timer = 0;
    const start = window.setTimeout(() => {
      timer = window.setInterval(() => {
        setN((v) => {
          if (v + 1 >= chars.length) window.clearInterval(timer);
          return Math.min(v + 1, chars.length);
        });
      }, TYPE_MS);
    }, delayMs);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, delayMs]);
  return (
    <span className="typeline">
      <span className="typeline-prompt">&gt; </span>
      {chars.slice(0, n).join('')}
      <span className="typeline-cursor" aria-hidden="true" />
    </span>
  );
}

function RefRow({ info, index }: { info: RefInfo; index: number }) {
  return (
    <span className={`unit-meta-row unit-ref unit-ref--${info.status}`} title={info.query}>
      <span className="k">REF</span>
      <span className="v">
        {info.status === 'searching' ? (
          <TypeLine text={info.query} delayMs={index * 250} />
        ) : (
          <>
            <span className="unit-ref-count">
              {info.status === 'failed' ? 'NO SIGNAL' : `${info.count} RECORD${info.count === 1 ? '' : 'S'}`}
            </span>
            <span className="unit-ref-query">{info.query}</span>
          </>
        )}
      </span>
    </span>
  );
}

function DocRow({ info }: { info: DocInfo }) {
  const main =
    info.status === 'selecting'
      ? 'SELECTING…'
      : info.status === 'done'
        ? info.refs
          ? `${info.refs} REF${info.refs === 1 ? '' : 'S'} · ${info.chars.toLocaleString()} CHARS`
          : '0 REFS'
        : info.status === 'held'
          ? 'REQUIRED · MISSING'
          : 'NO DOCUMENT';
  const failed = info.status === 'held' || info.status === 'none' || (info.status === 'done' && !info.refs);
  return (
    <span className={`unit-meta-row unit-ref unit-ref--${failed ? 'failed' : info.status === 'selecting' ? 'searching' : 'done'}`} title={info.files.join('\n')}>
      <span className="k">DOC</span>
      <span className="v">
        <span className="unit-ref-count">{main}</span>
        {info.files.length > 0 && <span className="unit-ref-query">{info.files.join(' · ')}</span>}
      </span>
    </span>
  );
}

export function UnitPanel({ def, index, data, state, refInfo, docInfo, selected, onSelect, slot }: Props) {
  const voted = state === 'approve' || state === 'reject' || state === 'abstain' || state === 'hold';
  // before a result: configured model (src/config.ts); after: the model n8n actually reported
  const model = data?.model || def.model;
  const persona = data?.persona || def.persona;
  const conf = voted && data ? data.confidence : null;
  const refLabel =
    refInfo && refInfo.status !== 'searching'
      ? ` 外部参照${refInfo.status === 'failed' ? '失敗' : `${refInfo.count}件`}`
      : '';

  return (
    <button
      type="button"
      className={`unit unit--${state} slot-${slot}${selected ? ' is-selected' : ''}`}
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={`${def.unit} ${persona} ${STATUS_TEXT[state]}${conf !== null ? ` 確信度${conf}%` : ''}${refLabel}。クリックで詳細`}
    >
      <span className="unit-frame">
        <span className="unit-body">
          <span className="unit-head">
            <span className="tag">UNIT·0{index + 1}</span>
            <span className="tag">CODE:{def.code}</span>
          </span>

          <span className="unit-name">
            <span className="unit-name-main">{def.name}</span>
            <span className="unit-name-num">{def.num}</span>
          </span>

          <span className="unit-meta">
            <span className="unit-meta-row">
              <span className="k">MODEL</span>
              <span className="v">{model}</span>
            </span>
            {refInfo && <RefRow info={refInfo} index={index} />}
            {docInfo && <DocRow info={docInfo} />}
          </span>

          <span className="unit-status" aria-live="polite">
            <span className="unit-status-main">{STATUS_TEXT[state]}</span>
            <span className="unit-status-sub">{STATUS_SUB[state]}</span>
          </span>

          <span className="unit-conf" aria-hidden="true">
            <span className="k">CONF</span>
            <span className="bar">
              <i style={{ width: `${conf ?? 0}%` }} />
            </span>
            <span className="v">{conf !== null ? `${String(conf).padStart(3, '0')}` : '---'}</span>
          </span>

          {voted && data?.reason && (
            <span className="unit-peek" aria-hidden="true">
              <span className="tag">REASON // {def.unit}</span>
              <span className="unit-peek-text">{data.reason}</span>
            </span>
          )}
          <span className="unit-scan" aria-hidden="true" />
        </span>
      </span>
    </button>
  );
}
