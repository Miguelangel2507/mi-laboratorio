import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useFx, useMoney, useSetting } from '../lib/hooks';
import { investedHistory, type HistoryPoint, type PerfInput } from '../lib/performance';

const monthLabel = (month: string, style: 'short' | 'long' = 'short') =>
  new Date(`${month}-15T12:00:00`).toLocaleDateString('es-ES', style === 'short' ? { month: 'short', year: '2-digit' } : { month: 'long', year: 'numeric' });

function Key({ kind }: { kind: 'value' | 'invested' }) {
  return (
    <svg aria-hidden="true" width="18" height="8" className="shrink-0">
      <line x1="1" x2="17" y1="4" y2="4" strokeWidth="2" strokeLinecap="round" stroke={kind === 'value' ? 'var(--c-accent)' : 'var(--c-text-muted)'} strokeDasharray={kind === 'value' ? undefined : '4 4'} />
    </svg>
  );
}

/** Lo que has puesto frente a lo que vale: la distancia entre las dos líneas es lo que has ganado. */
export default function InvestedChart({ input }: { input: PerfInput }) {
  const money = useMoney();
  const { main } = useFx();
  const hide = useSetting<boolean>('hideBalances', false);
  const points = investedHistory(input);
  if (points.length < 2) return null;
  const last = points[points.length - 1];
  const signed = (cents: number) => `${cents >= 0 ? '+' : '−'}${money(Math.abs(cents), main)}`;
  const gainOf = (p: HistoryPoint) => p.valueCents - p.investedCents;
  const tone = (cents: number) => (cents >= 0 ? 'text-income' : 'text-danger');

  return (
    <section className="mb-6" aria-label="Aportado y valor">
      <h2 className="mb-2 text-footnote font-semibold uppercase tracking-wide text-text-muted">Aportado y valor</h2>
      <div className="card relative p-4">
        <dl className="mb-3 grid grid-cols-3 gap-2">
          <div><dt className="flex items-center gap-1.5 text-caption text-text-muted"><Key kind="value" />Valor</dt><dd className="num text-footnote font-semibold">{money(last.valueCents, main)}</dd></div>
          <div><dt className="flex items-center gap-1.5 text-caption text-text-muted"><Key kind="invested" />Aportado</dt><dd className="num text-footnote font-semibold">{money(last.investedCents, main)}</dd></div>
          <div><dt className="text-caption text-text-muted">Ganado</dt><dd className={`num text-footnote font-semibold ${tone(gainOf(last))}`}>{signed(gainOf(last))}</dd></div>
        </dl>
        <div aria-hidden="true" className="h-52">
          <ResponsiveContainer>
            <ComposedChart data={points} margin={{ top: 6, right: 6, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="var(--c-border)" vertical={false} />
              <XAxis dataKey="month" tickFormatter={(m: string) => monthLabel(m)} minTickGap={24} tick={{ fill: 'var(--c-text-muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
              <YAxis hide={hide} width={44} tickFormatter={(v: number) => Math.round(v / 100).toLocaleString('es-ES', { useGrouping: 'always' } as Intl.NumberFormatOptions)} tick={{ fill: 'var(--c-text-muted)', fontSize: 11 }} axisLine={false} tickLine={false} />
              <Tooltip cursor={{ stroke: 'var(--c-text-muted)' }} content={({ active, payload }) => {
                const p = active ? (payload?.[0]?.payload as HistoryPoint | undefined) : undefined;
                if (!p) return null;
                return (
                  <div className="rounded-md border border-border bg-surface-2 px-3 py-2 text-caption">
                    <p className="mb-1 font-semibold">{monthLabel(p.month, 'long')}{p.estimated ? ' · estimado' : ''}</p>
                    <p className="num flex items-center gap-1.5"><Key kind="value" />Valor {money(p.valueCents, main)}</p>
                    <p className="num flex items-center gap-1.5"><Key kind="invested" />Aportado {money(p.investedCents, main)}</p>
                    <p className="num">Ganado <span className={tone(gainOf(p))}>{signed(gainOf(p))}</span></p>
                  </div>
                );
              }} />
              <Area type="linear" dataKey="valueCents" stroke="var(--c-accent)" strokeWidth={2} fill="var(--c-accent)" fillOpacity={0.12} dot={false} activeDot={{ r: 4, stroke: 'var(--c-surface)', strokeWidth: 2 }} isAnimationActive={false} />
              <Line type="linear" dataKey="investedCents" stroke="var(--c-text-muted)" strokeWidth={2} strokeDasharray="4 4" dot={false} activeDot={{ r: 4, stroke: 'var(--c-surface)', strokeWidth: 2 }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <div className="sr-only"><table>
          <caption>Aportado y valor de la cartera al cierre de cada mes</caption>
          <thead><tr><th>Mes</th><th>Aportado</th><th>Valor</th><th>Ganado</th></tr></thead>
          <tbody>{points.map((p) => <tr key={p.month}><th scope="row">{monthLabel(p.month, 'long')}{p.estimated ? ' (estimado)' : ''}</th><td>{money(p.investedCents, main)}</td><td>{money(p.valueCents, main)}</td><td>{signed(gainOf(p))}</td></tr>)}</tbody>
        </table></div>
      </div>
      <p className="mt-2 text-footnote text-text-muted">
        La distancia entre las dos líneas es lo que has ganado o perdido. Toca el gráfico para ver cada mes.
        {points.some((p) => p.estimated) && ' En los meses sin precio de cierre, el valor es estimado.'}
      </p>
    </section>
  );
}
