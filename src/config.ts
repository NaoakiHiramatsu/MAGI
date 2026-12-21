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
}

/** Order = reveal order (same as backend aggregation order). */
export const UNIT_DEFS: UnitDef[] = [
  { unit: 'MELCHIOR-1', name: 'MELCHIOR', num: '1', persona: '科学者', model: 'phi4-mini:latest', code: '473-M' },
  { unit: 'BALTHASAR-2', name: 'BALTHASAR', num: '2', persona: '母', model: 'gemma4:e2b', code: '219-B' },
  { unit: 'CASPER-3', name: 'CASPER', num: '3', persona: '女', model: 'qwen3:1.7b', code: '806-C' },
];

export const RULE_LABEL: Record<Rule, string> = {
  majority: '多数決',
  unanimous: '全会一致',
};
export const RULE_NEED: Record<Rule, number> = { majority: 2, unanimous: 3 };
