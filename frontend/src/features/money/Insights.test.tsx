import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { api } from '../../shared/api/client';
import type { YearCurrency, YearSummary } from '../../shared/api/contracts';
import { renderWithCategories } from '../../test-utils';
import { InsightsView } from './Insights';
import { categoryAverages, cumulative, monthsElapsed, niceRange, niceScale, tickLabel, yearStats } from './yearStats';

const months = (spent: Record<number, string>, income: Record<number, string> = {}) => Array.from({ length: 12 }, (_, i) => {
  const s = spent[i + 1] || '0.00', n = income[i + 1] || '0.00';
  return { month: `2026-${String(i + 1).padStart(2, '0')}`, spent: s, income: n, net: (Number(n) - Number(s)).toFixed(2) };
});
const usd: YearCurrency = {
  currency: 'USD', spent: '1500.00', income: '3000.00', net: '1500.00',
  months: months({ 1: '400.00', 3: '1100.00' }, { 3: '3000.00' }),
  categories: [{ category_id: 'rent', category: 'Rent', spent: '1200.00' }, { category_id: 'food', category: 'Food', spent: '300.00' }],
};
const eur: YearCurrency = { currency: 'EUR', spent: '20.00', income: '0.00', net: '-20.00', months: months({ 2: '20.00' }), categories: [{ category_id: 'food', category: 'Food', spent: '20.00' }] };
const year: YearSummary = { year: 2026, today: '2026-04-10', currencies: [eur, usd] };
const props = { revision: 0, today: '2026-04-10', currency: 'USD', month: '2026-04', onMonth: vi.fn(), onAdd: vi.fn(), onChanged: vi.fn() };

test('the axis rounds up to clean steps and goes compact past 10,000', () => {
  expect(niceScale(3000)).toEqual([0, 1000, 2000, 3000, 4000]);
  expect(niceScale(1100)).toEqual([0, 500, 1000, 1500, 2000]);
  expect(niceScale(0)).toEqual([0]);
  expect(tickLabel(2000, 4000, 'USD')).toBe('$2,000');
  expect(tickLabel(25000, 50000, 'USD')).toBe('$25K');
});

test('negative values get an axis below zero', () => {
  expect(niceRange(-400, 3000)).toEqual([-1000, 0, 1000, 2000, 3000]);
  expect(niceRange(0, 3000)).toEqual([0, 1000, 2000, 3000, 4000]);
  expect(cumulative(usd).slice(0, 4)).toEqual([-400, -400, 1500, 1500]);
  expect(categoryAverages(usd, [{ id: 'rent', name: 'Rent' }], 0)).toEqual([]);
});

test('averages cover only months that have started', () => {
  expect(monthsElapsed(2026, '2026-04-10')).toBe(4);
  expect(monthsElapsed(2025, '2026-04-10')).toBe(12);
  expect(monthsElapsed(2027, '2026-04-10')).toBe(0);
  expect(yearStats(usd, 2026, '2026-04-10')).toEqual({ average: 375, biggest: { month: '2026-03', spent: 1100 }, top: { category: 'Rent', spent: 1200 } });
  expect(yearStats(usd, 2027, '2026-04-10').average).toBeNull();
});

test('insights show yearly figures, a monthly chart, a table, and open a month', async () => {
  const load = vi.spyOn(api, 'budgetYear').mockResolvedValue(year);
  const onMonth = vi.fn();
  renderWithCategories(<InsightsView {...props} onMonth={onMonth} />);
  const user = userEvent.setup();
  const figures = (await screen.findByText('Spent in 2026')).closest('dl')!;
  expect(load).toHaveBeenCalledWith(2026, expect.anything());
  expect(within(figures).getByText('$1,500.00')).toBeInTheDocument();
  expect(within(figures).getByText('Net +$1,500.00')).toBeInTheDocument();
  expect(within(figures).getByText('$375.00')).toBeInTheDocument();
  expect(within(figures).getByText('March')).toBeInTheDocument();
  expect(within(figures).getByText('Rent')).toBeInTheDocument();
  expect(within(figures).getByText('$1,200.00 · 80%')).toBeInTheDocument();

  // Line chart: one hit target per month that has started; each opens that month.
  const march = screen.getByRole('button', { name: /^March: income \$3,000.00, expenses \$1,100.00, savings so far \+\$1,500.00/ });
  expect(screen.queryByRole('button', { name: /^May:/ })).not.toBeInTheDocument();
  await user.hover(march);
  expect(screen.getByRole('tooltip')).toHaveTextContent('March');
  expect(screen.getByRole('tooltip')).toHaveTextContent('+$1,500.00Savings so far');
  await user.click(march);
  expect(onMonth).toHaveBeenCalledWith('2026-03');
  expect(window.location.hash).toBe('#transactions');

  // Category columns: every expense category, averaged over the four months so far; "Other" last.
  const columns = (await screen.findByRole('heading', { name: 'Average spent a month, by category' })).closest('section')!;
  const bars = within(columns).getAllByRole('listitem').filter(li => li.hasAttribute('tabindex'));
  expect(bars.map(b => b.getAttribute('aria-label'))).toEqual([
    'Dining: $0.00 a month', 'Food: $75.00 a month', 'Groceries: $0.00 a month', 'Housing: $0.00 a month',
    'Rent: $300.00 a month', 'Utilities: $0.00 a month', 'Other: $0.00 a month',
  ]);
  expect([...columns.querySelectorAll('.column-bar em')].map(e => e.textContent)).toEqual(['$300']);  // only the tallest column is labelled

  // Summary table: months not yet started show a dash; average covers started months only.
  const table = screen.getByRole('table');
  const row = (name: string) => [...within(table).getByRole('rowheader', { name }).parentElement!.children].map(c => c.textContent);
  expect(row('Income')).toEqual(['Income', '$0', '$0', '$3,000', '$0', '—', '—', '—', '—', '—', '—', '—', '—', '$3,000', '$750']);
  expect(row('Net savings').slice(1, 5)).toEqual(['-$400', '$0', '$1,900', '$0']);
  expect(row('Savings so far')).toEqual(['Savings so far', '-$400', '-$400', '$1,500', '$1,500', '—', '—', '—', '—', '—', '—', '—', '—', '', '']);

  // Currencies stay apart.
  await user.click(screen.getByRole('button', { name: 'EUR' }));
  expect(within(screen.getByText('Spent in 2026').closest('dl')!).getAllByText('€20.00').length).toBeGreaterThan(0);

  load.mockResolvedValue({ year: 2025, today: '2026-04-10', currencies: [] });
  await user.click(screen.getByRole('button', { name: 'Previous year' }));
  expect(await screen.findByText('Nothing recorded in 2025.')).toBeInTheDocument();
  expect(load).toHaveBeenLastCalledWith(2025, expect.anything());
  await user.click(screen.getByRole('button', { name: 'This year' }));
  expect(load).toHaveBeenLastCalledWith(2026, expect.anything());
});
