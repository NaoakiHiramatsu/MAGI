import {
  API_ENDPOINT,
  DOC_CONTEXT_ENDPOINT,
  DOC_ENDPOINT,
  RULE_NEED,
  SEARCH_ENDPOINT,
  UNIT_DEFS,
  UNIT_ENDPOINT,
  type UnitDef,
} from './config';
import type {
  Decision,
  DocLoc,
  DocRef,
  DocRefStatus,
  ExternalRef,
  MagiResult,
  ParsedDoc,
  Rule,
  SearchRecord,
  UnitDocContext,
  UnitResult,
  UnitSearch,
  Vote,
} from './types';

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

/** Only http(s) links are ever rendered: search results are third-party text. */
export function safeUrl(u: unknown): string | null {
  const s = String(u ?? '');
  return /^https?:\/\//i.test(s) ? s : null;
}

/** Normalizes one unit's search outcome (from /magi-search, mocks or history). */
export function normalizeSearch(raw: unknown, fallbackQuery = ''): UnitSearch {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const results: SearchRecord[] = (Array.isArray(o.results) ? o.results : [])
    .map((r: unknown, i: number): SearchRecord | null => {
      const x = r && typeof r === 'object' ? (r as Record<string, unknown>) : null;
      const url = x && safeUrl(x.url);
      if (!x || !url) return null;
      return {
        id: toRefId(x.id, 'W') ?? `W${i + 1}`,
        title: String(x.title ?? url),
        url,
        snippet: String(x.snippet ?? ''),
        engine: String(x.engine ?? ''),
      };
    })
    .filter((r): r is SearchRecord => !!r);
  return {
    query: String(o.query ?? fallbackQuery),
    results,
    context: String(o.context ?? ''),
    error: o.error ? String(o.error) : null,
  };
}

/** "W1" / "D3"; bare numbers (old history, old search results) become `${bare}${n}`. */
export function toRefId(v: unknown, bare: 'W' | 'D' = 'W'): string | null {
  const s = String(v ?? '').trim().replace(/^\[|\]$/g, '').toUpperCase();
  if (/^[WD]\d+$/.test(s)) return s;
  if (/^\d+$/.test(s) && Number(s) > 0) return `${bare}${Number(s)}`;
  return null;
}

const refOrder = (id: string) => (id[0] === 'W' ? 0 : 100000) + Number(id.slice(1));

function toSources(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const ids = v.map((x) => toRefId(x)).filter((x): x is string => !!x);
  return [...new Set(ids)].sort((a, b) => refOrder(a) - refOrder(b));
}

function toLoc(v: unknown): DocLoc {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const loc: DocLoc = {};
  for (const k of ['page', 'row_start', 'row_end', 'table'] as const) if (Number.isFinite(Number(o[k])) && o[k] !== undefined && o[k] !== null) loc[k] = Number(o[k]);
  for (const k of ['sheet', 'range', 'heading'] as const) if (typeof o[k] === 'string' && o[k]) loc[k] = o[k] as string;
  return loc;
}

/** Normalizes a document reference (from /magi-document-context, mocks or history). */
export function normalizeDocRef(raw: unknown): DocRef | null {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const id = o && toRefId(o.id, 'D');
  if (!o || !id || id[0] !== 'D') return null;
  return {
    id,
    docId: String(o.docId ?? o.doc_id ?? ''),
    filename: String(o.filename ?? 'document'),
    type: String(o.type ?? ''),
    kind: String(o.kind ?? 'text'),
    loc: toLoc(o.loc),
    label: String(o.label ?? ''),
    ...(typeof o.excerpt === 'string' ? { excerpt: o.excerpt } : {}),
  };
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
    usedContext: u.used_context === true || u.usedContext === true,
    usedDocContext: u.used_doc_context === true || u.usedDocContext === true,
    sources: toSources(u.sources),
    droppedRefs: toSources(u.dropped_refs ?? u.droppedRefs),
    ...(u.search && typeof u.search === 'object' ? { search: normalizeSearch(u.search) } : {}),
    ...(Array.isArray(u.docRefs)
      ? { docRefs: u.docRefs.map(normalizeDocRef).filter((r): r is DocRef => !!r) }
      : {}),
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
  const decision: Decision =
    obj.decision === '可決' || obj.decision === '否決' || obj.decision === '保留' ? obj.decision : computed;
  const docRefs: DocRefStatus[] = ['ok', 'none', 'failed', 'held'];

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
    external: obj.external === 'ok' || obj.external === 'failed' ? (obj.external as ExternalRef) : 'off',
    docRef: docRefs.includes(obj.docRef as DocRefStatus) ? (obj.docRef as DocRefStatus) : 'off',
    ...(typeof obj.holdReason === 'string' ? { holdReason: obj.holdReason } : {}),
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

/** External reference: one call, a search result per unit (keyed by unit id). */
export async function searchUnits(
  proposal: string,
  units: string[],
  signal: AbortSignal,
): Promise<Record<string, UnitSearch>> {
  const json = await postJson(SEARCH_ENDPOINT, { proposal, units }, signal);
  const obj = (Array.isArray(json) ? json[0] : json) as Record<string, unknown> | null;
  const map = obj && typeof obj === 'object' ? obj.units : null;
  if (!map || typeof map !== 'object') throw new MagiError('parse', 'search units missing');
  const out: Record<string, UnitSearch> = {};
  for (const u of units) {
    const raw = (map as Record<string, unknown>)[u];
    out[u] = raw ? normalizeSearch(raw) : { query: '', results: [], context: '', error: 'no result for unit' };
  }
  return out;
}

/**
 * Document reference: one file per call (base64), parsed locally by magi-docparser.
 * Never throws for a bad file: the parser answers status "failed" with a message.
 */
export async function parseDocument(filename: string, contentBase64: string, signal: AbortSignal): Promise<ParsedDoc> {
  const json = await postJson(DOC_ENDPOINT, { filename, content_base64: contentBase64 }, signal);
  const o = (Array.isArray(json) ? json[0] : json) as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') throw new MagiError('parse', 'response is not an object');
  // n8n answers {error: ...} when magi-docparser is unreachable
  if (o.error && !o.status) throw new MagiError('network', typeof o.error === 'string' ? o.error : 'magi-docparser unreachable');
  const status = o.status === 'ready' || o.status === 'empty' ? o.status : 'failed';
  return {
    doc_id: String(o.doc_id ?? ''),
    filename: String(o.filename ?? filename),
    type: String(o.type ?? ''),
    size: Number(o.size) || 0,
    status,
    error: o.error ? String(o.error) : null,
    warnings: Array.isArray(o.warnings) ? o.warnings.map(String) : [],
    stats: o.stats && typeof o.stats === 'object' ? (o.stats as Record<string, number>) : {},
    chunks: Array.isArray(o.chunks)
      ? o.chunks
          .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
          .map((c, i) => ({
            n: Number(c.n) || i + 1,
            kind: String(c.kind ?? 'text'),
            heading: typeof c.heading === 'string' ? c.heading : null,
            text: String(c.text ?? ''),
            loc: toLoc(c.loc),
          }))
      : [],
  };
}

/** Document reference: per-unit selection for this proposal (only ready documents are sent). */
export async function selectDocuments(
  proposal: string,
  units: string[],
  documents: ParsedDoc[],
  signal: AbortSignal,
): Promise<Record<string, UnitDocContext>> {
  const docs = documents.map(({ doc_id, filename, type, status, chunks }) => ({ doc_id, filename, type, status, chunks }));
  const json = await postJson(DOC_CONTEXT_ENDPOINT, { proposal, units, documents: docs }, signal);
  const obj = (Array.isArray(json) ? json[0] : json) as Record<string, unknown> | null;
  const map = obj && typeof obj === 'object' ? obj.units : null;
  if (!map || typeof map !== 'object') {
    throw new MagiError('parse', obj && obj.error ? 'magi-docparser unreachable' : 'document units missing');
  }
  const out: Record<string, UnitDocContext> = {};
  for (const u of units) {
    const raw = ((map as Record<string, unknown>)[u] ?? {}) as Record<string, unknown>;
    const refs = (Array.isArray(raw.refs) ? raw.refs : []).map(normalizeDocRef).filter((r): r is DocRef => !!r);
    out[u] = { context: String(raw.context ?? ''), refs, chars: Number(raw.chars) || 0, files: Number(raw.files) || 0 };
  }
  return out;
}

/**
 * Sequential mode: one unit per call.
 * context = that unit's web search text, docContext = its document passages (each omitted when empty).
 */
export async function deliberateUnit(
  proposal: string,
  def: UnitDef,
  signal: AbortSignal,
  context?: string,
  docContext?: string,
): Promise<UnitResult> {
  const payload: Record<string, string> = { proposal, unit: def.unit };
  if (context) payload.context = context;
  if (docContext) payload.doc_context = docContext;
  const json = await postJson(UNIT_ENDPOINT, payload, signal);
  const obj = Array.isArray(json) ? json[0] : json;
  if (!obj || typeof obj !== 'object') throw new MagiError('parse', 'response is not an object');
  return normalizeUnit(def, obj);
}

/** Builds the final result from per-unit answers (same rule logic as the n8n aggregation node). */
export function assembleResult(
  proposal: string,
  rule: Rule,
  units: UnitResult[],
  external: ExternalRef = 'off',
  docRef: DocRefStatus = 'off',
): MagiResult {
  return normalizeResult({ proposal, rule, units, external, docRef, decided_at: new Date().toISOString() }, proposal, rule);
}

/** REQUIRED document reference not satisfied: no unit is asked, the run is put on hold. */
export function holdResult(proposal: string, rule: Rule, reason: string, external: ExternalRef): MagiResult {
  const units = UNIT_DEFS.map((def) => ({
    unit: def.unit,
    persona: def.persona,
    model: null,
    vote: '棄権',
    confidence: 0,
    reason: `審議保留：${reason}`,
    thinking: null,
  }));
  return normalizeResult(
    { proposal, rule, units, external, docRef: 'held', decision: '保留', holdReason: reason, decided_at: new Date().toISOString() },
    proposal,
    rule,
  );
}
