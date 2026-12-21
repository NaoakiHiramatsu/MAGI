import type { Rule } from './types';
// Single source for models / personas / search terms (also written into MAGI_workflow.json by npm run apply-config)
import magiConfig from '../magi.config.json';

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
export const DOC_ENDPOINT = '/api/magi-document';
export const DOC_CONTEXT_ENDPOINT = '/api/magi-document-context';
/** localStorage key for the last DOC REF mode (off / on / required). */
export const DOC_PREF_KEY = 'magi.docref.v1';
/** Attachment limits (magi.config.json documents). magi-docparser enforces its own limits as well. */
export const DOC_LIMITS = {
  maxFiles: Number(magiConfig.documents?.maxFiles) || 5,
  maxFileBytes: (Number(magiConfig.documents?.maxFileMB) || 10) * 1024 * 1024,
};
export const DOC_TYPES = ['pdf', 'xlsx', 'csv', 'docx', 'txt', 'md'] as const;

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
  /** Search terms appended to the proposal (magi.config.json searchTerms = ADD_TERMS in the n8n 検索語生成 node). */
  terms: string;
}

/** Display-only fields; model / persona / search terms come from magi.config.json. Order = reveal order. */
const UNIT_LAYOUT = [
  { unit: 'MELCHIOR-1', name: 'MELCHIOR', num: '1', code: '473-M' },
  { unit: 'BALTHASAR-2', name: 'BALTHASAR', num: '2', code: '219-B' },
  { unit: 'CASPER-3', name: 'CASPER', num: '3', code: '806-C' },
] as const;

const CONFIG_UNITS = magiConfig.units as Record<string, { model: string; persona: string; searchTerms: string }>;

export const UNIT_DEFS: UnitDef[] = UNIT_LAYOUT.map((l) => {
  const u = CONFIG_UNITS[l.unit];
  return { ...l, persona: u.persona, model: u.model, terms: u.searchTerms };
});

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
