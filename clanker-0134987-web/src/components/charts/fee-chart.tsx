'use client';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { fmtFee, fmtTime } from '@/lib/format';

const SERIES = '#5b8def'; // validated against the dark surface (dataviz validator: lightness band + 3:1 contrast)
interface Pt { t: number; fee: number; label: string }

/** Single-series step chart of the pool's dynamic LP fee, built from DynamicFeeUpdated logs (+ initial and current fee). */
export function FeeChart({ points, initialFee, initialTs, currentFee, nowTs }: { points: { timestamp?: number; fee: number }[]; initialFee: number; initialTs: number; currentFee: number; nowTs: number }) {
  const data: Pt[] = [{ t: initialTs, fee: initialFee, label: 'initial' }, ...points.filter((p) => p.timestamp).map((p) => ({ t: p.timestamp!, fee: p.fee, label: 'update' })), { t: nowTs, fee: currentFee, label: 'now' }];
  const lo = Math.max(0, Math.floor((Math.min(...data.map((d) => d.fee)) - 250) / 500) * 500);
  const hi = Math.ceil((Math.max(...data.map((d) => d.fee)) + 250) / 500) * 500;
  const ticks = Array.from({ length: (hi - lo) / 500 + 1 }, (_, i) => lo + i * 500);
  return (
    <div className="h-[220px] w-full" role="img" aria-label={`Fee history: ${data.map((d) => `${fmtFee(d.fee)} at ${fmtTime(d.t)}`).join('; ')}`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="#1d1d22" vertical={false} />
          <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} scale="time" tickFormatter={(t) => new Date(t * 1000).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })} stroke="#5f5f69" fontSize={11} tickLine={false} axisLine={{ stroke: '#232329' }} minTickGap={48} />
          <YAxis dataKey="fee" tickFormatter={(v) => fmtFee(v)} stroke="#5f5f69" fontSize={11} tickLine={false} axisLine={false} width={56} domain={[lo, hi]} ticks={ticks} interval={0} />
          <Tooltip
            cursor={{ stroke: '#3a3a44', strokeWidth: 1 }}
            content={({ active, payload }) => active && payload?.[0] ? (
              <div className="rounded-lg border border-border bg-elevated px-3 py-2 text-[12px] shadow-xl">
                <div className="text-muted">{fmtTime((payload[0].payload as Pt).t)}</div>
                <div className="num mt-0.5 font-medium text-fg">{fmtFee((payload[0].payload as Pt).fee)} <span className="text-subtle">· {(payload[0].payload as Pt).label}</span></div>
              </div>
            ) : null}
          />
          <Line type="stepAfter" dataKey="fee" stroke={SERIES} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" dot={{ r: 4, fill: SERIES, stroke: '#101012', strokeWidth: 2 }} activeDot={{ r: 5, fill: SERIES, stroke: '#101012', strokeWidth: 2 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
