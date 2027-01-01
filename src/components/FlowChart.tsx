import React, { useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Line, Rectangle, ReferenceLine, ResponsiveContainer, XAxis, YAxis } from 'recharts';

export interface FlowSeries<Row> { key: keyof Row & string; name: string; colour: string; line?: boolean }

const tick = (fontSize: number) => ({ fontSize, fill: 'var(--overview-chart-text)' });

/** Columns per day or cycle. The chosen column rises and its figures appear
 * in the line above, so nothing ever covers the chart. */
export function FlowChart<Row extends { label: string }>({ data, series, hint, titleOf, noteOf, formatValue, formatAxis, chartLabel, height, minWidth, maxBarSize, axisWidth = 66, dense = false }: {
  data: Row[]; series: FlowSeries<Row>[]; hint: string; titleOf: (row: Row) => string; noteOf?: (row: Row) => React.ReactNode;
  formatValue: (value: number, key: string) => string; formatAxis: (value: number) => string; chartLabel?: string;
  height: string; minWidth?: string; maxBarSize?: number; axisWidth?: number; /** Many narrow columns. */ dense?: boolean;
}) {
  const [active, setActive] = useState<number | null>(null);
  const row = active === null ? undefined : data[active];
  const choose = (state: { activeTooltipIndex?: unknown }) => {
    const index = Number(state.activeTooltipIndex ?? NaN);
    setActive(Number.isInteger(index) && data[index] ? index : null);
  };
  return <>
    <div data-chart-readout className="mt-3 flex min-h-11 flex-wrap content-start items-baseline gap-x-4 gap-y-1 text-[11px] text-zinc-400">
      {row ? <><strong className="text-xs text-white">{titleOf(row)}</strong>
        {series.map((item) => row[item.key] === null || row[item.key] === undefined ? null : <span key={item.key} className="inline-flex items-baseline gap-1.5">
          <span aria-hidden="true" className="h-2.5 w-2.5 self-center rounded-sm" style={{ backgroundColor: item.colour }} />{item.name} <strong className="font-mono text-zinc-200">{formatValue(Number(row[item.key]), item.key)}</strong></span>)}
        {noteOf?.(row)}</>
        : <>{series.map((item) => <span key={item.key} className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: item.colour }} />{item.name}</span>)}<span>{hint}</span></>}
    </div>
    <div className={minWidth ? 'overflow-x-auto' : undefined}>
      <div role={chartLabel ? 'img' : undefined} aria-label={chartLabel} className={`${height} min-w-0`} style={{ minWidth }}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} accessibilityLayer={false} aria-hidden="true" margin={{ top: 14, right: 8, bottom: 0, left: 0 }} className="flow-chart" barGap={dense ? 1 : 5} barCategoryGap={dense ? '8%' : '20%'}
            onMouseMove={choose} onClick={choose} onMouseLeave={() => setActive(null)}>
            <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
            <XAxis dataKey="label" tick={tick(11)} axisLine={false} tickLine={false} minTickGap={20} />
            <YAxis tickFormatter={(value) => formatAxis(Number(value))} tick={tick(10)} axisLine={false} tickLine={false} width={axisWidth} />
            <ReferenceLine y={0} stroke="var(--chart-baseline)" />
            {series.map((item) => item.line
              ? <Line key={item.key} dataKey={(row: Row) => row[item.key] as number | null} stroke={item.colour} strokeWidth={2.5} strokeLinecap="round" type="monotone" isAnimationActive={false}
                dot={({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) => typeof cx !== 'number' || typeof cy !== 'number' ? <g key={index} />
                  : <circle key={index} className="chart-dot" data-active={index === active} cx={cx} cy={cy} r={4} fill={item.colour} stroke="var(--chart-surface)" strokeWidth={2} />} activeDot={false} />
              : <Bar key={item.key} dataKey={(row: Row) => row[item.key] as number | null} fill={item.colour} maxBarSize={maxBarSize} isAnimationActive={false}
                shape={({ x, y, width, height, fill, index }: { x?: number; y?: number; width?: number; height?: number; fill?: string; index?: number }) =>
                  <g className="chart-bar" data-active={index === active} data-dimmed={active !== null && index !== active}>
                    <Rectangle x={x} y={y} width={width} height={height} fill={fill} radius={[Math.min(4, (width || 0) / 2), Math.min(4, (width || 0) / 2), 0, 0]} /></g>} />)}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  </>;
}
