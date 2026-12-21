import { RULE_LABEL } from '../config';
import { formatDateTime } from '../format';
import type { HistoryEntry } from '../types';

interface Props {
  entries: HistoryEntry[];
  activeId: string | null;
  disabled: boolean;
  onOpen: (e: HistoryEntry) => void;
  onClear: () => void;
}

export function HistoryList({ entries, activeId, disabled, onOpen, onClear }: Props) {
  return (
    <section className="history" aria-label="審議履歴">
      <header className="section-head">
        <span className="section-title">審議履歴</span>
        <span className="tag">ARCHIVE · {String(entries.length).padStart(2, '0')} REC</span>
        {entries.length > 0 && (
          <button
            type="button"
            className="link-btn"
            disabled={disabled}
            onClick={() => {
              if (window.confirm('審議履歴をすべて消去しますか？')) onClear();
            }}
          >
            消去
          </button>
        )}
      </header>
      {entries.length === 0 ? (
        <p className="history-empty">記録なし — NO RECORDS</p>
      ) : (
        <ol>
          {entries.map((e, i) => (
            <li key={e.id}>
              <button
                type="button"
                className={`history-item ${e.decision === '可決' ? 'is-pass' : e.decision === '保留' ? 'is-hold' : 'is-fail'}${activeId === e.id ? ' is-active' : ''}`}
                onClick={() => onOpen(e)}
                disabled={disabled}
                title="この審議結果を再表示"
              >
                <span className="h-no tag">#{String(entries.length - i).padStart(3, '0')}</span>
                <span className="h-decision">{e.decision}</span>
                <span className="h-proposal">{e.proposal}</span>
                <span className="h-meta tag">
                  {formatDateTime(e.decided_at)} · {RULE_LABEL[e.rule]} · {e.approve}/{e.reject}/{e.abstain}
                  {e.source === 'mock' ? ' · MOCK' : ''}
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
