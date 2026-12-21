import { useCallback, useEffect, useRef, useState } from 'react';
import { assembleResult, deliberate, deliberateUnit, MagiError, toMagiError } from './api';
import { API_MODE, HISTORY_LIMIT, REVEAL_INTERVAL_MS, RULE_NEED, UNIT_DEFS, USE_MOCK } from './config';
import { loadHistory, saveHistory } from './history';
import { mockDeliberate, mockUnit, MOCK_SCENARIOS } from './mock';
import type { HistoryEntry, MagiResult, Phase, Rule, UnitResult, UnitState } from './types';
import { Header } from './components/Header';
import { ProposalForm } from './components/ProposalForm';
import { UnitPanel } from './components/UnitPanel';
import { Hub } from './components/Hub';
import { Verdict } from './components/Verdict';
import { UnitLog } from './components/UnitLog';
import { HistoryList } from './components/HistoryList';

const VOTE_STATE = { 承認: 'approve', 否決: 'reject', 棄権: 'abstain' } as const;
const EMPTY: (UnitResult | null)[] = [null, null, null];
const REVEAL_LEAD_MS = 300;
const VERDICT_DELAY_MS = 500;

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
  /** Final result (all three units + decision). */
  const [result, setResult] = useState<MagiResult | null>(null);
  /** Units currently lit on screen, by UNIT_DEFS index. */
  const [shown, setShown] = useState<(UnitResult | null)[]>(EMPTY);
  /** Unit being processed right now (sequential mode). */
  const [active, setActive] = useState<number | null>(null);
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

  // reveal: light up units not yet shown one by one, then the verdict
  useEffect(() => {
    if (phase !== 'revealing' || !result) return;
    const timers: number[] = [];
    const missing = [0, 1, 2].filter((i) => !shown[i]);
    missing.forEach((i, k) => {
      timers.push(
        window.setTimeout(
          () =>
            setShown((s) => {
              const n = [...s];
              n[i] = result.units[i];
              return n;
            }),
          REVEAL_LEAD_MS + k * REVEAL_INTERVAL_MS,
        ),
      );
    });
    timers.push(
      window.setTimeout(() => {
        setVerdictShown(true);
        setPhase('done');
      }, REVEAL_LEAD_MS + missing.length * REVEAL_INTERVAL_MS + VERDICT_DELAY_MS),
    );
    return () => timers.forEach((t) => window.clearTimeout(t));
    // `shown` is read once at the start of the reveal on purpose
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, result]);

  // abort in-flight request on unmount
  useEffect(() => () => abortRef.current?.abort(), []);

  const resetView = () => {
    setResult(null);
    setShown(EMPTY);
    setActive(null);
    setVerdictShown(false);
    setError(null);
    setSelected(null);
    setActiveId(null);
  };

  /** Sequential mode: MELCHIOR -> BALTHASAR -> CASPER, each lit as soon as it answers. */
  const runSequential = async (text: string, ac: AbortController): Promise<MagiResult | null> => {
    const got: UnitResult[] = [];
    for (let i = 0; i < UNIT_DEFS.length; i++) {
      setActive(i);
      const t0 = Date.now();
      const u = USE_MOCK
        ? await mockUnit(i, scenario, ac.signal)
        : await deliberateUnit(text, UNIT_DEFS[i], ac.signal);
      if (abortRef.current !== ac) return null;
      const timed: UnitResult = { ...u, durationMs: Date.now() - t0 };
      got.push(timed);
      setShown((s) => {
        const n = [...s];
        n[i] = timed;
        return n;
      });
    }
    setActive(null);
    return assembleResult(text, rule, got);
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
      const r =
        API_MODE === 'sequential'
          ? await runSequential(text, ac)
          : USE_MOCK
            ? await mockDeliberate(text, rule, scenario, ac.signal)
            : await deliberate(text, rule, ac.signal);
      if (!r || abortRef.current !== ac) return; // superseded
      const took = Date.now() - startRef.current;
      const entry: HistoryEntry = { ...r, id: newId(), source: USE_MOCK ? 'mock' : 'live', elapsedMs: took };
      setElapsedMs(took);
      setResult(r);
      setActiveId(entry.id);
      setHistory((h) => [entry, ...h].slice(0, HISTORY_LIMIT));
      setPhase('revealing');
    } catch (e) {
      if (abortRef.current !== ac) return;
      setActive(null);
      setError(toMagiError(e));
      setElapsedMs(Date.now() - startRef.current);
      setPhase('error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    const u = shown[i];
    if (u) return VOTE_STATE[u.vote];
    switch (phase) {
      case 'deliberating':
        if (API_MODE === 'batch') return 'thinking';
        return i === active ? 'thinking' : 'queued';
      case 'error':
        return error?.kind === 'aborted' ? 'idle' : 'offline';
      case 'revealing':
      case 'done':
        return 'collating';
      default:
        return 'idle';
    }
  };

  const toggleSelect = (unit: string) => setSelected((s) => (s === unit ? null : unit));

  const decisionClass =
    phase === 'done' && result ? (result.decision === '可決' ? 'is-pass' : 'is-fail') : '';

  const coreStateLabel =
    phase === 'deliberating'
      ? '審議進行'
      : phase === 'revealing'
        ? '票決集計'
        : phase === 'done'
          ? '判定確定'
          : phase === 'error'
            ? '回線断絶'
            : '判定待機';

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
            <div className="core-title" aria-hidden="true">
              <span className="core-kanji">合議演算</span>
              <span className="core-info tag">
                <span>ARRAY · TRIAD-07</span>
                <span>LINK · {API_MODE === 'sequential' ? 'SERIAL' : 'BATCH'}</span>
                <span>QUORUM · {RULE_NEED[result?.rule ?? rule]}/3</span>
                <span>SYNC · {phase === 'deliberating' ? 'ACTIVE' : 'NOMINAL'}</span>
              </span>
            </div>
            <div className={`core-state core-state--${phase}${decisionClass ? ` ${decisionClass}` : ''}`} aria-hidden="true">
              <span className="core-kanji">{coreStateLabel}</span>
              <span className="tag">{phase === 'done' ? 'VERDICT LOCKED' : phase === 'error' ? 'LINK DOWN' : 'ARBITRATION'}</span>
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
                  data={shown[idx]}
                  state={unitState(idx)}
                  selected={selected === def.unit}
                  onSelect={() => {
                    if (shown[idx]) toggleSelect(def.unit);
                  }}
                />
              );
            })}
            <Hub phase={phase} rule={result?.rule ?? rule} shown={shown} elapsedMs={elapsedMs} />
          </section>

          <Verdict
            phase={phase}
            result={result}
            verdictShown={verdictShown}
            error={error}
            elapsedMs={elapsedMs}
            activeUnit={active !== null ? UNIT_DEFS[active].unit : null}
            doneCount={shown.filter(Boolean).length}
          />

          <UnitLog shown={shown} selected={selected} onSelect={toggleSelect} />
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
        <span>MAGI CONSENSUS TERMINAL · BUILD 0.2.0</span>
        <span>
          ENDPOINT{' '}
          {USE_MOCK ? 'MOCK://LOCAL' : API_MODE === 'sequential' ? '/api/magi-unit ×3 → n8n' : '/api/magi → n8n'}
        </span>
      </footer>
    </div>
  );
}
