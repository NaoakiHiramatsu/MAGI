import { RULE_LABEL, RULE_NEED } from '../config';
import type { MagiResult, Phase, Rule } from '../types';
import { formatElapsed } from '../format';

interface Props {
  phase: Phase;
  rule: Rule;
  result: MagiResult | null;
  revealed: number;
  elapsedMs: number;
}

export function Hub({ phase, rule, result, revealed, elapsedMs }: Props) {
  const r = result?.rule ?? rule;
  const shown = result ? result.units.slice(0, revealed) : [];
  const a = shown.filter((u) => u.vote === '承認').length;
  const j = shown.filter((u) => u.vote === '否決').length;
  const b = shown.filter((u) => u.vote === '棄権').length;

  return (
    <div className={`hub hub--${phase}`}>
      <svg className="hub-hex" viewBox="0 0 200 174" aria-hidden="true">
        <polygon points="50,2 150,2 198,87 150,172 50,172 2,87" />
        <polygon className="inner" points="58,14 142,14 184,87 142,160 58,160 16,87" />
      </svg>
      <div className="hub-content">
        <div className="tag">RULE · {RULE_NEED[r]}/3</div>
        <div className="hub-rule">{RULE_LABEL[r]}</div>
        {phase === 'deliberating' ? (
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
        <div className="tag hub-legend">{phase === 'deliberating' ? 'T+ ELAPSED' : 'APR · REJ · ABS'}</div>
      </div>
    </div>
  );
}
