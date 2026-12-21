export type Rule = 'majority' | 'unanimous';
export type Vote = '承認' | '否決' | '棄権';
/** 保留 = deliberation was not run because a REQUIRED document reference could not be satisfied. */
export type Decision = '可決' | '否決' | '保留';

/** One search hit returned by /magi-search (id = the id used in the context text: "W1" ...). */
export interface SearchRecord {
  id: string;
  title: string;
  url: string;
  snippet: string;
  engine: string;
}

/** Per-unit search outcome. error != null = NO SIGNAL; results [] and error null = 0 RECORDS. */
export interface UnitSearch {
  query: string;
  results: SearchRecord[];
  context: string;
  error: string | null;
}

/** External (web) reference status of a whole run. */
export type ExternalRef = 'off' | 'ok' | 'failed';

/** Document reference mode chosen by the operator. */
export type DocMode = 'off' | 'on' | 'required';

/**
 * Document reference status of a whole run.
 * none = ON but no usable document; failed = selection call failed; held = REQUIRED and not satisfied.
 */
export type DocRefStatus = 'off' | 'ok' | 'none' | 'failed' | 'held';

/** Where a chunk came from inside its file. */
export interface DocLoc {
  page?: number;
  sheet?: string;
  range?: string;
  row_start?: number;
  row_end?: number;
  heading?: string;
  table?: number;
}

/** One normalized chunk returned by magi-docparser /parse. */
export interface DocChunk {
  n: number;
  kind: string;
  heading: string | null;
  text: string;
  loc: DocLoc;
}

/** Normalized document (same shape for every file type). */
export interface ParsedDoc {
  doc_id: string;
  filename: string;
  type: string;
  size: number;
  status: 'ready' | 'empty' | 'failed';
  error: string | null;
  warnings: string[];
  stats: Record<string, number>;
  chunks: DocChunk[];
}

/** UI state of one attached file. Kept in memory only (never persisted). */
export interface AttachedDoc {
  key: string;
  name: string;
  ext: string;
  size: number;
  status: 'loading' | 'analyzing' | 'ready' | 'empty' | 'failed';
  error: string | null;
  warnings: string[];
  doc: ParsedDoc | null;
}

/** A document passage given to a unit ("D3"). excerpt is dropped before saving to history. */
export interface DocRef {
  id: string;
  docId: string;
  filename: string;
  type: string;
  kind: string;
  loc: DocLoc;
  label: string;
  excerpt?: string;
}

/** Per-unit result of /magi-document-context. */
export interface UnitDocContext {
  context: string;
  refs: DocRef[];
  chars: number;
  files: number;
}

export interface UnitResult {
  unit: string;
  persona: string;
  model: string | null;
  vote: Vote;
  confidence: number;
  reason: string;
  /** Model's thinking trace (Ollama message.thinking / <think>). null = model doesn't think or backend doesn't send it. */
  thinking: string | null;
  /** UI-side: how long this unit took (sequential mode only). */
  durationMs?: number;
  /** n8n: web search context was passed to the model. */
  usedContext?: boolean;
  /** n8n: document context was passed to the model. */
  usedDocContext?: boolean;
  /** n8n: source ids ("W1", "D3") the model declared it used, already checked against what was passed. */
  sources?: string[];
  /** n8n: ids dropped to fit the context budget. */
  droppedRefs?: string[];
  /** UI-side: this unit's search outcome (kept for the log and history). */
  search?: UnitSearch | null;
  /** UI-side: document passages given to this unit (history keeps them without excerpts). */
  docRefs?: DocRef[] | null;
}

export interface MagiResult {
  proposal: string;
  rule: Rule;
  decision: Decision;
  approve: number;
  reject: number;
  abstain: number;
  units: UnitResult[];
  display: string;
  decided_at: string;
  /** External reference for this run (absent in old history entries = off). */
  external?: ExternalRef;
  /** Document reference for this run (absent in old history entries = off). */
  docRef?: DocRefStatus;
  /** Why the run was put on hold (decision 保留). */
  holdReason?: string;
}

export interface HistoryEntry extends MagiResult {
  id: string;
  source: 'mock' | 'live';
  elapsedMs: number;
}

export type Phase = 'idle' | 'searching' | 'docref' | 'deliberating' | 'revealing' | 'done' | 'error';

export type UnitState =
  | 'idle'
  | 'searching'
  | 'docref'
  | 'queued'
  | 'thinking'
  | 'collating'
  | 'approve'
  | 'reject'
  | 'abstain'
  | 'hold'
  | 'offline';
