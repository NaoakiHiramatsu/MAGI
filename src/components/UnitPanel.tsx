import type { UnitDef } from '../config';
import type { UnitResult, UnitState } from '../types';

const STATUS_TEXT: Record<UnitState, string> = {
  idle: '待機',
  queued: '順番待ち',
  thinking: '審議中',
  collating: '照合中',
  approve: '承認',
  reject: '否決',
  abstain: '棄権',
  offline: '応答なし',
};

const STATUS_SUB: Record<UnitState, string> = {
  idle: 'STANDBY',
  queued: 'QUEUED',
  thinking: 'PROCESSING',
  collating: 'COLLATING',
  approve: 'APPROVE',
  reject: 'REJECT',
  abstain: 'ABSTAIN',
  offline: 'NO SIGNAL',
};

interface Props {
  def: UnitDef;
  index: number;
  data: UnitResult | null;
  state: UnitState;
  selected: boolean;
  onSelect: () => void;
  slot: 'top' | 'left' | 'right';
  /** Model seen in the latest live result; used before a result exists. */
  knownModel?: string | null;
}

export function UnitPanel({ def, index, data, state, selected, onSelect, slot, knownModel }: Props) {
  const voted = state === 'approve' || state === 'reject' || state === 'abstain';
  const model = data?.model || knownModel || def.model;
  const persona = data?.persona || def.persona;
  const conf = voted && data ? data.confidence : null;

  return (
    <button
      type="button"
      className={`unit unit--${state} slot-${slot}${selected ? ' is-selected' : ''}`}
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={`${def.unit} ${persona} ${STATUS_TEXT[state]}${conf !== null ? ` 確信度${conf}%` : ''}。クリックで詳細`}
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
              <span className="k">PERSONA</span>
              <span className="v jp">{persona}</span>
            </span>
            <span className="unit-meta-row">
              <span className="k">MODEL</span>
              <span className="v">{model}</span>
            </span>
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
