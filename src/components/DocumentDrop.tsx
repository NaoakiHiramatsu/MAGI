import { useRef, useState } from 'react';
import { DOC_LIMITS, DOC_TYPES } from '../config';
import type { AttachedDoc } from '../types';

interface Props {
  docs: AttachedDoc[];
  disabled: boolean;
  notice: string | null;
  /** DOC REF is OFF: files can still be attached, but they will not be used */
  inactive: boolean;
  onAdd: (files: File[]) => void;
  onRemove: (key: string) => void;
}

const STATUS: Record<AttachedDoc['status'], { main: string; cls: string }> = {
  loading: { main: 'DOCUMENT LOADING', cls: 'busy' },
  analyzing: { main: 'ANALYZING DOCUMENTS', cls: 'busy' },
  ready: { main: 'DOCUMENT READY', cls: 'ready' },
  empty: { main: 'NO TEXT', cls: 'warn' },
  failed: { main: 'ANALYSIS FAILED', cls: 'fail' },
};

function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function statsLine(d: AttachedDoc): string {
  const s = d.doc?.stats ?? {};
  const parts = [];
  if (s.pages) parts.push(`${s.pages} PAGES`);
  if (s.sheets) parts.push(`${s.sheets} SHEETS`);
  if (s.rows) parts.push(`${s.rows} ROWS`);
  if (s.tables) parts.push(`${s.tables} TABLES`);
  parts.push(`${s.chunks ?? d.doc?.chunks.length ?? 0} CHUNKS`);
  parts.push(`${(s.chars ?? 0).toLocaleString()} CHARS`);
  return `DATA EXTRACTED · ${parts.join(' · ')}`;
}

export function DocumentDrop({ docs, disabled, notice, inactive, onAdd, onRemove }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const ready = docs.filter((d) => d.status === 'ready').length;
  const accept = DOC_TYPES.map((t) => `.${t}`).join(',');

  const take = (list: FileList | null) => {
    if (!list || disabled) return;
    onAdd(Array.from(list));
  };

  return (
    <div className={`docs${inactive ? ' is-inactive' : ''}`}>
      <div className="docs-head">
        <span className="docs-title">添付資料</span>
        <span className="tag">
          DOC ARCHIVE · {docs.length}/{DOC_LIMITS.maxFiles} FILES · {ready} READY
          {inactive && docs.length > 0 && ' · DOC REF OFF（審議では使いません）'}
        </span>
      </div>

      <div
        className={`docs-drop${over ? ' is-over' : ''}${disabled ? ' is-disabled' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          take(e.dataTransfer.files);
        }}
      >
        <span className="docs-drop-text jp">ここにファイルをドロップ</span>
        <span className="tag">
          {DOC_TYPES.join(' / ').toUpperCase()} · MAX {DOC_LIMITS.maxFileBytes / 1024 / 1024}MB × {DOC_LIMITS.maxFiles}
        </span>
        <button type="button" className="btn btn--sub" disabled={disabled} onClick={() => input.current?.click()}>
          <span className="jp">ファイルを選択</span>
          <span className="tag">BROWSE</span>
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept={accept}
          hidden
          onChange={(e) => {
            take(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {notice && (
        <p className="docs-notice tag" role="status">
          {notice}
        </p>
      )}

      {docs.length > 0 && (
        <ul className="docs-list" aria-label="添付ファイル">
          {docs.map((d) => {
            const st = STATUS[d.status];
            return (
              <li key={d.key} className={`docs-item docs-item--${st.cls}`}>
                <span className="docs-type">{d.ext ? d.ext.toUpperCase() : '???'}</span>
                <span className="docs-name" title={d.name}>
                  {d.name}
                </span>
                <span className="docs-size tag">{formatSize(d.size)}</span>
                <span className="docs-status" aria-live="polite">
                  {st.main}
                </span>
                <button
                  type="button"
                  className="docs-remove"
                  onClick={() => onRemove(d.key)}
                  disabled={disabled}
                  aria-label={`${d.name} を削除`}
                  title="削除"
                >
                  ×
                </button>
                <span className="docs-detail tag">
                  {d.status === 'ready' && statsLine(d)}
                  {(d.status === 'failed' || d.status === 'empty') && d.error}
                  {(d.status === 'loading' || d.status === 'analyzing') && 'LOCAL PARSER · 外部には送信しません'}
                </span>
                {d.warnings.length > 0 && (
                  <span className="docs-warn tag">
                    {d.warnings.map((w) => (
                      <span key={w}>⚠ {w}</span>
                    ))}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
