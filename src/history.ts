import { normalizeResult } from './api';
import { DOC_PREF_KEY, HISTORY_LIMIT, SEARCH_PREF_KEY } from './config';
import type { DocMode, HistoryEntry } from './types';

const KEY = 'magi.history.v1';

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((e) => e && typeof e === 'object' && Array.isArray(e.units) && e.units.length === 3 && typeof e.id === 'string')
      .slice(0, HISTORY_LIMIT)
      // normalize old entries too (numeric web ids [1] -> W1, missing fields)
      .map((e: HistoryEntry): HistoryEntry => ({
        ...normalizeResult(e, String(e.proposal ?? ''), e.rule === 'unanimous' ? 'unanimous' : 'majority'),
        id: e.id,
        source: e.source === 'mock' ? 'mock' : 'live',
        elapsedMs: Number(e.elapsedMs) || 0,
      }));
  } catch {
    return [];
  }
}

/** Attached documents are never persisted: only file names and locations of the passages are kept. */
function stripDocumentText(e: HistoryEntry): HistoryEntry {
  return {
    ...e,
    units: e.units.map((u) =>
      u.docRefs ? { ...u, docRefs: u.docRefs.map(({ excerpt: _excerpt, ...ref }) => ref) } : u,
    ),
  };
}

export function saveHistory(entries: HistoryEntry[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(entries.slice(0, HISTORY_LIMIT).map(stripDocumentText)));
  } catch {
    /* storage unavailable or full: history simply won't persist */
  }
}

/** Last 外部参照 ON/OFF choice (default OFF). */
export function loadSearchPref(): boolean {
  try {
    return window.localStorage.getItem(SEARCH_PREF_KEY) === 'on';
  } catch {
    return false;
  }
}

export function saveSearchPref(on: boolean): void {
  try {
    window.localStorage.setItem(SEARCH_PREF_KEY, on ? 'on' : 'off');
  } catch {
    /* storage unavailable: the choice simply won't persist */
  }
}

/** Last DOC REF mode (default OFF). */
export function loadDocPref(): DocMode {
  try {
    const v = window.localStorage.getItem(DOC_PREF_KEY);
    return v === 'on' || v === 'required' ? v : 'off';
  } catch {
    return 'off';
  }
}

export function saveDocPref(mode: DocMode): void {
  try {
    window.localStorage.setItem(DOC_PREF_KEY, mode);
  } catch {
    /* storage unavailable: the choice simply won't persist */
  }
}
