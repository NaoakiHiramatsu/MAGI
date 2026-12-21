export type Rule = 'majority' | 'unanimous';
export type Vote = '承認' | '否決' | '棄権';
export type Decision = '可決' | '否決';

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
}

export interface HistoryEntry extends MagiResult {
  id: string;
  source: 'mock' | 'live';
  elapsedMs: number;
}

export type Phase = 'idle' | 'deliberating' | 'revealing' | 'done' | 'error';

export type UnitState =
  | 'idle'
  | 'queued'
  | 'thinking'
  | 'collating'
  | 'approve'
  | 'reject'
  | 'abstain'
  | 'offline';
