'use client';

import { useId, useState } from 'react';
import type {
  SubscriberStats,
  SubscriberTrendRange,
} from '@/types/delivery-stats';
import {
  ManagementSection,
  useManagementClasses,
} from '../../components/ManagementSurface';

const RANGES: Array<{ value: SubscriberTrendRange; label: string }> = [
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: 'all', label: 'All time' },
];

const VIEW_W = 820;
const VIEW_H = 304;
const LEFT = 56;
const RIGHT = 16;
const PLOT_W = VIEW_W - LEFT - RIGHT;
const PAD_X = 12;
const INNER_W = PLOT_W - PAD_X * 2;

const TOP_Y = 14;
const TOP_H = 136;
const TOP_BOTTOM = TOP_Y + TOP_H;

const DELTA_LABEL_Y = 170;
const DELTA_TOP = 182;
const ZERO_Y = 234;
const DELTA_BOTTOM = 272;
const ADD_MAX_H = ZERO_Y - DELTA_TOP;
const UNSUB_MAX_H = DELTA_BOTTOM - ZERO_Y;
const X_LABEL_Y = 294;

function formatShortDate(isoDay: string, includeYear = false) {
  const date = new Date(`${isoDay}T00:00:00.000Z`);
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(includeYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });
}

function formatCompactCount(value: number) {
  if (Math.abs(value) >= 10_000) {
    return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return value.toLocaleString();
}

function formatSigned(value: number) {
  if (value > 0) return `+${value.toLocaleString()}`;
  if (value < 0) return `−${Math.abs(value).toLocaleString()}`;
  return '0';
}

export default function SubscriberGrowthChart({
  stats,
  range,
  loading = false,
  onRangeChange,
}: {
  stats: SubscriberStats;
  range: SubscriberTrendRange;
  loading?: boolean;
  onRangeChange: (next: SubscriberTrendRange) => void;
}) {
  const classes = useManagementClasses();
  const gradientId = useId();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const { trend } = stats;
  const points = trend.points;
  const count = points.length;
  const hovered =
    activeIndex !== null && activeIndex >= 0 && activeIndex < count
      ? points[activeIndex]
      : null;

  const subscriberValues = points.map(point => point.subscribers);
  const rawMin = subscriberValues.length ? Math.min(...subscriberValues) : 0;
  const rawMax = subscriberValues.length ? Math.max(...subscriberValues) : 0;
  const yMin = rawMin === rawMax ? Math.max(0, rawMin - 1) : rawMin;
  const yMax = rawMin === rawMax ? rawMax + 1 : rawMax;
  const yMid = Math.round((yMin + yMax) / 2);

  const maxAdded = Math.max(0, ...points.map(point => point.added));
  const maxUnsub = Math.max(0, ...points.map(point => point.unsubscribed));

  const xStep = count > 1 ? INNER_W / (count - 1) : 0;
  const xFor = (index: number) =>
    count <= 1 ? LEFT + PLOT_W / 2 : LEFT + PAD_X + index * xStep;
  const yForSub = (value: number) =>
    TOP_BOTTOM - ((value - yMin) / Math.max(1, yMax - yMin)) * TOP_H;

  const barWidth =
    count > 0
      ? Math.max(3, Math.min(18, (INNER_W / Math.max(count, 1)) * 0.62))
      : 8;

  const linePath = points
    .map(
      (point, index) =>
        `${index === 0 ? 'M' : 'L'} ${xFor(index).toFixed(1)} ${yForSub(point.subscribers).toFixed(1)}`
    )
    .join(' ');

  const areaPath =
    count > 0
      ? `${linePath} L ${xFor(count - 1).toFixed(1)} ${TOP_BOTTOM} L ${xFor(0).toFixed(1)} ${TOP_BOTTOM} Z`
      : '';

  const tickIndices: number[] = [];
  if (count > 0) {
    const tickCount = Math.min(5, count);
    for (let i = 0; i < tickCount; i++) {
      const idx =
        tickCount === 1 ? 0 : Math.round((i * (count - 1)) / (tickCount - 1));
      if (!tickIndices.includes(idx)) tickIndices.push(idx);
    }
  }

  const spansMultipleYears =
    count > 1 &&
    points[0].date.slice(0, 4) !== points[count - 1].date.slice(0, 4);

  const colors = classes.isDarkMode
    ? {
        grid: '#1f2937',
        axis: '#9ca3af',
        line: '#38bdf8',
        areaTop: '#38bdf8',
        add: '#34d399',
        unsub: '#fb7185',
        crosshair: '#4b5563',
        zero: '#374151',
      }
    : {
        grid: '#e5e7eb',
        axis: '#6b7280',
        line: '#0284c7',
        areaTop: '#0284c7',
        add: '#10b981',
        unsub: '#e11d48',
        crosshair: '#9ca3af',
        zero: '#cbd5e1',
      };

  const rangeLabel =
    range === '30d'
      ? 'Last 30 days'
      : range === '90d'
        ? 'Last 90 days'
        : 'All time';

  return (
    <ManagementSection
      title="Subscriber growth & unsubscribes"
      description={`${stats.currentSubscribers.toLocaleString()} active subscribers (${stats.emailSubscribers.toLocaleString()} email · ${stats.smsSubscribers.toLocaleString()} SMS). Tracks new chapter subscribers and confirmed unsubscribes (email one-click and SMS STOP).`}
      actions={
        <div
          aria-label="Chart date range"
          className={`inline-flex rounded-md border p-0.5 ${
            classes.isDarkMode ? 'border-gray-700' : 'border-gray-300'
          }`}
          role="group"
        >
          {RANGES.map(option => {
            const selected = option.value === range;
            return (
              <button
                aria-pressed={selected}
                className={`rounded px-2.5 py-1 text-xs font-semibold transition ${
                  selected
                    ? classes.isDarkMode
                      ? 'bg-gray-100 text-gray-900'
                      : 'bg-gray-900 text-white'
                    : classes.isDarkMode
                      ? 'text-gray-300 hover:bg-gray-800'
                      : 'text-gray-700 hover:bg-gray-100'
                }`}
                disabled={loading}
                key={option.value}
                onClick={() => onRangeChange(option.value)}
                type="button"
              >
                {option.label}
              </button>
            );
          })}
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 rounded-full bg-sky-500"
            />
            <span className={classes.mutedText}>Active subscribers</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 rounded-sm bg-emerald-500"
            />
            <span className={classes.mutedText}>New subscribers</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 rounded-sm bg-rose-500"
            />
            <span className={classes.mutedText}>Unsubscribes</span>
          </span>
        </div>

        <div
          aria-live="polite"
          className={`flex flex-wrap items-center gap-2 font-medium ${classes.mutedText}`}
        >
          {hovered ? (
            <>
              <span
                className={
                  classes.isDarkMode ? 'text-gray-100' : 'text-gray-900'
                }
              >
                {trend.granularity === 'week'
                  ? `Week of ${formatShortDate(hovered.date, spansMultipleYears)}`
                  : formatShortDate(hovered.date, spansMultipleYears)}
              </span>
              <span>·</span>
              <span>{hovered.subscribers.toLocaleString()} active</span>
              <span>·</span>
              <span
                className={
                  classes.isDarkMode ? 'text-emerald-400' : 'text-emerald-600'
                }
              >
                +{hovered.added.toLocaleString()} new
              </span>
              <span>·</span>
              <span
                className={
                  classes.isDarkMode ? 'text-rose-400' : 'text-rose-600'
                }
              >
                −{hovered.unsubscribed.toLocaleString()} unsub
                {hovered.unsubscribed > 0 &&
                  ` (${hovered.emailUnsubscribed} email, ${hovered.smsUnsubscribed} SMS)`}
              </span>
            </>
          ) : (
            <>
              <span
                className={
                  classes.isDarkMode ? 'text-gray-100' : 'text-gray-900'
                }
              >
                {rangeLabel}
              </span>
              <span>·</span>
              <span
                className={
                  classes.isDarkMode ? 'text-emerald-400' : 'text-emerald-600'
                }
              >
                +{trend.addedInRange.toLocaleString()} new
              </span>
              <span>·</span>
              <span
                className={
                  classes.isDarkMode ? 'text-rose-400' : 'text-rose-600'
                }
              >
                −{trend.unsubscribedInRange.toLocaleString()} unsub
              </span>
              <span>·</span>
              <span>{formatSigned(trend.netChangeInRange)} net</span>
            </>
          )}
        </div>
      </div>

      {count === 0 ? (
        <p className={`py-8 text-center text-sm ${classes.mutedText}`}>
          No subscriber history is available yet.
        </p>
      ) : (
        <div
          className={`overflow-x-auto transition-opacity ${loading ? 'opacity-60' : 'opacity-100'}`}
        >
          <svg
            aria-label="Subscriber growth and unsubscribes over time"
            className="h-auto min-w-[540px] w-full select-none"
            onMouseLeave={() => setActiveIndex(null)}
            role="img"
            viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                <stop
                  offset="0%"
                  stopColor={colors.areaTop}
                  stopOpacity={classes.isDarkMode ? 0.28 : 0.2}
                />
                <stop
                  offset="100%"
                  stopColor={colors.areaTop}
                  stopOpacity={0.01}
                />
              </linearGradient>
            </defs>

            {/* Upper band gridlines & Y-axis ticks */}
            {[
              { value: yMax, y: TOP_Y },
              { value: yMid, y: TOP_Y + TOP_H / 2 },
              { value: yMin, y: TOP_BOTTOM },
            ].map((tick, idx) => (
              <g key={`${tick.value}-${idx}`}>
                <line
                  stroke={colors.grid}
                  strokeDasharray={idx === 2 ? undefined : '3 3'}
                  x1={LEFT}
                  x2={VIEW_W - RIGHT}
                  y1={tick.y}
                  y2={tick.y}
                />
                <text
                  dominantBaseline="middle"
                  fill={colors.axis}
                  fontSize={10}
                  textAnchor="end"
                  x={LEFT - 8}
                  y={tick.y}
                >
                  {formatCompactCount(tick.value)}
                </text>
              </g>
            ))}

            {/* Cumulative subscriber area & line */}
            <path d={areaPath} fill={`url(#${gradientId})`} />
            <path
              d={linePath}
              fill="none"
              stroke={colors.line}
              strokeLinejoin="round"
              strokeWidth={2.25}
            />

            {/* Lower band header */}
            <text
              fill={colors.axis}
              fontSize={10}
              fontWeight={600}
              x={LEFT}
              y={DELTA_LABEL_Y}
            >
              {trend.granularity === 'week'
                ? 'Weekly changes (+new / −unsubscribed)'
                : 'Daily changes (+new / −unsubscribed)'}
            </text>

            {/* Lower band gridlines & zero baseline */}
            <line
              stroke={colors.grid}
              strokeDasharray="3 3"
              x1={LEFT}
              x2={VIEW_W - RIGHT}
              y1={DELTA_TOP}
              y2={DELTA_TOP}
            />
            <line
              stroke={colors.zero}
              x1={LEFT}
              x2={VIEW_W - RIGHT}
              y1={ZERO_Y}
              y2={ZERO_Y}
            />
            <line
              stroke={colors.grid}
              strokeDasharray="3 3"
              x1={LEFT}
              x2={VIEW_W - RIGHT}
              y1={DELTA_BOTTOM}
              y2={DELTA_BOTTOM}
            />

            <text
              dominantBaseline="middle"
              fill={colors.axis}
              fontSize={10}
              textAnchor="end"
              x={LEFT - 8}
              y={DELTA_TOP}
            >
              {maxAdded > 0 ? `+${formatCompactCount(maxAdded)}` : '+0'}
            </text>
            <text
              dominantBaseline="middle"
              fill={colors.axis}
              fontSize={10}
              textAnchor="end"
              x={LEFT - 8}
              y={ZERO_Y}
            >
              0
            </text>
            <text
              dominantBaseline="middle"
              fill={colors.axis}
              fontSize={10}
              textAnchor="end"
              x={LEFT - 8}
              y={DELTA_BOTTOM}
            >
              {maxUnsub > 0 ? `−${formatCompactCount(maxUnsub)}` : '0'}
            </text>

            {/* Daily/weekly bars */}
            {points.map((point, index) => {
              const cx = xFor(index);
              const addH =
                point.added > 0 && maxAdded > 0
                  ? Math.max(3, (point.added / maxAdded) * ADD_MAX_H)
                  : 0;
              const unsubH =
                point.unsubscribed > 0 && maxUnsub > 0
                  ? Math.max(3, (point.unsubscribed / maxUnsub) * UNSUB_MAX_H)
                  : 0;
              const isSelected = activeIndex === index;

              return (
                <g key={point.date}>
                  {addH > 0 && (
                    <rect
                      fill={colors.add}
                      height={addH}
                      opacity={isSelected ? 1 : 0.85}
                      rx={1.5}
                      width={barWidth}
                      x={cx - barWidth / 2}
                      y={ZERO_Y - addH}
                    />
                  )}
                  {unsubH > 0 && (
                    <rect
                      fill={colors.unsub}
                      height={unsubH}
                      opacity={isSelected ? 1 : 0.85}
                      rx={1.5}
                      width={barWidth}
                      x={cx - barWidth / 2}
                      y={ZERO_Y}
                    />
                  )}
                </g>
              );
            })}

            {/* Hover crosshair and active point dot */}
            {hovered && activeIndex !== null && (
              <g pointerEvents="none">
                <line
                  stroke={colors.crosshair}
                  strokeDasharray="3 3"
                  x1={xFor(activeIndex)}
                  x2={xFor(activeIndex)}
                  y1={TOP_Y}
                  y2={DELTA_BOTTOM}
                />
                <circle
                  cx={xFor(activeIndex)}
                  cy={yForSub(hovered.subscribers)}
                  fill={colors.line}
                  r={4.5}
                  stroke={classes.isDarkMode ? '#111827' : '#ffffff'}
                  strokeWidth={2}
                />
              </g>
            )}

            {/* X-axis date ticks */}
            {tickIndices.map(index => (
              <text
                fill={colors.axis}
                fontSize={10}
                key={points[index].date}
                textAnchor={
                  index === 0 ? 'start' : index === count - 1 ? 'end' : 'middle'
                }
                x={xFor(index)}
                y={X_LABEL_Y}
              >
                {formatShortDate(points[index].date, spansMultipleYears)}
              </text>
            ))}

            {/* Invisible hover hit targets */}
            {points.map((point, index) => {
              const step = count > 1 ? xStep : PLOT_W;
              const startX =
                index === 0 ? LEFT : Math.max(LEFT, xFor(index) - step / 2);
              const endX =
                index === count - 1
                  ? VIEW_W - RIGHT
                  : Math.min(VIEW_W - RIGHT, xFor(index) + step / 2);
              return (
                <rect
                  fill="transparent"
                  height={DELTA_BOTTOM - TOP_Y}
                  key={`hit-${point.date}`}
                  onMouseEnter={() => setActiveIndex(index)}
                  width={Math.max(1, endX - startX)}
                  x={startX}
                  y={TOP_Y}
                />
              );
            })}
          </svg>
        </div>
      )}
    </ManagementSection>
  );
}
