import { RULE_LABEL, RULE_NEED } from '../config';
import type { Phase, Rule, UnitResult } from '../types';
import { formatElapsed } from '../format';

interface Props {
  phase: Phase;
  rule: Rule;
  shown: (UnitResult | null)[];
  elapsedMs: number;
}

export function Hub({ phase, rule, shown, elapsedMs }: Props) {
  const lit = shown.filter((u): u is UnitResult => !!u);
  const a = lit.filter((u) => u.vote === '承認').length;
  const j = lit.filter((u) => u.vote === '否決').length;
  const b = lit.filter((u) => u.vote === '棄権').length;
  const deliberating = phase === 'deliberating' || phase === 'searching' || phase === 'docref';

  return (
    <div className={`hub hub--${phase}`}>
      <svg className="hub-hex" viewBox="0 0 200 174" aria-hidden="true">
        <polygon points="50,2 150,2 198,87 150,172 50,172 2,87" />
        <polygon className="inner" points="58,14 142,14 184,87 142,160 58,160 16,87" />
      </svg>
      <div className="hub-content">
        <div className="tag">RULE · {RULE_NEED[rule]}/3</div>
        <div className="hub-rule">{RULE_LABEL[rule]}</div>
        {deliberating ? (
          <div className="hub-timer" aria-label="経過時間">
            {formatElapsed(elapsedMs)}
          </div>
        ) : (
          <div className="hub-tally" aria-label={`承認${a} 否決${j} 棄権${b}`}>
            <span className="t-a">{a}</span>
            <span className="sep">:</span>
            <span className="t-r">{j}</span>
            <span className="sep">:</span>
            <span className="t-b">{b}</span>
          </div>
        )}
        <div className="tag hub-legend">
          {phase === 'searching'
            ? 'T+ ELAPSED · SEARCH'
            : phase === 'docref'
              ? 'T+ ELAPSED · DOC SCAN'
            : deliberating
              ? `T+ ELAPSED · ${lit.length}/3 IN`
              : 'APR · REJ · ABS'}
        </div>
      </div>
    </div>
  );
}
