import type { YearCurrency } from '../../shared/api/contracts';

/** A clean axis: 0 up to a round maximum in four even steps (1, 2, 2.5 or 5 × 10ⁿ). */
export function niceScale(max: number, steps = 4): number[] {
  if (!(max > 0)) return [0];
  const raw = max / steps;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * power).find(s => s >= raw)!;
  return Array.from({ length: steps + 1 }, (_, i) => +(i * step).toFixed(6));
}

/** A clean axis that always includes 0 and reaches below it when values go negative. */
export function niceRange(min: number, max: number, steps = 4): number[] {
  const low = Math.min(0, min), high = Math.max(0, max);
  if (low === 0) return niceScale(high, steps);
  const raw = (high - low) / steps;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * power).find(s => s >= raw)!;
  const ticks: number[] = [];
  for (let t = Math.floor(low / step) * step; t < high + step - 1e-9; t += step) ticks.push(+t.toFixed(6));
  return ticks;
}

/** Axis tick: in full under 10,000, compact (12K, 1.5M) on an axis that reaches it. */
export function tickLabel(value: number, top: number, currency: string) {
  const compact = Math.abs(top) >= 10000;
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: compact ? 1 : 0, notation: compact ? 'compact' : 'standard' }).format(value);
  } catch { return String(value); }
}

/** Whole-currency amounts for dense tables ("$11,997", "-$1,024"). */
export function wholeMoney(value: number, currency: string) {
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(value); }
  catch { return currency + ' ' + Math.round(value); }
}

/** Running total of net (income − expenses) from January: savings so far this year, not a bank balance. */
export function cumulative(data: YearCurrency): number[] {
  let sum = 0;
  return data.months.map(m => (sum += Number(m.net)));
}

/** Average monthly spending per expense category over the months that have started. Every category
 *  appears (unspent ones at zero), alphabetically, with any category named "Other" last. */
export function categoryAverages(data: YearCurrency, categories: { id: string; name: string }[], elapsed: number) {
  if (!elapsed) return [];
  const spent = new Map(data.categories.map(c => [c.category_id, c]));
  const rows = categories.map(c => ({ id: c.id, name: c.name, average: Number(spent.get(c.id)?.spent || 0) / elapsed }));
  for (const c of data.categories) if (!categories.some(k => k.id === c.category_id)) rows.push({ id: c.category_id, name: c.category, average: Number(c.spent) / elapsed });
  const last = (name: string) => name.trim().toLowerCase() === 'other';
  return rows.sort((a, b) => Number(last(a.name)) - Number(last(b.name)) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export const shortMonth = (month: string) => new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: 'UTC' }).format(new Date(month + '-01T12:00:00Z'));
export const longMonth = (month: string) => new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(month + '-01T12:00:00Z'));

/** Months of `year` that have started by `today`: all twelve for a past year, none for a future one. */
export function monthsElapsed(year: number, today: string) {
  const [y, m] = today.split('-').map(Number);
  return year < y ? 12 : year > y ? 0 : m;
}

export interface YearStats { average: number | null; biggest: { month: string; spent: number } | null; top: { category: string; spent: number } | null }

/** Headline figures for one currency's year. Average spending covers only months that have started. */
export function yearStats(data: YearCurrency, year: number, today: string): YearStats {
  const elapsed = monthsElapsed(year, today);
  const biggest = data.months.reduce<YearStats['biggest']>((best, m) => Number(m.spent) > (best?.spent ?? 0) ? { month: m.month, spent: Number(m.spent) } : best, null);
  const top = data.categories[0];
  return {
    average: elapsed ? Number(data.spent) / elapsed : null,
    biggest,
    top: top && Number(top.spent) > 0 ? { category: top.category, spent: Number(top.spent) } : null,
  };
}
