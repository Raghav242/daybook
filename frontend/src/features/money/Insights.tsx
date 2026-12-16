import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CalendarRange, Flame, Receipt, Tag, Wallet } from 'lucide-react';
import { api } from '../../shared/api/client';
import type { YearCurrency } from '../../shared/api/contracts';
import { money, signedMoney } from '../../shared/domain';
import { useResource } from '../../shared/hooks/useResource';
import { InfoTip } from '../../shared/ui/InfoTip';
import { Filters, PageHead } from '../../shared/ui/RecordsView';
import { useCategories } from '../../shared/useCategories';
import type { MoneyProps } from '.';
import { categoryAverages, cumulative, longMonth, monthsElapsed, niceRange, niceScale, shortMonth, tickLabel, wholeMoney, yearStats } from './yearStats';

function YearNav({ year, current, onYear }: { year: number; current: number; onYear: (year: number) => void }) {
  return <div className="month-nav">
    <button className="icon-button" aria-label="Previous year" onClick={() => onYear(year - 1)}><ArrowLeft size={18} /></button>
    <h2 aria-live="polite">{year}</h2>
    <button className="icon-button" aria-label="Next year" onClick={() => onYear(year + 1)}><ArrowRight size={18} /></button>
    {year !== current && <button className="text-button" onClick={() => onYear(current)}>This year</button>}
  </div>;
}

function YearFigures({ data, year, today }: { data: YearCurrency; year: number; today: string }) {
  const stats = yearStats(data, year, today);
  const c = data.currency;
  return <dl className="figures insight-figures">
    <div className="figure-expense"><dt><span className="figure-icon" aria-hidden="true"><Receipt size={15} /></span>Spent in {year}</dt><dd>{money(data.spent, c)}</dd></div>
    <div className="figure-income"><dt><span className="figure-icon" aria-hidden="true"><Wallet size={15} /></span>Income in {year}</dt><dd>{money(data.income, c)}</dd><span className={'figure-meta' + (Number(data.net) < 0 ? ' warn-text' : '')}>Net {signedMoney(data.net, c)}</span></div>
    <div className="figure-sky"><dt><span className="figure-icon" aria-hidden="true"><CalendarRange size={15} /></span>Average spent a month</dt><dd>{stats.average === null ? '—' : money(String(stats.average), c)}</dd></div>
    <div className="figure-expense"><dt><span className="figure-icon" aria-hidden="true"><Flame size={15} /></span>Biggest month</dt><dd>{stats.biggest ? longMonth(stats.biggest.month) : '—'}</dd>{stats.biggest && <span className="figure-meta">{money(String(stats.biggest.spent), c)} spent</span>}</div>
    <div className="figure-sky"><dt><span className="figure-icon" aria-hidden="true"><Tag size={15} /></span>Top category</dt><dd className="figure-name">{stats.top?.category ?? '—'}</dd>{stats.top && <span className="figure-meta">{money(String(stats.top.spent), c)} · {Math.round(stats.top.spent / Number(data.spent) * 100)}%</span>}</div>
  </dl>;
}

/** Months to draw: every month that has started, plus any later month that already has records. */
function shownMonths(data: YearCurrency, year: number, today: string) {
  const recorded = data.months.reduce((last, m, i) => Number(m.spent) || Number(m.income) ? i + 1 : last, 0);
  return Math.max(monthsElapsed(year, today), recorded);
}

function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => { if (entry.contentRect.width) setWidth(entry.contentRect.width); });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

const FLOW = [
  { key: 'income', label: 'Income', color: 'var(--series-3)' },
  { key: 'spent', label: 'Expenses', color: 'var(--series-2)' },
  { key: 'saved', label: 'Savings so far', color: 'var(--series-1)' },
] as const;
type FlowKey = typeof FLOW[number]['key'];

/** Income, expenses and the running savings total by month, all on one axis. Each month opens its transactions. */
function FlowChart({ data, year, today, onOpen }: { data: YearCurrency; year: number; today: string; onOpen: (month: string) => void }) {
  const [ref, width] = useWidth(640);
  const [active, setActive] = useState<number>();
  const c = data.currency;
  const n = shownMonths(data, year, today);
  const saved = cumulative(data);
  const value = (key: FlowKey, i: number) => key === 'saved' ? saved[i] : Number(data.months[i][key]);
  const plotted = FLOW.flatMap(s => Array.from({ length: n }, (_, i) => value(s.key, i)));
  const ticks = niceRange(Math.min(0, ...plotted), Math.max(0, ...plotted));
  const lo = ticks[0], hi = ticks[ticks.length - 1] || 1;
  const narrow = width < 480;
  const H = 240, top = 10, bottom = 26, left = narrow ? 44 : 60, right = 14;
  const plotW = Math.max(1, width - left - right), plotH = H - top - bottom;
  const colW = plotW / 11;
  const x = (i: number) => left + i * colW;
  const y = (v: number) => top + (hi - v) / (hi - lo || 1) * plotH;
  const line = (key: FlowKey) => Array.from({ length: n }, (_, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(value(key, i)).toFixed(1)).join('');
  const current = today.slice(0, 7);
  const tipSide = active === undefined ? '' : active < 2 ? ' start' : active > 8 ? ' end' : '';
  return <section aria-labelledby="flow-title" className="insight-chart split">
    <div className="section-head"><h2 id="flow-title" className="section-title">Income, expenses and savings</h2></div>
    <ul className="chart-legend" aria-hidden="true">{FLOW.map(s => <li key={s.key}><span className="line-key" style={{ background: s.color }} />{s.label}</li>)}</ul>
    <div className="flow-chart" ref={ref} style={{ height: H }} onMouseLeave={() => setActive(undefined)}>
      <svg width={width} height={H} aria-hidden="true">
        {ticks.map(t => <g key={t}>
          <line x1={left} x2={width - right} y1={y(t)} y2={y(t)} className={t === 0 ? 'axis-zero' : 'axis-grid'} />
          <text x={left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="axis-label">{tickLabel(t, Math.max(Math.abs(lo), hi), c)}</text>
        </g>)}
        {data.months.map((m, i) => <text key={m.month} x={x(i)} y={H - 6} textAnchor="middle" className={'axis-label' + (m.month === current ? ' current' : '')}>{narrow ? shortMonth(m.month)[0] : shortMonth(m.month)}</text>)}
        {active !== undefined && <line className="crosshair" x1={x(active)} x2={x(active)} y1={top} y2={top + plotH} />}
        {n > 0 && <path d={line('saved') + `L${x(n - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill="var(--series-1)" opacity={0.1} />}
        {FLOW.map(s => <path key={s.key} d={line(s.key)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
        {FLOW.map(s => [active ?? n - 1].filter(i => i >= 0).map(i => <circle key={s.key + i} cx={x(i)} cy={y(value(s.key, i))} r={4} fill={s.color} stroke="var(--bg)" strokeWidth={2} />))}
      </svg>
      <ol className="flow-hits">{data.months.slice(0, n).map((m, i) => <li key={m.month} style={{ left: x(i) - colW / 2, width: colW, top, height: plotH }}>
        <button aria-label={`${longMonth(m.month)}: income ${money(m.income, c)}, expenses ${money(m.spent, c)}, savings so far ${signedMoney(String(saved[i]), c)}. Open transactions`}
          onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(undefined)} onClick={() => onOpen(m.month)} />
      </li>)}</ol>
      {active !== undefined && <div role="tooltip" className={'chart-tip' + tipSide} style={{ left: x(active), top }}>
        <strong>{longMonth(data.months[active].month)}</strong>
        {FLOW.map(s => <span key={s.key}><i style={{ background: s.color }} /><b>{s.key === 'saved' ? signedMoney(String(saved[active]), c) : money(data.months[active][s.key], c)}</b>{s.label}</span>)}
      </div>}
    </div>
  </section>;
}

/** Average monthly spending in every expense category, one column each on a shared axis. */
function CategoryAverages({ data, year, today }: { data: YearCurrency; year: number; today: string }) {
  const { active: categories } = useCategories('expense');
  const [hover, setHover] = useState<string>();
  const c = data.currency;
  const elapsed = Math.max(1, shownMonths(data, year, today));
  const rows = categoryAverages(data, categories, elapsed);
  if (!rows.length) return null;
  const ticks = niceScale(Math.max(...rows.map(r => r.average)));
  const top = ticks[ticks.length - 1] || 1;
  const biggest = rows.reduce((a, b) => b.average > a.average ? b : a);
  const columns = { gridTemplateColumns: `repeat(${rows.length}, minmax(52px, 1fr))` };
  return <section aria-labelledby="category-title" className="insight-chart split">
    <div className="section-head"><h2 id="category-title" className="section-title">Average spent a month, by category</h2></div>
    <div className="column-scroll">
      <div className="column-chart" style={{ minWidth: `calc(var(--axis) + 8px + ${rows.length * 52}px)` }}>
        <div className="trend-axis" aria-hidden="true">{ticks.map(t => <span key={t} style={{ bottom: t / top * 100 + '%' }}>{tickLabel(t, top, c)}</span>)}</div>
        <div className="trend-plot">
          {ticks.map(t => <span key={t} className="trend-grid" style={{ bottom: t / top * 100 + '%' }} aria-hidden="true" />)}
          <ul className="column-bars" style={columns} onMouseLeave={() => setHover(undefined)}>{rows.map((r, i) => {
            const label = `${r.name}: ${money(String(r.average), c)} a month`;
            return <li key={r.id} tabIndex={0} aria-label={label} className={hover && hover !== r.id ? 'dim' : ''}
              onMouseEnter={() => setHover(r.id)} onFocus={() => setHover(r.id)} onBlur={() => setHover(undefined)}>
              <span className="column-bar" style={{ height: r.average / top * 100 + '%' }} aria-hidden="true">
                {r === biggest && r.average > 0 && hover !== r.id && <em>{wholeMoney(r.average, c)}</em>}
              </span>
              {hover === r.id && <div role="tooltip" className={'chart-tip' + (i < 2 ? ' start' : i > rows.length - 3 ? ' end' : '')}><strong>{r.name}</strong><span><b>{money(String(r.average), c)}</b>a month</span></div>}
            </li>;
          })}</ul>
        </div>
        <span />
        <ol className="column-labels" style={columns} aria-hidden="true">{rows.map(r => <li key={r.id}>{r.name}</li>)}</ol>
      </div>
    </div>
  </section>;
}

/** Every month's figures in one table, with the year's total and monthly average. */
function SummaryTable({ data, year, today }: { data: YearCurrency; year: number; today: string }) {
  const c = data.currency;
  const n = shownMonths(data, year, today);
  const saved = cumulative(data);
  const per = Math.max(1, n);
  const rows: { label: string; values: number[]; total?: number; signed?: boolean; divider?: boolean }[] = [
    { label: 'Income', values: data.months.map(m => Number(m.income)), total: Number(data.income) },
    { label: 'Expenses', values: data.months.map(m => Number(m.spent)), total: Number(data.spent) },
    { label: 'Net savings', values: data.months.map(m => Number(m.net)), total: Number(data.net), signed: true, divider: true },
    { label: 'Savings so far', values: saved, signed: true },
  ];
  return <section aria-labelledby="summary-title" className="insight-chart">
    <div className="section-head"><h2 id="summary-title" className="section-title">Summary</h2></div>
    <div className="summary-scroll">
      <table className="summary-table">
        <thead><tr><td />{data.months.map(m => <th key={m.month} scope="col"><abbr title={longMonth(m.month)}>{shortMonth(m.month)}</abbr></th>)}<th scope="col" className="aggregate">Total</th><th scope="col" className="aggregate">Average</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.label} className={r.divider ? 'divider' : ''}>
          <th scope="row">{r.label}</th>
          {r.values.map((v, i) => <td key={i} className={r.signed && v < 0 ? 'negative' : ''}>{i < n ? wholeMoney(v, c) : '—'}</td>)}
          <td className={'aggregate' + (r.signed && (r.total ?? 0) < 0 ? ' negative' : '')}>{r.total === undefined ? '' : wholeMoney(r.total, c)}</td>
          <td className={'aggregate' + (r.signed && (r.total ?? 0) < 0 ? ' negative' : '')}>{r.total === undefined ? '' : wholeMoney(r.total / per, c)}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}

export function InsightsView({ revision, today, currency, onMonth }: MoneyProps) {
  const current = Number(today.slice(0, 4));
  const [year, setYear] = useState(current);
  const load = useCallback((signal: AbortSignal) => api.budgetYear(year, signal), [year]);
  const summary = useResource(load, revision, 'year:' + year);
  const s = summary.data;
  const currencies = useMemo(() => (s?.currencies || []).map(c => c.currency).sort((a, b) => a === currency ? -1 : b === currency ? 1 : a.localeCompare(b)), [s, currency]);
  const [chosen, setChosen] = useState(currency);
  const shown = currencies.includes(chosen) ? chosen : currencies[0];
  const data = s?.currencies.find(c => c.currency === shown);
  function open(month: string) { onMonth(month); window.location.hash = 'transactions'; }
  return <section aria-labelledby="view-title">
    <PageHead title="Insights" count="Your spending and income across the year" info={<InfoTip label="About these figures">Recorded expenses and income only; unpaid bills are not counted. Savings so far adds up each month’s net from January; it is not a bank balance. Currencies are shown separately, never converted. Select a month on the chart to see its transactions.</InfoTip>} />
    <YearNav year={year} current={current} onYear={setYear} />
    {summary.error && <div role="alert" className="error">{summary.error}</div>}
    {summary.loading && !s && <p role="status" className="loading">Adding up the year…</p>}
    {s && !data && <div className="empty"><p>Nothing recorded in {year}.</p></div>}
    {s && data && <div aria-busy={summary.loading}>
      {currencies.length > 1 && <Filters label="Currency" value={shown} options={currencies.map(c => [c, c])} onChange={setChosen} />}
      <YearFigures data={data} year={year} today={today} />
      <FlowChart data={data} year={year} today={today} onOpen={open} />
      <CategoryAverages data={data} year={year} today={today} />
      <SummaryTable data={data} year={year} today={today} />
    </div>}
  </section>;
}
