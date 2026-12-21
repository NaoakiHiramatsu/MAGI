import { useCallback, useEffect, useRef, useState } from 'react';
import { assembleResult, deliberate, deliberateUnit, MagiError, searchUnits, toMagiError } from './api';
import { API_MODE, buildQuery, HISTORY_LIMIT, REVEAL_INTERVAL_MS, RULE_NEED, UNIT_DEFS, USE_MOCK } from './config';
import { loadHistory, loadSearchPref, saveHistory, saveSearchPref } from './history';
import { mockDeliberate, mockSearch, mockUnit, MOCK_SCENARIOS } from './mock';
import type { ExternalRef, HistoryEntry, MagiResult, Phase, Rule, UnitResult, UnitSearch, UnitState } from './types';
import type { RefInfo } from './components/UnitPanel';
import { Header } from './components/Header';
import { ProposalForm } from './components/ProposalForm';
import { UnitPanel } from './components/UnitPanel';
import { Hub } from './components/Hub';
import { Verdict } from './components/Verdict';
import { UnitLog } from './components/UnitLog';
import { HistoryList } from './components/HistoryList';

const VOTE_STATE = { 承認: 'approve', 否決: 'reject', 棄権: 'abstain' } as const;
const EMPTY: (UnitResult | null)[] = [null, null, null];
const EMPTY_SEARCH: (UnitSearch | null)[] = [null, null, null];
/** External reference only exists for the per-unit webhook (batch /magi is unchanged). */
const SEARCH_AVAILABLE = API_MODE === 'sequential';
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
  /** 外部参照 ON/OFF (persisted). */
  const [searchOn, setSearchOn] = useState<boolean>(() => loadSearchPref());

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
  /** Search outcome per unit (UNIT_DEFS index) for the current run. */
  const [searches, setSearches] = useState<(UnitSearch | null)[]>(EMPTY_SEARCH);
  /** The current run uses external reference. */
  const [searchRun, setSearchRun] = useState(false);

  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory());
  const [activeId, setActiveId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const startRef = useRef(0);

  const busy = phase === 'searching' || phase === 'deliberating';
  const searchEnabled = SEARCH_AVAILABLE && searchOn;

  const changeSearch = (on: boolean) => {
    setSearchOn(on);
    saveSearchPref(on);
  };

  // persist history
  const firstSave = useRef(true);
  useEffect(() => {
    if (firstSave.current) {
      firstSave.current = false;
      return;
    }
    saveHistory(history);
  }, [history]);

  // elapsed-time counter from the start of the search (or deliberation)
  useEffect(() => {
    if (phase !== 'searching' && phase !== 'deliberating') return;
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
    setSearches(EMPTY_SEARCH);
    setSearchRun(false);
  };

  /**
   * External reference: one /magi-search call for all units.
   * A failed search never stops the deliberation: units then run without context.
   */
  const runSearch = async (
    text: string,
    ac: AbortController,
  ): Promise<{ ctx: (UnitSearch | null)[]; external: ExternalRef } | null> => {
    try {
      const map = USE_MOCK
        ? await mockSearch(text, scenario, ac.signal)
        : await searchUnits(text, UNIT_DEFS.map((d) => d.unit), ac.signal);
      if (abortRef.current !== ac) return null;
      const ctx = UNIT_DEFS.map((d) => map[d.unit] ?? null);
      setSearches(ctx);
      return { ctx, external: 'ok' };
    } catch (e) {
      const err = toMagiError(e);
      if (err.kind === 'aborted') throw err;
      if (abortRef.current !== ac) return null;
      const ctx = UNIT_DEFS.map(
        (d): UnitSearch => ({ query: buildQuery(text, d), results: [], context: '', error: `外部参照失敗: ${err.message}` }),
      );
      setSearches(ctx);
      return { ctx, external: 'failed' };
    }
  };

  /** Sequential mode: MELCHIOR -> BALTHASAR -> CASPER, each lit as soon as it answers. */
  const runSequential = async (
    text: string,
    ac: AbortController,
    ctx: (UnitSearch | null)[] | null,
    external: ExternalRef,
  ): Promise<MagiResult | null> => {
    const got: UnitResult[] = [];
    for (let i = 0; i < UNIT_DEFS.length; i++) {
      setActive(i);
      const t0 = Date.now();
      const search = ctx?.[i] ?? null;
      const context = search?.context || undefined;
      const u = USE_MOCK
        ? await mockUnit(i, scenario, ac.signal, context)
        : await deliberateUnit(text, UNIT_DEFS[i], ac.signal, context);
      if (abortRef.current !== ac) return null;
      const timed: UnitResult = { ...u, durationMs: Date.now() - t0, ...(ctx ? { search } : {}) };
      got.push(timed);
      setShown((s) => {
        const n = [...s];
        n[i] = timed;
        return n;
      });
    }
    setActive(null);
    return assembleResult(text, rule, got, external);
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
    setSearchRun(searchEnabled);
    setPhase(searchEnabled ? 'searching' : 'deliberating');

    try {
      let ref: Awaited<ReturnType<typeof runSearch>> = null;
      if (searchEnabled) {
        ref = await runSearch(text, ac);
        if (!ref) return; // superseded
        setPhase('deliberating');
      }
      const r =
        API_MODE === 'sequential'
          ? await runSequential(text, ac, ref?.ctx ?? null, ref?.external ?? 'off')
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
  }, [proposal, rule, scenario, phase, searchEnabled]);

  const abort = () => abortRef.current?.abort();

  const openHistory = (e: HistoryEntry) => {
    if (busy) return;
    resetView();
    setProposal(e.proposal);
    setRule(e.rule);
    setElapsedMs(e.elapsedMs ?? 0);
    setResult(e);
    setActiveId(e.id);
    const ss = e.units.map((u) => u.search ?? null);
    setSearches(ss);
    setSearchRun(ss.some(Boolean));
    setPhase('revealing'); // replay the reveal sequence
  };

  const unitState = (i: number): UnitState => {
    const u = shown[i];
    if (u) return VOTE_STATE[u.vote];
    switch (phase) {
      case 'searching':
        return 'searching';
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

  /** REF row of a unit panel: typed query while searching, then the record count. */
  const refInfo = (i: number): RefInfo | null => {
    if (!searchRun) return null;
    if (phase === 'searching') return { status: 'searching', query: buildQuery(proposal.trim(), UNIT_DEFS[i]), count: 0 };
    const s = searches[i];
    if (!s) return null;
    return { status: s.error ? 'failed' : 'done', query: s.query, count: s.results.length };
  };

  const toggleSelect = (unit: string) => setSelected((s) => (s === unit ? null : unit));

  const decisionClass =
    phase === 'done' && result ? (result.decision === '可決' ? 'is-pass' : 'is-fail') : '';

  const coreStateLabel =
    phase === 'searching'
      ? '外部参照中'
      : phase === 'deliberating'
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
      <Header phase={phase} searchOn={searchEnabled} />

      <main className="layout">
        <div className="col-main">
          <ProposalForm
            proposal={proposal}
            rule={rule}
            scenario={scenario}
            searchOn={searchOn}
            searchAvailable={SEARCH_AVAILABLE}
            onSearch={changeSearch}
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
                <span>REF · {(busy || phase === 'idle' ? searchEnabled : searchRun) ? 'ON' : 'OFF'}</span>
                <span>SYNC · {busy ? 'ACTIVE' : 'NOMINAL'}</span>
              </span>
            </div>
            <div className={`core-state core-state--${phase}${decisionClass ? ` ${decisionClass}` : ''}`} aria-hidden="true">
              <span className="core-kanji">{coreStateLabel}</span>
              <span className="tag">
                {phase === 'done'
                  ? 'VERDICT LOCKED'
                  : phase === 'error'
                    ? 'LINK DOWN'
                    : phase === 'searching'
                      ? 'SEARCHING'
                      : 'ARBITRATION'}
              </span>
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
                  refInfo={refInfo(idx)}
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
          {USE_MOCK
            ? 'MOCK://LOCAL'
            : API_MODE === 'sequential'
              ? `${searchEnabled ? '/api/magi-search + ' : ''}/api/magi-unit ×3 → n8n`
              : '/api/magi → n8n'}
        </span>
      </footer>
    </div>
  );
}
