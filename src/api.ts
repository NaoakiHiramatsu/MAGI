import { API_ENDPOINT, RULE_NEED, UNIT_DEFS, UNIT_ENDPOINT, type UnitDef } from './config';
import type { Decision, MagiResult, Rule, UnitResult, Vote } from './types';

export type MagiErrorKind = 'network' | 'http' | 'notfound' | 'parse' | 'aborted';

export class MagiError extends Error {
  kind: MagiErrorKind;
  status?: number;
  constructor(kind: MagiErrorKind, message: string, status?: number) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

export function toMagiError(e: unknown): MagiError {
  if (e instanceof MagiError) return e;
  if (e instanceof DOMException && e.name === 'AbortError') return new MagiError('aborted', 'aborted by operator');
  if (e instanceof TypeError) return new MagiError('network', e.message);
  return new MagiError('network', e instanceof Error ? e.message : String(e));
}

function toVote(v: unknown): Vote {
  const s = String(v ?? '');
  if (/承認|賛成|可決|approve|yes/i.test(s)) return '承認';
  if (/否決|反対|却下|reject|no/i.test(s)) return '否決';
  return '棄権';
}

/** Normalizes one unit object; a missing unit becomes an abstention. */
export function normalizeUnit(def: UnitDef, raw: unknown): UnitResult {
  const u = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  if (!u) {
    return { unit: def.unit, persona: def.persona, model: null, vote: '棄権', confidence: 0, reason: '応答なし', thinking: null };
  }
  return {
    unit: def.unit,
    persona: String(u.persona || def.persona),
    model: u.model ? String(u.model) : null,
    vote: toVote(u.vote),
    confidence: Math.max(0, Math.min(100, Math.round(Number(u.confidence) || 0))),
    reason: String(u.reason ?? ''),
    thinking: typeof u.thinking === 'string' && u.thinking.trim() ? u.thinking.trim() : null,
    ...(typeof u.durationMs === 'number' ? { durationMs: u.durationMs } : {}),
  };
}

/** Defensive normalization: always returns exactly 3 units in UNIT_DEFS order; decision derived from rule if absent. */
export function normalizeResult(raw: unknown, fallbackProposal: string, fallbackRule: Rule): MagiResult {
  // n8n may wrap the item in an array depending on respond settings
  const obj = (Array.isArray(raw) ? raw[0] : raw) as Record<string, unknown> | null;
  if (!obj || typeof obj !== 'object') throw new MagiError('parse', 'response is not an object');

  const rawUnits = Array.isArray(obj.units) ? (obj.units as Record<string, unknown>[]) : [];
  if (rawUnits.length === 0) throw new MagiError('parse', 'units missing');

  const units = UNIT_DEFS.map((def) => normalizeUnit(def, rawUnits.find((x) => x && String(x.unit) === def.unit)));

  const rule: Rule = obj.rule === 'unanimous' ? 'unanimous' : obj.rule === 'majority' ? 'majority' : fallbackRule;
  const approve = units.filter((u) => u.vote === '承認').length;
  const reject = units.filter((u) => u.vote === '否決').length;
  const computed: Decision = approve >= RULE_NEED[rule] ? '可決' : '否決';
  const decision: Decision = obj.decision === '可決' || obj.decision === '否決' ? obj.decision : computed;

  return {
    proposal: String(obj.proposal ?? fallbackProposal),
    rule,
    decision,
    approve,
    reject,
    abstain: 3 - approve - reject,
    units,
    display: String(obj.display ?? ''),
    decided_at: typeof obj.decided_at === 'string' ? obj.decided_at : new Date().toISOString(),
  };
}

/** POST JSON with no timeout (local LLMs may take minutes); only an operator abort cancels. */
async function postJson(url: string, payload: unknown, signal: AbortSignal): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (e) {
    throw toMagiError(e);
  }

  if (!res.ok) {
    if (res.headers.get('X-Magi-Proxy-Error')) throw new MagiError('network', 'n8n unreachable', res.status);
    if (res.status === 404) throw new MagiError('notfound', 'webhook not registered', 404);
    throw new MagiError('http', `HTTP ${res.status}`, res.status);
  }

  let text: string;
  try {
    text = await res.text();
  } catch (e) {
    throw toMagiError(e);
  }
  if (!text.trim()) throw new MagiError('parse', 'empty response', res.status);
  try {
    return JSON.parse(text);
  } catch {
    throw new MagiError('parse', 'invalid JSON', res.status);
  }
}

/** Batch mode: one call, all three units. */
export async function deliberate(proposal: string, rule: Rule, signal: AbortSignal): Promise<MagiResult> {
  const json = await postJson(API_ENDPOINT, { proposal, rule }, signal);
  return normalizeResult(json, proposal, rule);
}

/** Sequential mode: one unit per call. */
export async function deliberateUnit(proposal: string, def: UnitDef, signal: AbortSignal): Promise<UnitResult> {
  const json = await postJson(UNIT_ENDPOINT, { proposal, unit: def.unit }, signal);
  const obj = Array.isArray(json) ? json[0] : json;
  if (!obj || typeof obj !== 'object') throw new MagiError('parse', 'response is not an object');
  return normalizeUnit(def, obj);
}

/** Builds the final result from per-unit answers (same rule logic as the n8n aggregation node). */
export function assembleResult(proposal: string, rule: Rule, units: UnitResult[]): MagiResult {
  return normalizeResult({ proposal, rule, units, decided_at: new Date().toISOString() }, proposal, rule);
}
