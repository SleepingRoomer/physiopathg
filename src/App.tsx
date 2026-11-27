import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Moon, Pause, Play, Sun, Tag } from 'lucide-react';
import {
  AnatomyRegion,
  BreathMode,
  computeCardiacMechanics,
  effusionVolumeToPressure,
  getDynamicInsight,
  PathologyMode,
  SimulationParams,
  TraceMode,
} from './physiology/hemodynamics';
import { HeartAtlasCanvas } from './components/HeartAtlasCanvas';
import { LivePressureStrip } from './components/LivePressureStrip';

declare global {
  interface Window {
    __physioAtlas?: {
      setState: (opts: {
        mode?: PathologyMode;
        effusionMl?: number;
        stiffness?: number;
        breathMode?: BreathMode;
        traceMode?: TraceMode;
        showLabels?: boolean;
        dark?: boolean;
        paused?: boolean;
        t?: number;
      }) => void;
    };
  }
}

export default function App() {
  const [mode, setMode] = useState<PathologyMode>('tamponnade');
  const [effusionMl, setEffusionMl] = useState<number>(340);
  const [stiffness, setStiffness] = useState<number>(0.88);
  const [breathMode, setBreathMode] = useState<BreathMode>('auto');
  const [traceMode, setTraceMode] = useState<TraceMode>('arterial');
  const [showLabels, setShowLabels] = useState<boolean>(false);
  const [hoveredRegion, setHoveredRegion] = useState<AnatomyRegion | null>(null);

  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });

  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  });

  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [simTime, setSimTime] = useState<number>(0.82);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const pausedRef = useRef<boolean>(isPaused || reducedMotion);
  pausedRef.current = isPaused || reducedMotion;

  const simTimeRef = useRef<number>(simTime);
  simTimeRef.current = simTime;

  // Clean 60fps loop — completely idle when paused or reduced-motion
  useEffect(() => {
    if (reducedMotion || isPaused) return;
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min((now - lastTs) / 1000, 0.05);
      lastTs = now;
      if (!pausedRef.current) {
        const nextT = simTimeRef.current + dt;
        simTimeRef.current = nextT;
        setSimTime(nextT);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [reducedMotion, isPaused]);

  const params: SimulationParams = useMemo(
    () => ({ mode, effusionMl, stiffness, breathMode }),
    [mode, effusionMl, stiffness, breathMode]
  );

  const mechanics = useMemo(
    () => computeCardiacMechanics(simTime, params),
    [simTime, params]
  );

  const insight = useMemo(
    () => getDynamicInsight(params, mechanics),
    [params, mechanics]
  );

  // Jump cleanly to exact Diastole or Systole for calm anatomical study
  const jumpToPhase = useCallback(
    (phase: 'diastole' | 'systole') => {
      const period = 60 / mechanics.hr;
      const targetBeat = phase === 'systole' ? 0.17 : 0.56;
      const n = Math.round((1.0 - targetBeat * period) / period);
      const exactT = Math.max(0.05, (n + targetBeat) * period);
      pausedRef.current = true;
      setIsPaused(true);
      simTimeRef.current = exactT;
      setSimTime(exactT);
    },
    [mechanics.hr]
  );

  // Deterministic inspection hook for headless visual verification
  useEffect(() => {
    window.__physioAtlas = {
      setState: (opts) => {
        if (opts.mode !== undefined) setMode(opts.mode);
        if (opts.effusionMl !== undefined) setEffusionMl(opts.effusionMl);
        if (opts.stiffness !== undefined) setStiffness(opts.stiffness);
        if (opts.breathMode !== undefined) setBreathMode(opts.breathMode);
        if (opts.traceMode !== undefined) setTraceMode(opts.traceMode);
        if (opts.showLabels !== undefined) setShowLabels(opts.showLabels);
        if (opts.dark !== undefined) setIsDark(opts.dark);
        if (opts.paused !== undefined) {
          pausedRef.current = opts.paused;
          setIsPaused(opts.paused);
        }
        if (opts.t !== undefined) {
          simTimeRef.current = opts.t;
          setSimTime(opts.t);
        }
      },
    };
    return () => {
      delete window.__physioAtlas;
    };
  }, []);

  const handleModeSelect = (next: PathologyMode) => {
    setMode(next);
    if (next === 'tamponnade') {
      setTraceMode('arterial');
    } else if (next === 'constriction') {
      setTraceMode('pressure');
    } else {
      setTraceMode('arterial');
    }
  };

  // Precomputed points for mini Pericardial Pressure-Volume J-curve
  const jCurvePath = useMemo(() => {
    const pts: string[] = [];
    for (let ml = 0; ml <= 450; ml += 15) {
      const x = (ml / 450) * 100;
      const y = 34 - (effusionVolumeToPressure(ml) / 26) * 30;
      pts.push(`${ml === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, []);

  const jDotX = (effusionMl / 450) * 100;
  const jDotY = 34 - (effusionVolumeToPressure(effusionMl) / 26) * 30;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] transition-colors duration-200">
      {/* Whisper-quiet single-row studio header */}
      <header className="border-b border-[var(--line)] bg-[var(--surface)]/90 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <span className="shrink-0 whitespace-nowrap text-base font-extrabold tracking-tight text-[var(--accent)]">
              Physiopath
            </span>
            <span aria-hidden="true" className="text-[var(--ink-muted)]">
              ·
            </span>
            <h1 className="truncate text-sm font-semibold text-[var(--ink)] sm:text-base">
              Le cœur comprimé
            </h1>
          </div>

          {/* Primary 3-mode pathology selector */}
          <div
            role="tablist"
            aria-label="État péricardique"
            className="hidden items-center rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-0.5 sm:inline-flex"
          >
            {(
              [
                ['normal', 'Normal'],
                ['tamponnade', 'Tamponnade'],
                ['constriction', 'Constriction'],
              ] as [PathologyMode, string][]
            ).map(([id, label]) => {
              const active = mode === id;
              return (
                <button
                  key={id}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={() => handleModeSelect(id)}
                  className={`shrink-0 whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink)]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setIsDark((d) => !d)}
            aria-label={isDark ? 'Passer en mode clair' : 'Passer en mode sombre'}
            className="inline-flex shrink-0 items-center justify-center rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-2 text-[var(--ink-secondary)] transition-colors hover:text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>

        {/* Mobile mode switcher */}
        <div className="flex border-t border-[var(--line)] bg-[var(--surface-subtle)] p-1.5 sm:hidden">
          <div role="tablist" aria-label="État péricardique mobile" className="grid w-full grid-cols-3 gap-1">
            {(
              [
                ['normal', 'Normal'],
                ['tamponnade', 'Tamponnade'],
                ['constriction', 'Constriction'],
              ] as [PathologyMode, string][]
            ).map(([id, label]) => {
              const active = mode === id;
              return (
                <button
                  key={id}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={() => handleModeSelect(id)}
                  className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                      : 'text-[var(--ink-secondary)]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Main Studio Workspace — Airy 2-column balance, zero clutter */}
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:py-8">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.62fr)_minmax(320px,1fr)] lg:items-start">
          {/* LEFT: Pure, Breathing Anatomical Atlas Stage */}
          <section aria-label="Planche anatomique interactive">
            <div className="overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)]">
              <HeartAtlasCanvas
                mechanics={mechanics}
                isDark={isDark}
                showLabels={showLabels}
                hoveredRegion={hoveredRegion}
                onHoverRegion={setHoveredRegion}
              />

              {/* Subtle anatomical hover caption OR quiet playback footer */}
              <div className="flex flex-col gap-2.5 border-t border-[var(--line)] bg-[var(--surface)] px-4 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1">
                  {hoveredRegion ? (
                    <p className="truncate text-[var(--ink)]">
                      <span className="font-bold">{hoveredRegion.name}</span>
                      <span className="mx-1.5 text-[var(--ink-muted)]">—</span>
                      <span className="text-[var(--ink-secondary)]">{hoveredRegion.role}</span>
                    </p>
                  ) : (
                    <p className="truncate text-[var(--ink-muted)]">
                      Survole une structure ·{' '}
                      <span className="font-medium text-[var(--ink-secondary)]">
                        {mechanics.isInspiration ? 'Inspiration' : 'Expiration'}
                      </span>{' '}
                      ·{' '}
                      <span className="font-medium text-[var(--ink-secondary)]">
                        {mechanics.sys > 0.34 ? 'Systole' : 'Diastole'}
                      </span>
                    </p>
                  )}
                </div>

                {/* Tactile playback & phase controls */}
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => !reducedMotion && setIsPaused((p) => !p)}
                    disabled={reducedMotion}
                    aria-label={isPaused ? 'Reprendre' : 'Pause'}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--line)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--line-strong)] disabled:opacity-45"
                  >
                    {isPaused || reducedMotion ? (
                      <Play className="h-3 w-3" />
                    ) : (
                      <Pause className="h-3 w-3" />
                    )}
                    <span>{isPaused || reducedMotion ? 'Lire' : 'Pause'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => jumpToPhase('diastole')}
                    className="rounded-md border border-[var(--line)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--line-strong)]"
                  >
                    Diastole
                  </button>
                  <button
                    type="button"
                    onClick={() => jumpToPhase('systole')}
                    className="rounded-md border border-[var(--line)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] transition-colors hover:border-[var(--line-strong)]"
                  >
                    Systole
                  </button>
                  <button
                    type="button"
                    aria-pressed={showLabels}
                    onClick={() => setShowLabels((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                      showLabels
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--line)] bg-[var(--surface-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink)]'
                    }`}
                  >
                    <Tag className="h-3 w-3" />
                    <span>Repères</span>
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* RIGHT: Focused Direct-Manipulation Pedagogical Rail (Zero clutter!) */}
          <aside className="space-y-6 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
            {/* 1. Dynamic 1-2 sentence physiological insight */}
            <div>
              <h2 className="text-lg font-bold leading-snug tracking-tight text-[var(--ink)]">
                {insight.headline}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ink-secondary)]">
                {insight.body}
              </p>
            </div>

            {/* 2. Primary physical cause control (Direct manipulation) */}
            <div className="space-y-4 border-t border-[var(--line)] pt-5">
              {mode === 'tamponnade' && (
                <div>
                  <div className="mb-2 flex items-baseline justify-between">
                    <label
                      htmlFor="effusion-slider"
                      className="text-xs font-semibold text-[var(--ink)]"
                    >
                      Volume de l’épanchement
                    </label>
                    <span className="font-mono-num text-xs font-semibold text-[var(--accent)]">
                      {effusionMl} mL · {Math.round(mechanics.periPressure)} mmHg
                    </span>
                  </div>
                  <input
                    id="effusion-slider"
                    type="range"
                    min={0}
                    max={450}
                    step={5}
                    value={effusionMl}
                    onChange={(e) => setEffusionMl(Number(e.target.value))}
                    className="physio-slider"
                  />

                  {/* Tiny intuitive Pericardial Pressure-Volume J-curve right beneath the slider */}
                  <div className="mt-2.5 flex items-center gap-3">
                    <svg
                      viewBox="0 0 104 38"
                      className="h-9 w-28 shrink-0 overflow-visible"
                      aria-hidden="true"
                    >
                      <line x1="0" y1="34" x2="100" y2="34" stroke="var(--line)" strokeWidth="1" />
                      <path
                        d={jCurvePath}
                        fill="none"
                        stroke="var(--ink-muted)"
                        strokeWidth="1.5"
                      />
                      <circle
                        cx={jDotX}
                        cy={jDotY}
                        r="3.4"
                        fill="var(--arterial)"
                        stroke="var(--surface)"
                        strokeWidth="1.5"
                      />
                    </svg>
                    <p className="text-[11px] leading-snug text-[var(--ink-muted)]">
                      Courbe pression-volume du péricarde : la pression s’envole dès que la réserve
                      d’extensibilité est épuisée.
                    </p>
                  </div>
                </div>
              )}

              {mode === 'constriction' && (
                <div>
                  <div className="mb-2 flex items-baseline justify-between">
                    <label
                      htmlFor="stiffness-slider"
                      className="text-xs font-semibold text-[var(--ink)]"
                    >
                      Rigidité de la coque péricardique
                    </label>
                    <span className="font-mono-num text-xs font-semibold text-[var(--accent)]">
                      {Math.round(stiffness * 100)} %
                    </span>
                  </div>
                  <input
                    id="stiffness-slider"
                    type="range"
                    min={0}
                    max={100}
                    step={2}
                    value={Math.round(stiffness * 100)}
                    onChange={(e) => setStiffness(Number(e.target.value) / 100)}
                    className="physio-slider"
                  />
                  <div className="mt-1.5 flex justify-between text-[11px] text-[var(--ink-muted)]">
                    <span>Souple</span>
                    <span>Fibrose</span>
                    <span>Coque calcifiée</span>
                  </div>
                </div>
              )}

              {/* Respiratory control — essential to FEEL ventricular interdependence */}
              <div>
                <div className="mb-2 flex items-baseline justify-between">
                  <span className="text-xs font-semibold text-[var(--ink)]">Respiration</span>
                  <span className="text-[11px] text-[var(--ink-muted)]">
                    Observer la bascule septale
                  </span>
                </div>
                <div
                  role="group"
                  aria-label="Contrôle de la respiration"
                  className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface-subtle)] p-1"
                >
                  {(
                    [
                      ['auto', 'Cycle'],
                      ['inspiration', 'Inspiration'],
                      ['expiration', 'Expiration'],
                    ] as [BreathMode, string][]
                  ).map(([id, label]) => {
                    const active = breathMode === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setBreathMode(id)}
                        className={`rounded-md py-1.5 text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                            : 'text-[var(--ink-secondary)] hover:text-[var(--ink)]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 3. Three quiet, essential clinical vitals */}
            <div className="grid grid-cols-3 gap-3 border-t border-[var(--line)] pt-4">
              <div>
                <p className="text-[11px] text-[var(--ink-muted)]">PA</p>
                <p className="mt-0.5 font-mono-num text-sm font-bold text-[var(--ink)]">
                  {mechanics.sbp}/{mechanics.dbp}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[var(--ink-muted)]">Fréquence</p>
                <p className="mt-0.5 font-mono-num text-sm font-bold text-[var(--ink)]">
                  {mechanics.hr} <span className="text-[11px] font-normal text-[var(--ink-muted)]">bpm</span>
                </p>
              </div>
              <div>
                <p className="text-[11px] text-[var(--ink-muted)]">PVC</p>
                <p className="mt-0.5 font-mono-num text-sm font-bold text-[var(--ink)]">
                  {mechanics.cvpMmHg}{' '}
                  <span className="text-[11px] font-normal text-[var(--ink-muted)]">mmHg</span>
                </p>
              </div>
            </div>

            {/* 4. Single crisp live pressure oscilloscope */}
            <div className="border-t border-[var(--line)] pt-4">
              <LivePressureStrip
                traceMode={traceMode}
                onChangeTraceMode={setTraceMode}
                params={params}
                mechanics={mechanics}
              />
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
