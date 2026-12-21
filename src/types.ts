export type Rule = 'majority' | 'unanimous';
export type Vote = '承認' | '否決' | '棄権';
export type Decision = '可決' | '否決';

/** One search hit returned by /magi-search (id = number used in the context text, [1] ...). */
export interface SearchRecord {
  id: number;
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

/** External reference status of a whole run. */
export type ExternalRef = 'off' | 'ok' | 'failed';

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
  /** n8n: search context was passed to the model. */
  usedContext?: boolean;
  /** n8n: source numbers the model declared it used (already range-checked). */
  sources?: number[];
  /** UI-side: this unit's search outcome (kept for the log and history). */
  search?: UnitSearch | null;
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
}

export interface HistoryEntry extends MagiResult {
  id: string;
  source: 'mock' | 'live';
  elapsedMs: number;
}

export type Phase = 'idle' | 'searching' | 'deliberating' | 'revealing' | 'done' | 'error';

export type UnitState =
  | 'idle'
  | 'searching'
  | 'queued'
  | 'thinking'
  | 'collating'
  | 'approve'
  | 'reject'
  | 'abstain'
  | 'offline';
