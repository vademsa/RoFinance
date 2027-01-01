import React, { useEffect, useRef } from 'react';

export interface DonutSlice { key: string; amount: number; colour: string }

const SIZE = 240, CENTRE = SIZE / 2, INNER = 66, OUTER = 102;
const GAP = 1.5; // Half of the space between two slices.
const ROUND = 4;
const FULL = Math.PI * 2;
const point = (radius: number, angle: number) => `${(CENTRE + radius * Math.sin(angle)).toFixed(3)} ${(CENTRE - radius * Math.cos(angle)).toFixed(3)}`;

/** A ring segment between two radii; `inset` keeps its straight sides parallel to the slice borders. */
function segment(from: number, to: number, inner: number, outer: number, inset = 0) {
  const turn = (radius: number) => Math.asin(Math.min(1, inset / radius));
  const [outerFrom, outerTo, innerFrom, innerTo] = [from + turn(outer), to - turn(outer), from + turn(inner), to - turn(inner)];
  return `M${point(outer, outerFrom)}A${outer} ${outer} 0 ${Number(outerTo - outerFrom > Math.PI)} 1 ${point(outer, outerTo)}`
    + `L${point(inner, innerTo)}A${inner} ${inner} 0 ${Number(innerTo - innerFrom > Math.PI)} 0 ${point(inner, innerFrom)}Z`;
}

function sliceShape(from: number, to: number) {
  // Half of the slice's narrowest width decides how much gap and rounding fit.
  const room = to - from >= Math.PI ? INNER : (INNER + ROUND) * Math.sin((to - from) / 2);
  const gap = Math.min(GAP, room * 0.4);
  const round = Math.min(ROUND, (room - gap) * 0.9);
  return { path: segment(from, to, INNER + round, OUTER - round, gap + round), round };
}

/** The pointer targets never move, so a raised slice cannot slip away from under the cursor. */
export function DonutChart({ slices, active, onActive, onOpen, children }: {
  slices: DonutSlice[]; active: string | null; onActive: (key: string | null) => void; onOpen?: (key: string) => void; children?: React.ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const press = useRef({ touch: false, raised: false });
  const total = slices.reduce((sum, slice) => sum + slice.amount, 0);
  useEffect(() => {
    if (!active) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) onActive(null); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [active, onActive]);
  let angle = 0;
  const shapes = slices.map((slice) => {
    const from = angle, to = angle += total > 0 ? slice.amount / total * FULL : 0;
    return { ...slice, from, to, middle: (from + to) / 2 };
  }).filter((slice) => slice.to > slice.from);
  const whole = shapes.length === 1;
  return <div ref={root} className="donut-chart relative mx-auto aspect-square w-full max-w-[17rem]">
    <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="h-full w-full overflow-visible" aria-hidden="true"
      onPointerLeave={(event) => { if (event.pointerType === 'mouse') onActive(null); }}
      onClick={(event) => { if (event.target === event.currentTarget) onActive(null); }}>
      <g className="donut-ring">{shapes.map((slice) => {
        const { path, round } = whole ? { path: '', round: 0 } : sliceShape(slice.from, slice.to);
        const props = { className: 'chart-slice', 'data-active': active === slice.key, 'data-dimmed': active !== null && active !== slice.key,
          style: { '--lift-x': `${whole ? 0 : Math.sin(slice.middle) * 3}px`, '--lift-y': `${whole ? 0 : -Math.cos(slice.middle) * 3}px` } as React.CSSProperties };
        return whole
          ? <circle key={slice.key} {...props} cx={CENTRE} cy={CENTRE} r={(INNER + OUTER) / 2} fill="none" stroke={slice.colour} strokeWidth={OUTER - INNER} />
          // The stroke has the slice's own colour: it only rounds the corners.
          : <path key={slice.key} {...props} d={path} fill={slice.colour} stroke={slice.colour} strokeWidth={round * 2} strokeLinejoin="round" />;
      })}</g>
      {shapes.map((slice) => {
        const props = { className: onOpen ? 'cursor-pointer' : undefined,
          onPointerEnter: (event: React.PointerEvent) => { if (event.pointerType === 'mouse') onActive(slice.key); },
          onPointerDown: (event: React.PointerEvent) => { press.current = { touch: event.pointerType !== 'mouse', raised: active === slice.key }; },
          // A finger has no hover: the first tap raises the slice, the next one opens it.
          onClick: () => { if (press.current.touch && !press.current.raised) onActive(slice.key); else onOpen?.(slice.key); } };
        return whole
          ? <circle key={slice.key} {...props} cx={CENTRE} cy={CENTRE} r={(INNER + OUTER) / 2} fill="none" stroke="transparent" strokeWidth={OUTER - INNER + 12} pointerEvents="stroke" />
          : <path key={slice.key} {...props} d={segment(slice.from, slice.to, INNER - 4, OUTER + 8)} fill="transparent" />;
      })}
    </svg>
    <div aria-hidden="true" className="pointer-events-none absolute inset-[26%] flex flex-col items-center justify-center text-center">{children}</div>
  </div>;
}
