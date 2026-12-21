import { USE_MOCK } from '../config';
import { MOCK_SCENARIOS } from '../mock';
import type { Rule } from '../types';

interface Props {
  proposal: string;
  rule: Rule;
  scenario: string;
  searchOn: boolean;
  /** false in batch mode (/magi has no external reference) */
  searchAvailable: boolean;
  onSearch: (on: boolean) => void;
  busy: boolean;
  onProposal: (v: string) => void;
  onRule: (r: Rule) => void;
  onScenario: (id: string) => void;
  onSubmit: () => void;
  onAbort: () => void;
}

export function ProposalForm(p: Props) {
  const canSubmit = p.proposal.trim().length > 0 && !p.busy;
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSubmit) p.onSubmit();
      }}
    >
      <header className="section-head">
        <label className="section-title" htmlFor="proposal">
          審議議題
        </label>
        <span className="tag">INPUT · PROPOSAL</span>
      </header>

      <textarea
        id="proposal"
        className="form-text"
        value={p.proposal}
        disabled={p.busy}
        onChange={(e) => p.onProposal(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && canSubmit) {
            e.preventDefault();
            p.onSubmit();
          }
        }}
        placeholder="例：社内の定例会議をすべてオンラインに移行する"
        rows={4}
        maxLength={2000}
      />

      {p.searchOn && p.searchAvailable && (
        <p className="form-note tag" role="note">
          外部参照 ON：議題文はそのまま検索エンジン（SearXNG 経由）に送られます。社外秘の内容を含む議題では OFF にしてください。
        </p>
      )}

      <div className="form-row">
        <fieldset className="seg" disabled={p.busy}>
          <legend className="tag">決議ルール · RULE</legend>
          {(
            [
              ['majority', '多数決', '2/3'],
              ['unanimous', '全会一致', '3/3'],
            ] as const
          ).map(([v, label, need]) => (
            <label key={v} className={`seg-opt${p.rule === v ? ' is-on' : ''}`}>
              <input type="radio" name="rule" value={v} checked={p.rule === v} onChange={() => p.onRule(v)} />
              <span className="jp">{label}</span>
              <span className="tag">{need}</span>
            </label>
          ))}
        </fieldset>

        <fieldset className="seg seg--ref" disabled={p.busy || !p.searchAvailable}>
          <legend className="tag">外部参照 · WEB REF{!p.searchAvailable && ' · SEQ ONLY'}</legend>
          {(
            [
              [false, 'OFF'],
              [true, 'ON'],
            ] as const
          ).map(([v, label]) => {
            const on = p.searchAvailable && p.searchOn === v;
            return (
              <label key={label} className={`seg-opt${on ? ' is-on' : ''}`}>
                <input
                  type="radio"
                  name="search"
                  value={label}
                  checked={p.searchAvailable ? p.searchOn === v : !v}
                  onChange={() => p.onSearch(v)}
                />
                <span className="jp">{label === 'ON' ? '参照' : '不使用'}</span>
                <span className="tag">{label}</span>
              </label>
            );
          })}
        </fieldset>

        {USE_MOCK && (
          <label className="mock-select">
            <span className="tag">MOCK SCENARIO</span>
            <select value={p.scenario} disabled={p.busy} onChange={(e) => p.onScenario(e.target.value)}>
              {MOCK_SCENARIOS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="form-actions">
          {p.busy ? (
            <button key="abort" type="button" className="btn btn--abort" onClick={p.onAbort}>
              <span className="jp">審議中断</span>
              <span className="tag">ABORT</span>
            </button>
          ) : (
            <button key="go" type="submit" className="btn btn--go" disabled={!canSubmit}>
              <span className="jp">審議開始</span>
              <span className="tag">EXECUTE · CTRL+ENTER</span>
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
