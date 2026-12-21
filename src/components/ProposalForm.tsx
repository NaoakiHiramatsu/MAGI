import { USE_MOCK } from '../config';
import { MOCK_SCENARIOS } from '../mock';
import type { AttachedDoc, DocMode, Rule } from '../types';
import { DocumentDrop } from './DocumentDrop';

interface Props {
  proposal: string;
  rule: Rule;
  scenario: string;
  searchOn: boolean;
  /** false in batch mode (/magi has no web / document reference) */
  refAvailable: boolean;
  onSearch: (on: boolean) => void;
  docMode: DocMode;
  onDocMode: (m: DocMode) => void;
  docs: AttachedDoc[];
  docsBusy: boolean;
  docNotice: string | null;
  onAddFiles: (files: File[]) => void;
  onRemoveDoc: (key: string) => void;
  busy: boolean;
  onProposal: (v: string) => void;
  onRule: (r: Rule) => void;
  onScenario: (id: string) => void;
  onSubmit: () => void;
  onAbort: () => void;
}

const DOC_OPTIONS: [DocMode, string, string][] = [
  ['off', '不使用', 'OFF'],
  ['on', '参照', 'ON'],
  ['required', '必須', 'REQUIRED'],
];

export function ProposalForm(p: Props) {
  const docOn = p.refAvailable && p.docMode !== 'off';
  // wait for attachments still being analyzed, otherwise they would silently be left out
  const waitingDocs = docOn && p.docsBusy;
  const canSubmit = p.proposal.trim().length > 0 && !p.busy && !waitingDocs;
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

      <DocumentDrop
        docs={p.docs}
        disabled={p.busy}
        notice={p.docNotice}
        inactive={!docOn}
        onAdd={p.onAddFiles}
        onRemove={p.onRemoveDoc}
      />

      {p.searchOn && p.refAvailable && (
        <p className="form-note tag" role="note">
          外部参照 ON：議題文はそのまま検索エンジン（SearXNG 経由）に送られます。社外秘の内容を含む議題では OFF にしてください。
          添付資料の内容は検索エンジンには送られません。
        </p>
      )}
      {p.docMode === 'required' && p.refAvailable && (
        <p className="form-note tag" role="note">
          添付資料 REQUIRED：使える資料がない場合は審議を行わず「保留」とします。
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

        <fieldset className="seg seg--ref" disabled={p.busy || !p.refAvailable}>
          <legend className="tag">外部参照 · WEB REF{!p.refAvailable && ' · SEQ ONLY'}</legend>
          {(
            [
              [false, 'OFF'],
              [true, 'ON'],
            ] as const
          ).map(([v, label]) => {
            const on = p.refAvailable && p.searchOn === v;
            return (
              <label key={label} className={`seg-opt${on ? ' is-on' : ''}`}>
                <input
                  type="radio"
                  name="search"
                  value={label}
                  checked={p.refAvailable ? p.searchOn === v : !v}
                  onChange={() => p.onSearch(v)}
                />
                <span className="jp">{label === 'ON' ? '参照' : '不使用'}</span>
                <span className="tag">{label}</span>
              </label>
            );
          })}
        </fieldset>

        <fieldset className="seg seg--doc" disabled={p.busy || !p.refAvailable}>
          <legend className="tag">添付資料 · DOC REF{!p.refAvailable && ' · SEQ ONLY'}</legend>
          {DOC_OPTIONS.map(([v, label, tag]) => {
            const on = p.refAvailable ? p.docMode === v : v === 'off';
            return (
              <label key={v} className={`seg-opt${on ? ' is-on' : ''}`}>
                <input type="radio" name="docref" value={v} checked={on} onChange={() => p.onDocMode(v)} />
                <span className="jp">{label}</span>
                <span className="tag">{tag}</span>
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
              <span className="jp">{waitingDocs ? '資料解析中' : '審議開始'}</span>
              <span className="tag">{waitingDocs ? 'ANALYZING DOCUMENTS' : 'EXECUTE · CTRL+ENTER'}</span>
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
