import { useCallback, useEffect, useRef, useState } from 'react';
import {
  assembleResult,
  deliberate,
  deliberateUnit,
  holdResult,
  MagiError,
  parseDocument,
  searchUnits,
  selectDocuments,
  toMagiError,
} from './api';
import {
  API_MODE,
  buildQuery,
  DOC_LIMITS,
  DOC_TYPES,
  HISTORY_LIMIT,
  REVEAL_INTERVAL_MS,
  RULE_NEED,
  UNIT_DEFS,
  USE_MOCK,
} from './config';
import { loadDocPref, loadHistory, loadSearchPref, saveDocPref, saveHistory, saveSearchPref } from './history';
import { mockDeliberate, mockParse, mockSearch, mockSelect, mockUnit, MOCK_SCENARIOS } from './mock';
import type {
  AttachedDoc,
  DocMode,
  DocRefStatus,
  ExternalRef,
  HistoryEntry,
  MagiResult,
  ParsedDoc,
  Phase,
  Rule,
  UnitDocContext,
  UnitResult,
  UnitSearch,
  UnitState,
} from './types';
import type { DocInfo, RefInfo } from './components/UnitPanel';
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
const EMPTY_DOC: (UnitDocContext | null)[] = [null, null, null];
/** Web / document reference only exist for the per-unit webhook (batch /magi is unchanged). */
const REF_AVAILABLE = API_MODE === 'sequential';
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

function extOf(name: string): string {
  return (name.match(/\.([A-Za-z0-9]+)$/)?.[1] ?? '').toLowerCase();
}

/** File -> base64 (without the data: prefix). */
function readBase64(file: File, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    const onAbort = () => {
      r.abort();
      reject(new MagiError('aborted', 'removed'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    r.onload = () => {
      signal.removeEventListener('abort', onAbort);
      const s = String(r.result ?? '');
      resolve(s.slice(s.indexOf(',') + 1));
    };
    r.onerror = () => reject(new MagiError('parse', 'ファイルを読み込めませんでした'));
    r.readAsDataURL(file);
  });
}

function docErrorText(e: MagiError): string {
  if (e.kind === 'notfound') return '資料解析の Webhook が未登録です（MAGI_workflow.json を取り込み直してください）';
  if (e.kind === 'network') return '解析サービスに接続できません（npm run setup:docparser を確認してください）';
  if (e.kind === 'http') return `解析サービスがエラーを返しました（${e.message}）`;
  return `解析結果を読み取れませんでした（${e.message}）`;
}

export default function App() {
  const [proposal, setProposal] = useState('');
  const [rule, setRule] = useState<Rule>('majority');
  const [scenario, setScenario] = useState(MOCK_SCENARIOS[0].id);
  /** 外部参照 ON/OFF (persisted). */
  const [searchOn, setSearchOn] = useState<boolean>(() => loadSearchPref());
  /** 添付資料参照 OFF/ON/REQUIRED (persisted). */
  const [docMode, setDocMode] = useState<DocMode>(() => loadDocPref());
  /** Attached files (memory only). */
  const [docs, setDocs] = useState<AttachedDoc[]>([]);
  const [docNotice, setDocNotice] = useState<string | null>(null);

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
  /** Document passages per unit for the current run. */
  const [docCtx, setDocCtx] = useState<(UnitDocContext | null)[]>(EMPTY_DOC);
  /** Document reference status of the current run ('off' = not used). */
  const [docRun, setDocRun] = useState<DocRefStatus>('off');

  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory());
  const [activeId, setActiveId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const docAborts = useRef(new Map<string, AbortController>());
  const startRef = useRef(0);

  const busy = phase === 'searching' || phase === 'docref' || phase === 'deliberating';
  const searchEnabled = REF_AVAILABLE && searchOn;
  const docEnabled = REF_AVAILABLE && docMode !== 'off';
  const docsBusy = docs.some((d) => d.status === 'loading' || d.status === 'analyzing');

  const changeSearch = (on: boolean) => {
    setSearchOn(on);
    saveSearchPref(on);
  };
  const changeDocMode = (m: DocMode) => {
    setDocMode(m);
    saveDocPref(m);
  };

  // persist history (document excerpts are stripped in saveHistory)
  const firstSave = useRef(true);
  useEffect(() => {
    if (firstSave.current) {
      firstSave.current = false;
      return;
    }
    saveHistory(history);
  }, [history]);

  // elapsed-time counter from the start of the search / document reference / deliberation
  useEffect(() => {
    if (!busy) return;
    const t = window.setInterval(() => setElapsedMs(Date.now() - startRef.current), 100);
    return () => window.clearInterval(t);
  }, [busy]);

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

  // abort in-flight requests on unmount
  useEffect(
    () => () => {
      abortRef.current?.abort();
      docAborts.current.forEach((c) => c.abort());
    },
    [],
  );

  // ------------------------------------------------------------ attachments
  const patchDoc = (key: string, patch: Partial<AttachedDoc>) =>
    setDocs((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)));

  const analyze = async (key: string, file: File) => {
    const ac = new AbortController();
    docAborts.current.set(key, ac);
    try {
      let parsed: ParsedDoc;
      if (USE_MOCK) {
        patchDoc(key, { status: 'analyzing' });
        parsed = await mockParse(file.name, file.size, ac.signal);
      } else {
        const b64 = await readBase64(file, ac.signal);
        patchDoc(key, { status: 'analyzing' });
        parsed = await parseDocument(file.name, b64, ac.signal);
      }
      patchDoc(key, { status: parsed.status, error: parsed.error, warnings: parsed.warnings, doc: parsed.status === 'ready' ? parsed : null });
    } catch (e) {
      const err = toMagiError(e);
      if (err.kind !== 'aborted') patchDoc(key, { status: 'failed', error: docErrorText(err) });
    } finally {
      docAborts.current.delete(key);
    }
  };

  const addFiles = (files: File[]) => {
    setDocNotice(null);
    const room = DOC_LIMITS.maxFiles - docs.length;
    if (room <= 0) {
      setDocNotice(`添付できるのは ${DOC_LIMITS.maxFiles} 件までです`);
      return;
    }
    if (files.length > room) setDocNotice(`添付できるのは ${DOC_LIMITS.maxFiles} 件までです（${files.length - room} 件は追加していません）`);
    const added: [AttachedDoc, File | null][] = files.slice(0, room).map((file) => {
      const ext = extOf(file.name);
      const base = { key: newId(), name: file.name, ext, size: file.size, warnings: [], doc: null };
      if (!(DOC_TYPES as readonly string[]).includes(ext)) {
        return [{ ...base, status: 'failed', error: `非対応のファイル形式です（対応：${DOC_TYPES.join(', ').toUpperCase()}）` }, null];
      }
      if (file.size > DOC_LIMITS.maxFileBytes) {
        return [{ ...base, status: 'failed', error: `ファイルサイズが上限（${DOC_LIMITS.maxFileBytes / 1024 / 1024}MB）を超えています` }, null];
      }
      if (file.size === 0) return [{ ...base, status: 'failed', error: '空のファイルです' }, null];
      return [{ ...base, status: 'loading', error: null }, file];
    });
    setDocs((ds) => [...ds, ...added.map(([d]) => d)]);
    for (const [d, file] of added) if (file) void analyze(d.key, file);
  };

  const removeDoc = (key: string) => {
    docAborts.current.get(key)?.abort();
    setDocs((ds) => ds.filter((d) => d.key !== key));
    setDocNotice(null);
  };

  // ------------------------------------------------------------ deliberation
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
    setDocCtx(EMPTY_DOC);
    setDocRun('off');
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

  /**
   * Document reference: per-unit passage selection for this proposal.
   * ON: continues without documents when nothing is usable. REQUIRED: the run is put on hold instead.
   * Only the proposal and already-parsed chunks are sent, and only to the local parser.
   */
  const runDocs = async (
    text: string,
    ac: AbortController,
  ): Promise<{ ctx: (UnitDocContext | null)[]; status: DocRefStatus; holdReason?: string } | null> => {
    const required = docMode === 'required';
    const ready = docs.filter((d) => d.status === 'ready' && d.doc).map((d) => d.doc as ParsedDoc);
    const finish = (ctx: (UnitDocContext | null)[], status: DocRefStatus, holdReason?: string) => {
      setDocCtx(ctx);
      setDocRun(status);
      return { ctx, status, holdReason };
    };
    if (!ready.length) {
      const why = docs.length ? '解析できた添付資料がありません' : '添付資料がありません';
      return required ? finish(EMPTY_DOC, 'held', why) : finish(EMPTY_DOC, 'none');
    }
    try {
      const map = USE_MOCK
        ? await mockSelect(ready, ac.signal)
        : await selectDocuments(text, UNIT_DEFS.map((d) => d.unit), ready, ac.signal);
      if (abortRef.current !== ac) return null;
      const ctx = UNIT_DEFS.map((d) => map[d.unit] ?? null);
      if (required && ctx.every((c) => !c || !c.context)) {
        return finish(ctx, 'held', '議題に関連する記述が添付資料から見つかりません');
      }
      return finish(ctx, 'ok');
    } catch (e) {
      const err = toMagiError(e);
      if (err.kind === 'aborted') throw err;
      if (abortRef.current !== ac) return null;
      return required ? finish(EMPTY_DOC, 'held', `資料の選別に失敗しました（${docErrorText(err)}）`) : finish(EMPTY_DOC, 'failed');
    }
  };

  /** Sequential mode: MELCHIOR -> BALTHASAR -> CASPER, each lit as soon as it answers. */
  const runSequential = async (
    text: string,
    ac: AbortController,
    ctx: (UnitSearch | null)[] | null,
    external: ExternalRef,
    dctx: (UnitDocContext | null)[] | null,
    docStatus: DocRefStatus,
  ): Promise<MagiResult | null> => {
    const got: UnitResult[] = [];
    for (let i = 0; i < UNIT_DEFS.length; i++) {
      setActive(i);
      const t0 = Date.now();
      const search = ctx?.[i] ?? null;
      const context = search?.context || undefined;
      const docContext = dctx?.[i]?.context || undefined;
      const u = USE_MOCK
        ? await mockUnit(i, scenario, ac.signal, context, docContext)
        : await deliberateUnit(text, UNIT_DEFS[i], ac.signal, context, docContext);
      if (abortRef.current !== ac) return null;
      const timed: UnitResult = {
        ...u,
        durationMs: Date.now() - t0,
        ...(ctx ? { search } : {}),
        ...(dctx ? { docRefs: dctx[i]?.refs ?? [] } : {}),
      };
      got.push(timed);
      setShown((s) => {
        const n = [...s];
        n[i] = timed;
        return n;
      });
    }
    setActive(null);
    return assembleResult(text, rule, got, external, docStatus);
  };

  const start = useCallback(async () => {
    const text = proposal.trim();
    if (!text || busy) return;

    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    resetView();
    startRef.current = Date.now();
    setElapsedMs(0);
    setSearchRun(searchEnabled);
    setPhase(searchEnabled ? 'searching' : docEnabled ? 'docref' : 'deliberating');

    const finish = (r: MagiResult) => {
      const took = Date.now() - startRef.current;
      const entry: HistoryEntry = { ...r, id: newId(), source: USE_MOCK ? 'mock' : 'live', elapsedMs: took };
      setElapsedMs(took);
      setResult(r);
      setActiveId(entry.id);
      setHistory((h) => [entry, ...h].slice(0, HISTORY_LIMIT));
      setPhase('revealing');
    };

    try {
      let ref: Awaited<ReturnType<typeof runSearch>> = null;
      if (searchEnabled) {
        ref = await runSearch(text, ac);
        if (!ref) return; // superseded
      }
      let doc: Awaited<ReturnType<typeof runDocs>> = null;
      if (docEnabled) {
        setPhase('docref');
        doc = await runDocs(text, ac);
        if (!doc) return; // superseded
        if (doc.status === 'held') {
          finish(holdResult(text, rule, doc.holdReason ?? '必須の添付資料を参照できません', ref?.external ?? 'off'));
          return;
        }
      }
      setPhase('deliberating');
      const r =
        API_MODE === 'sequential'
          ? await runSequential(
              text,
              ac,
              ref?.ctx ?? null,
              ref?.external ?? 'off',
              doc ? doc.ctx : null,
              doc ? doc.status : 'off',
            )
          : USE_MOCK
            ? await mockDeliberate(text, rule, scenario, ac.signal)
            : await deliberate(text, rule, ac.signal);
      if (!r || abortRef.current !== ac) return; // superseded
      finish(r);
    } catch (e) {
      if (abortRef.current !== ac) return;
      setActive(null);
      setError(toMagiError(e));
      setElapsedMs(Date.now() - startRef.current);
      setPhase('error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposal, rule, scenario, busy, searchEnabled, docEnabled, docMode, docs]);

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
    const status = e.docRef ?? 'off';
    setDocRun(status);
    setDocCtx(
      status === 'ok'
        ? e.units.map((u) =>
            u.docRefs
              ? { context: '', refs: u.docRefs, chars: 0, files: new Set(u.docRefs.map((r) => r.docId)).size }
              : null,
          )
        : EMPTY_DOC,
    );
    setPhase('revealing'); // replay the reveal sequence
  };

  const held = result?.decision === '保留';

  const unitState = (i: number): UnitState => {
    const u = shown[i];
    if (u) return held ? 'hold' : VOTE_STATE[u.vote];
    switch (phase) {
      case 'searching':
        return 'searching';
      case 'docref':
        return 'docref';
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

  /** DOC row of a unit panel: which files and how much text this unit gets. */
  const docInfo = (i: number): DocInfo | null => {
    if (phase === 'docref') return { status: 'selecting', refs: 0, chars: 0, files: [] };
    if (docRun === 'off') return null;
    if (docRun !== 'ok') return { status: docRun === 'held' ? 'held' : 'none', refs: 0, chars: 0, files: [] };
    const c = docCtx[i];
    if (!c) return { status: 'none', refs: 0, chars: 0, files: [] };
    return { status: 'done', refs: c.refs.length, chars: c.chars, files: [...new Set(c.refs.map((r) => r.filename))] };
  };

  const toggleSelect = (unit: string) => setSelected((s) => (s === unit ? null : unit));

  const decisionClass =
    phase === 'done' && result
      ? result.decision === '可決'
        ? 'is-pass'
        : result.decision === '保留'
          ? 'is-hold'
          : 'is-fail'
      : '';

  const coreStateLabel =
    phase === 'searching'
      ? '外部参照中'
      : phase === 'docref'
        ? '資料照合中'
        : phase === 'deliberating'
          ? '審議進行'
          : phase === 'revealing'
            ? '票決集計'
            : phase === 'done'
              ? held
                ? '審議保留'
                : '判定確定'
              : phase === 'error'
                ? '回線断絶'
                : '判定待機';

  const coreStateTag =
    phase === 'done'
      ? held
        ? 'RESOLUTION SUSPENDED'
        : 'VERDICT LOCKED'
      : phase === 'error'
        ? 'LINK DOWN'
        : phase === 'searching'
          ? 'SEARCHING'
          : phase === 'docref'
            ? 'DOCUMENT REFERENCE'
            : 'ARBITRATION';

  const runningRefs = busy || phase === 'idle';

  return (
    <div className={`app phase-${phase} ${decisionClass}`}>
      <div className="crt" aria-hidden="true" />
      <Header phase={phase} searchOn={searchEnabled} docMode={REF_AVAILABLE ? docMode : 'off'} />

      <main className="layout">
        <div className="col-main">
          <ProposalForm
            proposal={proposal}
            rule={rule}
            scenario={scenario}
            searchOn={searchOn}
            refAvailable={REF_AVAILABLE}
            onSearch={changeSearch}
            docMode={docMode}
            onDocMode={changeDocMode}
            docs={docs}
            docsBusy={docsBusy}
            docNotice={docNotice}
            onAddFiles={addFiles}
            onRemoveDoc={removeDoc}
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
                <span>WEB REF · {(runningRefs ? searchEnabled : searchRun) ? 'ON' : 'OFF'}</span>
                <span>
                  DOC REF ·{' '}
                  {runningRefs
                    ? docEnabled
                      ? docMode === 'required'
                        ? 'REQUIRED'
                        : 'ON'
                      : 'OFF'
                    : docRun === 'off'
                      ? 'OFF'
                      : docRun.toUpperCase()}
                </span>
                <span>SYNC · {busy ? 'ACTIVE' : 'NOMINAL'}</span>
              </span>
            </div>
            <div className={`core-state core-state--${phase}${decisionClass ? ` ${decisionClass}` : ''}`} aria-hidden="true">
              <span className="core-kanji">{coreStateLabel}</span>
              <span className="tag">{coreStateTag}</span>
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
                  docInfo={docInfo(idx)}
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
        <span>MAGI CONSENSUS TERMINAL · BUILD 0.3.0</span>
        <span>
          ENDPOINT{' '}
          {USE_MOCK
            ? 'MOCK://LOCAL'
            : API_MODE === 'sequential'
              ? `${searchEnabled ? '/api/magi-search + ' : ''}${docEnabled ? '/api/magi-document-context + ' : ''}/api/magi-unit ×3 → n8n`
              : '/api/magi → n8n'}
        </span>
      </footer>
    </div>
  );
}
