import { useMemo, useState } from 'react';
import { UI_COPY, type AppLanguage } from '../core/i18n';
import type { PowerBucket } from '../core/powerAnalytics';

interface PowerChartProps {
  buckets: PowerBucket[];
  rangeSeconds: number;
  language: AppLanguage;
}

function formatAxisTime(tsSec: number, rangeSeconds: number): string {
  const d = new Date(tsSec * 1000);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (rangeSeconds <= 86400) {
    return `${hh}:${mm}`;
  }
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  if (rangeSeconds > 7 * 86400) {
    return `${dd}.${mo}`;
  }
  return `${dd}.${mo} ${hh}:${mm}`;
}

function formatTooltipTime(tsSec: number): string {
  const d = new Date(tsSec * 1000);
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mo} ${hh}:${mm}`;
}

export function PowerChart({ buckets, rangeSeconds, language }: PowerChartProps) {
  const t = UI_COPY[language].dashboard;
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 920;
  const height = 280;
  const pad = { top: 20, right: 20, bottom: 34, left: 54 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const geometry = useMemo(() => {
    if (buckets.length === 0) return null;

    const minTs = buckets[0].ts;
    const maxTs = buckets[buckets.length - 1].ts;
    const tsSpan = Math.max(1, maxTs - minTs);

    const rawMaxPower = Math.max(...buckets.map((b) => b.avgPowerW), 50);
    const maxPower = Math.ceil((rawMaxPower * 1.15) / 50) * 50;

    const points = buckets.map((b) => {
      const x = pad.left + ((b.ts - minTs) / tsSpan) * plotW;
      const y = pad.top + plotH - (b.avgPowerW / maxPower) * plotH;
      return { ...b, x, y };
    });

    let linePath = '';
    let areaPath = '';
    points.forEach((p, idx) => {
      if (idx === 0) {
        linePath += `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
        areaPath += `M ${p.x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
      } else {
        linePath += ` L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
        areaPath += ` L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
      }
    });
    const last = points[points.length - 1];
    areaPath += ` L ${last.x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`;

    const onSpans: Array<{ x1: number; x2: number }> = [];
    let spanStart: number | null = null;
    for (let i = 0; i < points.length; i++) {
      const isOn = points[i].onFraction > 0.5;
      if (isOn && spanStart === null) {
        spanStart = points[i].x;
      } else if (!isOn && spanStart !== null) {
        onSpans.push({ x1: spanStart, x2: points[i].x });
        spanStart = null;
      }
    }
    if (spanStart !== null) {
      onSpans.push({ x1: spanStart, x2: last.x });
    }

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
      value: Math.round(maxPower * ratio),
      y: pad.top + plotH - ratio * plotH,
    }));

    const xCount = Math.min(6, points.length);
    const xTicks: Array<{ label: string; x: number }> = [];
    if (xCount >= 2) {
      for (let i = 0; i < xCount; i++) {
        const idx = Math.round((i / (xCount - 1)) * (points.length - 1));
        xTicks.push({
          label: formatAxisTime(points[idx].ts, rangeSeconds),
          x: points[idx].x,
        });
      }
    } else if (points.length === 1) {
      xTicks.push({
        label: formatAxisTime(points[0].ts, rangeSeconds),
        x: points[0].x,
      });
    }

    return { points, linePath, areaPath, onSpans, yTicks, xTicks, maxPower };
  }, [buckets, rangeSeconds, plotW, plotH, pad.left, pad.top]);

  if (!geometry) {
    return (
      <div
        data-testid="power-chart-empty"
        className="flex h-[280px] items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0D131F] dark:text-slate-400"
      >
        {t.chartEmpty}
      </div>
    );
  }

  const activePoint = hoverIdx !== null ? geometry.points[hoverIdx] : null;

  const handlePointerMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    let closestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < geometry.points.length; i++) {
      const dist = Math.abs(geometry.points[i].x - relX);
      if (dist < bestDist) {
        bestDist = dist;
        closestIdx = i;
      }
    }
    setHoverIdx(closestIdx);
  };

  return (
    <div className="relative w-full select-none" data-testid="power-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[260px] w-full overflow-visible sm:h-[280px]"
        onMouseMove={handlePointerMove}
        onMouseLeave={() => setHoverIdx(null)}
        role="img"
        aria-label={t.chartAria}
      >
        <defs>
          <linearGradient id="powerAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {geometry.yTicks.map((tick) => (
          <g key={tick.value}>
            <line
              x1={pad.left}
              y1={tick.y}
              x2={width - pad.right}
              y2={tick.y}
              className="stroke-slate-200 dark:stroke-slate-800"
              strokeDasharray="3 4"
              strokeWidth="1"
            />
            <text
              x={pad.left - 10}
              y={tick.y + 4}
              textAnchor="end"
              className="fill-slate-500 dark:fill-slate-400 font-mono text-[11px]"
            >
              {tick.value}
            </text>
          </g>
        ))}

        <text
          x={pad.left - 10}
          y={pad.top - 6}
          textAnchor="end"
          className="fill-slate-400 dark:fill-slate-500 text-[10px]"
        >
          {t.wattUnit}
        </text>

        {geometry.onSpans.map((span, idx) => (
          <rect
            key={idx}
            x={span.x1}
            y={pad.top}
            width={Math.max(2, span.x2 - span.x1)}
            height={plotH}
            fill="#10B981"
            fillOpacity="0.11"
          />
        ))}

        <path d={geometry.areaPath} fill="url(#powerAreaGrad)" />
        <path
          d={geometry.linePath}
          fill="none"
          className="stroke-sky-600 dark:stroke-sky-400"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {geometry.xTicks.map((tick, idx) => (
          <text
            key={idx}
            x={tick.x}
            y={height - 8}
            textAnchor={idx === 0 ? 'start' : idx === geometry.xTicks.length - 1 ? 'end' : 'middle'}
            className="fill-slate-500 dark:fill-slate-400 font-mono text-[11px]"
          >
            {tick.label}
          </text>
        ))}

        {activePoint && (
          <g>
            <line
              x1={activePoint.x}
              y1={pad.top}
              x2={activePoint.x}
              y2={pad.top + plotH}
              className="stroke-slate-400 dark:stroke-slate-500"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r="4.5"
              className="fill-sky-600 stroke-white dark:fill-sky-400 dark:stroke-[#0B0F17]"
              strokeWidth="2"
            />
          </g>
        )}
      </svg>

      {activePoint && (
        <div
          className="pointer-events-none absolute top-2 right-3 rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-xs shadow-lg dark:border-slate-700/80 dark:bg-[#0F172A]/95"
        >
          <div className="font-mono text-slate-600 dark:text-slate-300">
            {formatTooltipTime(activePoint.ts)}
          </div>
          <div className="mt-0.5 flex items-center gap-2 font-mono">
            <span className="font-semibold text-sky-600 dark:text-sky-400">
              {activePoint.avgPowerW.toFixed(1)} {t.wattUnit}
            </span>
            <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">·</span>
            <span className={activePoint.onFraction > 0.5 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}>
              {activePoint.onFraction > 0.5 ? t.chartHoverOn : t.chartHoverOff}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
