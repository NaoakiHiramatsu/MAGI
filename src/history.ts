import { HISTORY_LIMIT, SEARCH_PREF_KEY } from './config';
import type { HistoryEntry } from './types';

const KEY = 'magi.history.v1';

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((e) => e && typeof e === 'object' && Array.isArray(e.units) && e.units.length === 3 && typeof e.id === 'string')
      .slice(0, HISTORY_LIMIT) as HistoryEntry[];
  } catch {
    return [];
  }
}

export function saveHistory(entries: HistoryEntry[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(entries.slice(0, HISTORY_LIMIT)));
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
