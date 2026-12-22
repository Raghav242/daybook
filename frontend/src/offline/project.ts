import { formatInTimeZone } from 'date-fns-tz';
import { addDays, todayIn } from '../shared/domain';
import type { Change, Row, Snapshot } from './storage';

type Page = Record<string, unknown>;
const group: Record<string, string> = {
  tasks: 'tasks',
  calendar: 'events',
  bills: 'bills',
  'meal-plan': 'meals',
};
const status: Record<string, string> = { tasks: 'completed', groceries: 'purchased', bills: 'paid' };
const moneyKind: Record<string, string> = { expenses: 'expense', income: 'income' };
export const recordPath =
  /^\/(tasks|calendar|groceries|bills|expenses|income|budgets|recipes|meal-plan)(?:\/([^/?]+))?$/;

export function original(state: Snapshot, resource: string, id: string): Row {
  for (const [path, page] of Object.entries(state.pages).reverse()) {
    const base = path.split('?')[0];
    if (!['/' + resource, '/dashboard/day', '/dashboard', '/transactions', '/budget/summary'].includes(base))
      continue;
    const lists = Array.isArray(page) ? [page] : Object.values(page as Page).filter(Array.isArray);
    for (const list of lists) {
      const row: Row | undefined = list.find((item: Row) => item.id === id);
      if (!row) continue;
      if (base !== '/transactions') return row;
      const copy = { ...row, [resource === 'income' ? 'received_on' : 'spent_on']: row.date };
      delete copy.kind;
      delete copy.date;
      if (resource === 'income') delete copy.bill_id;
      return copy;
    }
  }
  throw Error('Open this record online before editing it offline.');
}

export function localRow(state: Snapshot, c: Change, id = c.before?.id ?? c.operation): Row {
  const row: Row = { ...c.before, ...c.value, id };
  const categories = state.pages['/categories'] as Row[] | undefined;
  if ('category_id' in row)
    row.category = categories?.find((cat) => cat.id === row.category_id)?.name ?? null;
  if (c.resource === 'meal-plan') {
    const page = state.pages['/recipes?offset=0&limit=100'] as { items: Row[] } | undefined;
    row.recipe_name = page?.items.find((r) => r.id === row.recipe_id)?.name ?? row.recipe_name ?? 'Recipe';
  }
  return row;
}

// Overlay pending records on the server snapshot. Computed totals remain server figures.
export function project(state: Snapshot, path: string, source: unknown, changes = state.queue) {
  const page = structuredClone(source) as Page;
  const [base, search] = path.split('?');
  const query = new URLSearchParams(search);
  const zone = ((state.pages['/settings'] as Page)?.timezone as string) || 'UTC';
  if (base === '/dashboard' || base === '/dashboard/day') page.today = todayIn(zone);
  for (const c of changes) {
    if (c.problem) continue;
    const r = c.resource;
    const row = localRow(state, c);
    const date = String(
      row.spent_on ||
        row.received_on ||
        row.plan_date ||
        row.due_date ||
        row.start_date ||
        (row.due_at || row.start
          ? formatInTimeZone(String(row.due_at || row.start), zone, 'yyyy-MM-dd')
          : ''),
    );
    function replace(list: unknown, include: boolean, entry = row, insert = true) {
      if (!Array.isArray(list)) return 0;
      const index = list.findIndex((item) => item.id === row.id);
      if (index !== -1) list.splice(index, 1);
      const show = c.value && include && (insert || index !== -1);
      if (show) list.splice(Math.max(0, index), 0, entry);
      return Number(Boolean(show)) - Number(index !== -1);
    }
    if (base === '/dashboard/day' && group[r]) {
      replace(page[group[r]], date === page.date);
    } else if (base === '/dashboard') {
      const today = String(page.today);
      if (r === 'tasks') {
        replace(page.due_today, !row.completed && date === today);
        replace(page.overdue_tasks, !row.completed && !!date && date < today);
        replace(page.unscheduled, !row.completed && !date);
        replace(page.upcoming_tasks, !row.completed && date > today);
      }
      if (r === 'groceries') {
        replace(page.groceries, !row.purchased);
        const counts = page.counts as Page;
        const previous = Number(!!c.before && !c.before.purchased);
        const current = Number(!!c.value && !row.purchased);
        counts.groceries_remaining = Math.max(0, Number(counts.groceries_remaining) + current - previous);
      }
      if (r === 'bills') {
        replace(page.overdue_bills, !row.paid && date < today);
        replace(page.upcoming_bills, !row.paid && date >= today);
      }
      if (r === 'calendar') {
        replace(page.agenda, date === today);
        replace(page.upcoming, date > today);
      }
      if (r === 'meal-plan') replace(page.meals_today, date === today);
      if (c.value) page.has_records = true;
    } else if (base === '/budget/summary' && r === 'bills') {
      replace(page.unpaid_bills, !row.paid && date <= String(page.month_end));
    } else if (base === '/meal-plan' && r === 'meal-plan') {
      const start = query.get('start')!;
      replace(page, date >= start && date < addDays(start, 7));
    } else if (base === '/budgets' && r === 'budgets') replace(page, true);
    else if (base === '/' + r || (base === '/transactions' && moneyKind[r])) {
      const key = status[r];
      let include = !key || !query.has(key) || String(row[key]) === query.get(key);
      let item = row;
      if (moneyKind[r]) {
        const kind = moneyKind[r];
        const cats = query.getAll('category');
        include =
          date.startsWith(query.get('month') || '') &&
          (!cats.length || cats.includes(String(row.category_id))) &&
          (!query.has('kind') || ['all', kind].includes(query.get('kind')!));
        if (base === '/transactions') item = { ...row, date, kind, bill_id: row.bill_id ?? null };
      }
      if (r === 'calendar' && query.get('period') !== 'all') {
        const past = row.all_day
          ? String(row.end_date || date) <= todayIn(zone)
          : Date.parse(String(row.end)) < Date.now();
        include = past === (query.get('period') === 'past');
      }
      page.total = Number(page.total) + replace(page.items, include, item, !Number(query.get('offset')));
    }
  }
  return page;
}
