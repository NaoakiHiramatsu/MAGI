import type { Rule } from './types';

/** Mock / live switch. `.env` VITE_USE_MOCK, overridable with ?mock=1 / ?mock=0 */
function resolveMock(): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get('mock');
    if (q === '1' || q === 'true') return true;
    if (q === '0' || q === 'false') return false;
  } catch {
    /* ignore */
  }
  return import.meta.env.VITE_USE_MOCK === 'true';
}

export const USE_MOCK = resolveMock();
export const API_ENDPOINT = '/api/magi';
export const UNIT_ENDPOINT = '/api/magi-unit';
export const SEARCH_ENDPOINT = '/api/magi-search';
/** localStorage key for the last 外部参照 ON/OFF choice. */
export const SEARCH_PREF_KEY = 'magi.search.v1';

/** sequential = one webhook call per unit (progressive reveal); batch = single call. ?mode=batch overrides. */
function resolveMode(): 'sequential' | 'batch' {
  try {
    const q = new URLSearchParams(window.location.search).get('mode');
    if (q === 'batch' || q === 'sequential') return q;
  } catch {
    /* ignore */
  }
  return import.meta.env.VITE_API_MODE === 'batch' ? 'batch' : 'sequential';
}
export const API_MODE = resolveMode();
export const REVEAL_INTERVAL_MS = 400;
export const HISTORY_LIMIT = 30;

export interface UnitDef {
  unit: string;
  name: string;
  num: string;
  persona: string;
  model: string;
  code: string;
  /** Search terms appended to the proposal (same as ADD_TERMS in the n8n 検索語生成 node). */
  terms: string;
}

/** Order = reveal order (same as backend aggregation order). */
export const UNIT_DEFS: UnitDef[] = [
  { unit: 'MELCHIOR-1', name: 'MELCHIOR', num: '1', persona: '科学者', model: 'phi4-mini:latest', code: '473-M', terms: 'データ 統計 費用' },
  { unit: 'BALTHASAR-2', name: 'BALTHASAR', num: '2', persona: '母', model: 'gemma3:1b', code: '219-B', terms: 'リスク 安全 影響' },
  { unit: 'CASPER-3', name: 'CASPER', num: '3', persona: '女', model: 'qwen3:1.7b', code: '806-C', terms: '評判 口コミ 体験談' },
];

const QUERY_SYMBOLS = /[\r\n\t「」『』（）()[\]{}【】〔〕〈〉《》<>＜＞"'“”‘’・、。，．,.!?！？:：;；/\\|#＃*＊~〜…_=+＋^]/g;
const QUERY_BASE_MAX = 60;

/**
 * Predicts the query n8n will build (shown while searching, before the real one comes back).
 * Mirrors the 検索語生成 node: symbols -> space, collapse spaces, first 60 chars + unit terms.
 */
export function buildQuery(proposal: string, def: UnitDef): string {
  const base = Array.from(proposal.replace(QUERY_SYMBOLS, ' ').replace(/\s+/g, ' ').trim())
    .slice(0, QUERY_BASE_MAX)
    .join('')
    .trim();
  return `${base} ${def.terms}`.trim();
}

export const RULE_LABEL: Record<Rule, string> = {
  majority: '多数決',
  unanimous: '全会一致',
};
export const RULE_NEED: Record<Rule, number> = { majority: 2, unanimous: 3 };
