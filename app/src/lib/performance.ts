import type { Asset, MonthClose, Trade } from './db';
import { daysInMonth } from './dates';

/**
 * Rentabilidad de tu dinero, mes a mes: lo que has ganado entre el dinero que tenías puesto
 * (valor al empezar + compras del periodo). El año usa la misma cuenta, así que coincide con la
 * que enseña el banco; no encadena los meses, que mediría los fondos y no tu ganancia.
 */

export type CloseKind = 'real' | 'imported' | 'estimated';
export interface MonthResult {
  month: string; ret: number | null; kind: CloseKind; startCents: number; endCents: number; flowsCents: number; gainCents: number; partial: boolean;
}

export interface PerfInput {
  assets: Asset[];
  trades: Trade[];
  closes: MonthClose[];
  /** Valor actual por activo (con los precios de hoy); se usa para el mes en curso. */
  currentValueCents: (asset: Asset) => number;
  today: string;
}

const TRADED = new Set(['fund', 'stock', 'etf', 'crypto']);
const unitsToCents = (qty: number, priceE5: number) => Math.round((qty * priceE5) / 1000);
export const monthOf = (iso: string) => iso.slice(0, 7);
export const monthEndDate = (month: string) => `${month}-${String(daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5)) - 1)).padStart(2, '0')}`;
export const prevMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
};

const sortTrades = (ts: Trade[]) => [...ts].sort((a, b) => a.date.localeCompare(b.date) || (a.id ?? 0) - (b.id ?? 0));

/** Participaciones que tenías al terminar `date` y precio de tu última operación hasta esa fecha. */
function position(trades: Trade[], date: string): { qty: number; lastPriceE5: number | null } {
  let qty = 0;
  let lastPriceE5: number | null = null;
  for (const t of sortTrades(trades)) {
    if (t.date > date) break;
    qty += t.side === 'buy' ? t.quantity : -t.quantity;
    lastPriceE5 = t.priceE5;
  }
  return { qty: Math.max(0, Math.round(qty * 1e6) / 1e6), lastPriceE5 };
}

function valueAt(input: PerfInput, date: string, snapshotPrices?: Record<string, number>): number {
  let total = 0;
  for (const a of input.assets) {
    if (!TRADED.has(a.type)) continue;
    const { qty, lastPriceE5 } = position(input.trades.filter((t) => t.assetId === a.id), date);
    if (qty <= 0) continue;
    // Con foto de precios se usa el precio del cierre; si ese fondo no venía en la foto, el de tu última compra.
    const price = snapshotPrices?.[a.key] ?? lastPriceE5;
    if (price != null) total += unitsToCents(qty, price);
  }
  return total;
}

/** Lo invertido, neto de ventas, hasta el final de `date`. */
function investedAt(input: PerfInput, date: string): number {
  const traded = new Set(input.assets.filter((a) => TRADED.has(a.type)).map((a) => a.id));
  let net = 0;
  for (const t of input.trades) if (traded.has(t.assetId) && t.date <= date) net += (t.side === 'buy' ? 1 : -1) * unitsToCents(t.quantity, t.priceE5);
  return net;
}

/**
 * Un total importado de otra app solo se acepta si cuadra con tus compras (entre el 90 % y el 125 % de lo invertido):
 * algunos cierres antiguos dejaban fuera fondos sin precio y darían saltos falsos.
 */
const IMPORT_MIN = 0.9;
const IMPORT_MAX = 1.25;
function plausible(input: PerfInput, month: string, cents: number): boolean {
  const inv = investedAt(input, monthEndDate(month));
  return inv > 0 ? cents >= inv * IMPORT_MIN && cents <= inv * IMPORT_MAX : cents === 0;
}

/** Valor de mercado al cierre de un mes: una foto real de precios, o un total importado que cuadra. null si no hay. */
export function marketClose(input: PerfInput, month: string): { cents: number; kind: 'real' | 'imported' } | null {
  const close = input.closes.find((c) => c.month === month);
  if (close?.prices) return { cents: valueAt(input, monthEndDate(month), close.prices), kind: close.source === 'import' ? 'imported' : 'real' };
  if (close?.marketCents != null && plausible(input, month, close.marketCents)) return { cents: close.marketCents, kind: 'imported' };
  return null;
}

/** Valor estimado: tus participaciones al precio de tu última compra hasta esa fecha. */
export const estimatedClose = (input: PerfInput, month: string) => valueAt(input, monthEndDate(month));

/**
 * Con datos de mercado en los dos extremos del mes se usan; si falta uno, el mes se estima entero con el precio
 * de tus compras. Mezclar los dos tipos fabricaría subidas y bajadas que no han ocurrido.
 */
export function monthlyReturn(input: PerfInput, month: string): MonthResult {
  const current = month === monthOf(input.today);
  const s = marketClose(input, prevMonth(month));
  const e = current ? { cents: liveValue(input), kind: 'real' as const } : marketClose(input, month);
  const market = s !== null && e !== null;
  const startCents = market ? s.cents : estimatedClose(input, prevMonth(month));
  const endCents = market ? e.cents : estimatedClose(input, month);
  const kind: CloseKind = !market ? 'estimated' : s.kind === 'imported' || e.kind === 'imported' ? 'imported' : 'real';

  const { net, bought } = flowsIn(input, month);
  const { gainCents, ret } = moneyReturn(startCents, endCents, net, bought);
  return { month, ret, kind, startCents, endCents, flowsCents: net, gainCents, partial: current };
}

/** Valor al cierre de un mes sin foto propia: el último precio conocido de cada fondo, sea de una foto anterior o de una compra. */
function lastKnownValue(input: PerfInput, month: string): number {
  const date = monthEndDate(month);
  const snaps = input.closes.filter((c) => c.prices && c.month <= month).sort((a, b) => b.month.localeCompare(a.month));
  const prices: Record<string, number> = {};
  for (const a of input.assets) {
    const lastTrade = sortTrades(input.trades.filter((t) => t.assetId === a.id && t.date <= date)).at(-1)?.date ?? '';
    const snap = snaps.find((c) => c.prices![a.key] != null);
    if (snap && monthEndDate(snap.month) >= lastTrade) prices[a.key] = snap.prices![a.key];
  }
  return valueAt(input, date, prices);
}

const liveValue = (input: PerfInput) => input.assets.filter((a) => TRADED.has(a.type)).reduce((s, a) => s + input.currentValueCents(a), 0);

/** Compras menos ventas, y solo compras, de un periodo ('2026-03' o '2026'). */
function flowsIn(input: PerfInput, period: string): { net: number; bought: number } {
  const traded = new Set(input.assets.filter((a) => TRADED.has(a.type)).map((a) => a.id));
  let net = 0, bought = 0;
  for (const t of input.trades) {
    if (!traded.has(t.assetId) || !t.date.startsWith(period) || t.date > input.today) continue;
    const cents = unitsToCents(t.quantity, t.priceE5);
    net += t.side === 'buy' ? cents : -cents;
    if (t.side === 'buy') bought += cents;
  }
  return { net, bought };
}

function moneyReturn(startCents: number, endCents: number, net: number, bought: number) {
  const gainCents = endCents - startCents - net;
  const base = startCents + bought;
  return { gainCents, ret: base > 0 ? gainCents / base : null };
}

/** Rentabilidad de tu dinero en un año, de cierre a cierre (o hasta hoy, si es el año en curso). null si no hubo inversión. */
export function yearReturn(input: PerfInput, year: number): { ret: number; gainCents: number } | null {
  const closeOf = (month: string) => marketClose(input, month)?.cents ?? lastKnownValue(input, month);
  const end = String(year) === input.today.slice(0, 4) ? liveValue(input) : closeOf(`${year}-12`);
  const { net, bought } = flowsIn(input, String(year));
  const { gainCents, ret } = moneyReturn(closeOf(`${year - 1}-12`), end, net, bought);
  return ret === null ? null : { ret, gainCents };
}

export function yearResults(input: PerfInput, year: number): MonthResult[] {
  const out: MonthResult[] = [];
  for (let m = 1; m <= 12; m++) {
    const month = `${year}-${String(m).padStart(2, '0')}`;
    out.push(month > monthOf(input.today) ? { month, ret: null, kind: 'estimated', startCents: 0, endCents: 0, flowsCents: 0, gainCents: 0, partial: false } : monthlyReturn(input, month));
  }
  return out;
}

export interface HistoryPoint { month: string; investedCents: number; valueCents: number; estimated: boolean }

/** Lo aportado (compras menos ventas) y lo que valía la cartera al cierre de cada mes, desde tu primera compra hasta hoy. */
export function investedHistory(input: PerfInput): HistoryPoint[] {
  const traded = new Set(input.assets.filter((a) => TRADED.has(a.type)).map((a) => a.id));
  const first = sortTrades(input.trades.filter((t) => traded.has(t.assetId) && t.date <= input.today))[0];
  if (!first) return [];
  const now = monthOf(input.today);
  const out: HistoryPoint[] = [{ month: now, investedCents: investedAt(input, input.today), valueCents: liveValue(input), estimated: false }];
  for (let m = prevMonth(now); m >= monthOf(first.date); m = prevMonth(m)) {
    const close = marketClose(input, m);
    out.unshift({ month: m, investedCents: investedAt(input, monthEndDate(m)), valueCents: close?.cents ?? lastKnownValue(input, m), estimated: !close });
  }
  return out;
}

export const firstTradeYear = (trades: Trade[]) => (trades.length ? Number(sortTrades(trades)[0].date.slice(0, 4)) : null);
