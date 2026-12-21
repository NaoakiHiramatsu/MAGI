import { useCallback, useEffect, useRef, useState } from 'react';
import { deliberate, MagiError, toMagiError } from './api';
import { HISTORY_LIMIT, REVEAL_INTERVAL_MS, UNIT_DEFS, USE_MOCK } from './config';
import { loadHistory, saveHistory } from './history';
import { mockDeliberate, MOCK_SCENARIOS } from './mock';
import type { HistoryEntry, MagiResult, Phase, Rule, UnitState } from './types';
import { Header } from './components/Header';
import { ProposalForm } from './components/ProposalForm';
import { UnitPanel } from './components/UnitPanel';
import { Hub } from './components/Hub';
import { Verdict } from './components/Verdict';
import { UnitLog } from './components/UnitLog';
import { HistoryList } from './components/HistoryList';

const VOTE_STATE = { 承認: 'approve', 否決: 'reject', 棄権: 'abstain' } as const;

/** Layout slot for each unit (index into UNIT_DEFS). */
const SLOTS: { idx: number; slot: 'top' | 'left' | 'right' }[] = [
  { idx: 1, slot: 'top' }, // BALTHASAR-2
  { idx: 0, slot: 'left' }, // MELCHIOR-1
  { idx: 2, slot: 'right' }, // CASPER-3
];

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

export default function App() {
  const [proposal, setProposal] = useState('');
  const [rule, setRule] = useState<Rule>('majority');
  const [scenario, setScenario] = useState(MOCK_SCENARIOS[0].id);

  const [phase, setPhase] = useState<Phase>('idle');
  const [result, setResult] = useState<MagiResult | null>(null);
  const [revealed, setRevealed] = useState(0);
  const [verdictShown, setVerdictShown] = useState(false);
  const [error, setError] = useState<MagiError | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);

  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory());
  const [activeId, setActiveId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const startRef = useRef(0);

  const busy = phase === 'deliberating';

  // persist history
  const firstSave = useRef(true);
  useEffect(() => {
    if (firstSave.current) {
      firstSave.current = false;
      return;
    }
    saveHistory(history);
  }, [history]);

  // elapsed-time counter while deliberating
  useEffect(() => {
    if (phase !== 'deliberating') return;
    const t = window.setInterval(() => setElapsedMs(Date.now() - startRef.current), 100);
    return () => window.clearInterval(t);
  }, [phase]);

  // staggered reveal: units light up one by one, then the verdict
  useEffect(() => {
    if (phase !== 'revealing' || !result) return;
    const timers: number[] = [];
    const lead = 300;
    result.units.forEach((_, i) => {
      timers.push(window.setTimeout(() => setRevealed(i + 1), lead + i * REVEAL_INTERVAL_MS));
    });
    timers.push(
      window.setTimeout(() => {
        setVerdictShown(true);
        setPhase('done');
      }, lead + result.units.length * REVEAL_INTERVAL_MS + 500),
    );
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [phase, result]);

  // abort in-flight request on unmount
  useEffect(() => () => abortRef.current?.abort(), []);

  const resetView = () => {
    setResult(null);
    setRevealed(0);
    setVerdictShown(false);
    setError(null);
    setSelected(null);
    setActiveId(null);
  };

  const start = useCallback(async () => {
    const text = proposal.trim();
    if (!text || phase === 'deliberating') return;

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    resetView();
    startRef.current = Date.now();
    setElapsedMs(0);
    setPhase('deliberating');

    try {
      const r = USE_MOCK
        ? await mockDeliberate(text, rule, scenario, ac.signal)
        : await deliberate(text, rule, ac.signal);
      if (abortRef.current !== ac) return; // superseded
      const took = Date.now() - startRef.current;
      const entry: HistoryEntry = { ...r, id: newId(), source: USE_MOCK ? 'mock' : 'live', elapsedMs: took };
      setElapsedMs(took);
      setResult(r);
      setActiveId(entry.id);
      setHistory((h) => [entry, ...h].slice(0, HISTORY_LIMIT));
      setPhase('revealing');
    } catch (e) {
      if (abortRef.current !== ac) return;
      setError(toMagiError(e));
      setElapsedMs(Date.now() - startRef.current);
      setPhase('error');
    }
  }, [proposal, rule, scenario, phase]);

  const abort = () => abortRef.current?.abort();

  const openHistory = (e: HistoryEntry) => {
    if (busy) return;
    resetView();
    setProposal(e.proposal);
    setRule(e.rule);
    setElapsedMs(e.elapsedMs ?? 0);
    setResult(e);
    setActiveId(e.id);
    setPhase('revealing'); // replay the reveal sequence
  };

  const unitState = (i: number): UnitState => {
    switch (phase) {
      case 'deliberating':
        return 'thinking';
      case 'error':
        return error?.kind === 'aborted' ? 'idle' : 'offline';
      case 'revealing':
      case 'done': {
        const u = result?.units[i];
        if (!u) return 'offline';
        return i < revealed ? VOTE_STATE[u.vote] : 'collating';
      }
      default:
        return 'idle';
    }
  };

  // models actually used by n8n, taken from the newest live result (falls back to config defaults)
  const knownModels: Record<string, string | null> = {};
  for (const h of history) {
    if (h.source !== 'live') continue;
    for (const u of h.units) if (u.model && !knownModels[u.unit]) knownModels[u.unit] = u.model;
    if (UNIT_DEFS.every((d) => knownModels[d.unit])) break;
  }

  const toggleSelect = (unit: string) => setSelected((s) => (s === unit ? null : unit));

  const decisionClass =
    phase === 'done' && result ? (result.decision === '可決' ? 'is-pass' : 'is-fail') : '';

  return (
    <div className={`app phase-${phase} ${decisionClass}`}>
      <div className="crt" aria-hidden="true" />
      <Header phase={phase} />

      <main className="layout">
        <div className="col-main">
          <ProposalForm
            proposal={proposal}
            rule={rule}
            scenario={scenario}
            busy={busy}
            onProposal={setProposal}
            onRule={setRule}
            onScenario={setScenario}
            onSubmit={start}
            onAbort={abort}
          />

          <section className="core" aria-label="MAGI 演算ユニット">
            <div className="core-deco tag" aria-hidden="true">
              <span>SECTOR 3-C · ARRAY TRIAD</span>
              <span>SYNC {phase === 'deliberating' ? 'ACTIVE' : 'NOMINAL'}</span>
            </div>
            <svg className="core-links" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <line x1="50" y1="30" x2="50" y2="62" />
              <line x1="22" y1="72" x2="40" y2="72" />
              <line x1="78" y1="72" x2="60" y2="72" />
              <line x1="30" y1="45" x2="44" y2="30" className="faint" />
              <line x1="70" y1="45" x2="56" y2="30" className="faint" />
            </svg>
            {SLOTS.map(({ idx, slot }) => {
              const def = UNIT_DEFS[idx];
              return (
                <UnitPanel
                  key={def.unit}
                  def={def}
                  index={idx}
                  slot={slot}
                  data={result?.units[idx] ?? null}
                  knownModel={knownModels[def.unit]}
                  state={unitState(idx)}
                  selected={selected === def.unit}
                  onSelect={() => {
                    if (result && idx < revealed) toggleSelect(def.unit);
                  }}
                />
              );
            })}
            <Hub phase={phase} rule={rule} result={result} revealed={revealed} elapsedMs={elapsedMs} />
          </section>

          <Verdict phase={phase} result={result} verdictShown={verdictShown} error={error} elapsedMs={elapsedMs} />

          <UnitLog result={result} revealed={revealed} selected={selected} onSelect={toggleSelect} />
        </div>

        <aside className="col-side">
          <HistoryList
            entries={history}
            activeId={activeId}
            disabled={busy}
            onOpen={openHistory}
            onClear={() => {
              setHistory([]);
              setActiveId(null);
            }}
          />
        </aside>
      </main>

      <footer className="foot tag">
        <span>MAGI CONSENSUS TERMINAL · BUILD 0.1.0</span>
        <span>ENDPOINT {USE_MOCK ? 'MOCK://LOCAL' : '/api/magi → n8n'}</span>
      </footer>
    </div>
  );
}
