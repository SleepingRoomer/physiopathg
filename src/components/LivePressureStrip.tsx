import React, { useMemo } from 'react';
import {
  CardiacMechanics,
  sampleLiveTrace,
  SimulationParams,
  TraceMode,
} from '../physiology/hemodynamics';

interface LivePressureStripProps {
  traceMode: TraceMode;
  onChangeTraceMode: (m: TraceMode) => void;
  params: SimulationParams;
  mechanics: CardiacMechanics;
}

export const LivePressureStrip: React.FC<LivePressureStripProps> = ({
  traceMode,
  onChangeTraceMode,
  params,
  mechanics,
}) => {
  const data = useMemo(
    () => sampleLiveTrace(traceMode, params, mechanics, 140),
    [traceMode, params, mechanics]
  );

  const W = 380;
  const H = 128;
  const padL = 32;
  const padR = 10;
  const padT = 16;
  const padB = 14;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const mapX = (nx: number) => padL + nx * plotW;
  const mapY = (val: number) => {
    const norm = (val - data.yMin) / (data.yMax - data.yMin || 1);
    return padT + (1 - Math.max(0, Math.min(1, norm))) * plotH;
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--ink)]">{data.title}</span>
        <div
          role="group"
          aria-label="Type de courbe"
          className="inline-flex rounded-md border border-[var(--line)] bg-[var(--surface-subtle)] p-0.5 text-[11px]"
        >
          <button
            type="button"
            onClick={() => onChangeTraceMode('pressure')}
            className={`rounded px-2 py-0.5 font-medium transition-colors ${
              traceMode === 'pressure'
                ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
            }`}
          >
            Cavités
          </button>
          <button
            type="button"
            onClick={() => onChangeTraceMode('arterial')}
            className={`rounded px-2 py-0.5 font-medium transition-colors ${
              traceMode === 'arterial'
                ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                : 'text-[var(--ink-muted)] hover:text-[var(--ink)]'
            }`}
          >
            Pouls
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)]/60 px-2 py-2">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full"
          role="img"
          aria-label={data.title}
          data-testid="live-pressure-strip"
        >
          {/* Inspiration bands */}
          {data.inspBands.map((b, idx) => (
            <rect
              key={idx}
              x={mapX(b.x0)}
              y={padT}
              width={Math.max(1, mapX(b.x1) - mapX(b.x0))}
              height={plotH}
              fill="var(--accent-soft)"
              opacity="0.72"
            />
          ))}

          {/* Horizontal reference ticks */}
          {data.ticks.map((tk) => {
            const y = mapY(tk);
            return (
              <g key={tk}>
                <line
                  x1={padL}
                  y1={y}
                  x2={W - padR}
                  y2={y}
                  stroke="var(--line)"
                  strokeWidth="0.9"
                />
                <text
                  x={padL - 5}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="8.5"
                  className="font-mono-num"
                  fill="var(--ink-muted)"
                >
                  {tk}
                </text>
              </g>
            );
          })}

          {/* Waveforms */}
          {data.series.map((s) => {
            const d = s.points
              .map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapX(p.x).toFixed(1)} ${mapY(p.y).toFixed(1)}`)
              .join(' ');
            return (
              <path
                key={s.id}
                d={d}
                fill="none"
                stroke={s.color}
                strokeWidth={s.dashed ? 1.6 : 2}
                strokeDasharray={s.dashed ? '4 4' : undefined}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            );
          })}
        </svg>

        <div className="mt-1 flex items-center justify-between px-1 text-[11px]">
          <div className="flex items-center gap-3 text-[var(--ink-muted)]">
            {data.series.map((s) => (
              <span key={s.id} className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block h-0.5 w-3"
                  style={{
                    backgroundColor: s.dashed ? 'transparent' : s.color,
                    borderTop: s.dashed ? `2px dashed ${s.color}` : undefined,
                  }}
                />
                {s.label}
              </span>
            ))}
          </div>
          <span className="font-mono-num font-semibold text-[var(--accent)]">
            {data.keyMetric}
          </span>
        </div>
      </div>
    </div>
  );
};
