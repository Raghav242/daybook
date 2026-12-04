import type { CurrencyTotal, Dashboard, DashboardDay, Task } from '../../shared/api/contracts';
import { agendaFor, greeting, moneySummary, relativeDay, shiftWeek, timeRange, upcomingFor, weekDays, weeksFromToday } from './model';

const task = (id: string, title: string, extra: Partial<Task> = {}): Task => ({ id, title, notes: '', due_date: null, due_at: null, priority: 'normal', category_id: null, completed: false, ...extra });
const all = ['tasks', 'calendar', 'groceries', 'bills', 'meals', 'budget'] as const;
const total = (currency: string, values: Partial<CurrencyTotal>): CurrencyTotal => ({ currency, income: '0.00', spent: '0.00', net: '0.00', budgeted: '0.00', budgeted_spent: '0.00', remaining: '0.00', unbudgeted: '0.00', ...values });

test('greeting follows the profile timezone, not the browser', () => {
  const instant = new Date('2026-12-03T14:30:00Z');
  expect(greeting(instant, 'America/Los_Angeles')).toBe('Good morning'); // 06:30
  expect(greeting(instant, 'Europe/Berlin')).toBe('Good afternoon'); // 15:30
  expect(greeting(instant, 'Asia/Tokyo')).toBe('Good evening'); // 23:30
  expect(greeting(new Date('2026-12-03T09:00:00Z'), 'America/New_York')).toBe('Good evening'); // 04:00
});

test('weeks run Monday to Sunday and moving a week keeps the weekday or lands on today', () => {
  expect(weekDays('2026-12-03')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
  expect(weekDays('2026-12-06')[0]).toBe('2026-11-30');
  expect(weekDays('2026-12-07')[0]).toBe('2026-12-07');
  expect(shiftWeek('2026-12-05', '2026-12-03', 1)).toBe('2026-12-12');
  expect(shiftWeek('2026-12-12', '2026-12-03', -1)).toBe('2026-12-03');
  expect(weeksFromToday('2026-12-13', '2026-12-03')).toBe(1);
  expect(weeksFromToday('2026-11-29', '2026-12-03')).toBe(-1);
  // Across a daylight-saving change the count is still whole weeks.
  expect(weeksFromToday('2026-11-02', '2026-10-26')).toBe(1);
});

test('time ranges share the AM/PM suffix only when both ends do', () => {
  expect(timeRange('2026-12-03T14:00:00Z', '2026-12-03T15:00:00Z', 'America/New_York')).toBe('9:00 – 10:00 AM');
  expect(timeRange('2026-12-03T16:30:00Z', '2026-12-03T17:30:00Z', 'America/New_York')).toBe('11:30 AM – 12:30 PM');
  expect(relativeDay('2026-12-04', '2026-12-03')).toBe('Tomorrow');
  expect(relativeDay('2026-12-02', '2026-12-03')).toBe('Yesterday');
  expect(relativeDay('2026-12-07', '2026-12-03')).toBe('Mon 7 Dec');
});

const day = (extra: Partial<DashboardDay>): DashboardDay => ({ date: '2026-12-03', today: '2026-12-03', timezone: 'America/New_York', tasks: [], events: [], bills: [], meals: [], more: { tasks: false, events: false, bills: false }, ...extra });

test('the agenda separates timed items from date-only tasks; events never become tasks', () => {
  const agenda = agendaFor(day({
    events: [
      { id: 'e1', title: 'Lecture', description: '', start: '2026-12-03T14:00:00Z', end: '2026-12-03T15:00:00Z', all_day: false, start_date: null, end_date: null },
      { id: 'e2', title: 'Overnight', description: '', start: '2026-12-03T03:00:00Z', end: '2026-12-03T13:00:00Z', all_day: false, start_date: null, end_date: null },
      { id: 'e3', title: 'Fair', description: '', start: '2026-12-03T05:00:00Z', end: '2026-12-04T05:00:00Z', all_day: true, start_date: '2026-12-03', end_date: '2026-12-04' },
    ],
    tasks: [task('t1', 'Quiz', { due_at: '2026-12-03T18:00:00Z' }), task('t2', 'Done', { due_date: '2026-12-03', completed: true }), task('t3', 'Email', { due_date: '2026-12-03' })],
    bills: [{ id: 'b1', name: 'Power', amount: '40.00', currency: 'USD', due_date: '2026-12-03', paid: false }],
  }), [...all]);
  expect(agenda.scheduled.map(e => [e.kind, e.kind === 'event' ? e.event.title : e.kind === 'task' ? e.task.title : '', 'time' in e ? e.time : ''])).toEqual([
    ['event', 'Fair', 'All day'], ['event', 'Overnight', 'Until 8:00 AM'], ['event', 'Lecture', '9:00 – 10:00 AM'], ['task', 'Quiz', '1:00 PM'],
  ]);
  // Open tasks before finished ones, then bills.
  expect(agenda.todo.map(e => e.key)).toEqual(['tt3', 'tt2', 'bb1']);
  const tasksOnly = agendaFor(day({ events: [{ id: 'e1', title: 'Lecture', description: '', start: '2026-12-03T14:00:00Z', end: '2026-12-03T15:00:00Z', all_day: false, start_date: null, end_date: null }], more: { tasks: true, events: true, bills: false } }), ['tasks']);
  expect(tasksOnly.scheduled).toEqual([]);
  expect(tasksOnly.more).toEqual({ tasks: true, events: false });
});

const dashboard = (extra: Partial<Dashboard>): Dashboard => ({
  today: '2026-12-03', timezone: 'UTC', bill_horizon: '2027-01-02', has_records: true,
  counts: { tasks_today: 0, tasks_overdue: 0, tasks_unscheduled: 0, groceries_remaining: 0, bills_overdue: 0 },
  overdue_tasks: [], due_today: [], unscheduled: [], upcoming_tasks: [], agenda: [], upcoming: [], groceries: [],
  overdue_bills: [], upcoming_bills: [], bill_totals: {}, meals_today: [], spending: null, ...extra,
});

test('coming up puts overdue first, skips the selected day and links overflow', () => {
  const data = dashboard({
    counts: { tasks_today: 0, tasks_overdue: 5, tasks_unscheduled: 0, groceries_remaining: 0, bills_overdue: 1 },
    overdue_tasks: ['a', 'b', 'c', 'd', 'e'].map((id, i) => task(id, 'Late ' + id, { due_date: '2026-11-2' + i })),
    overdue_bills: [{ id: 'ob', name: 'Rent', amount: '900.00', currency: 'USD', due_date: '2026-12-01', paid: false }],
    upcoming_tasks: [task('u1', 'Essay', { due_date: '2026-12-05' }), task('u2', 'Report', { due_date: '2026-12-04' })],
    upcoming: [{ id: 'e', title: 'Dentist', description: '', start: '2026-12-04T09:00:00Z', end: '2026-12-04T10:00:00Z', all_day: false, start_date: null, end_date: null }],
    upcoming_bills: [{ id: 'bt', name: 'Due today', amount: '1.00', currency: 'USD', due_date: '2026-12-03', paid: false }],
  });
  const result = upcomingFor(data, '2026-12-05', [...all]);
  expect(result.items.map(i => i.title)).toEqual(['Late a', 'Late b', 'Late c', 'Dentist', 'Report']);
  expect(result.items.slice(0, 3).every(i => i.overdue)).toBe(true);
  // Today's bill belongs to the daily panel; Saturday's essay is the selected day.
  expect(result.items.some(i => i.title === 'Due today' || i.title === 'Essay')).toBe(false);
  expect(result.moreOverdue).toEqual({ tasks: 2, bills: 1 });
  expect(upcomingFor(data, '2026-12-05', ['calendar']).items.map(i => i.title)).toEqual(['Dentist']);
});

test('money: a meter only for a positive budget; zero, missing, over and other currencies are explicit', () => {
  type Spending = NonNullable<Dashboard['spending']>;
  const spending = (totals: CurrencyTotal[], over: Spending['over_budget'] = []): Spending => ({ month: '2026-12-01', totals, expected_bills: [], over_budget: over });
  const within = moneySummary(spending([total('USD', { spent: '459.02', budgeted: '800.00', budgeted_spent: '380.00', remaining: '420.00', unbudgeted: '79.02' })]), 'USD');
  expect(within.primary?.budget).toEqual({ kind: 'under', budgeted: '800.00', used: '380.00', remaining: '420.00', percent: 48 });
  expect(within.primary?.unbudgeted).toBe('79.02');
  const near = moneySummary(spending([total('USD', { spent: '90.00', budgeted: '100.00', budgeted_spent: '90.00', remaining: '10.00' })]), 'USD');
  expect(near.primary?.budget.kind).toBe('near');
  const over = moneySummary(spending([total('USD', { spent: '150.00', budgeted: '100.00', budgeted_spent: '150.00', remaining: '-50.00' })]), 'USD');
  expect(over.primary?.budget).toMatchObject({ kind: 'over', percent: 150, remaining: '-50.00' });
  expect(moneySummary(spending([total('USD', { spent: '20.00', unbudgeted: '20.00' })]), 'USD').primary?.budget.kind).toBe('none');
  const zeroLine = { category_id: 'c', category: 'Books', currency: 'GBP', budget_id: 'b', budgeted: '0.00', spent: '9.99', remaining: '-9.99' };
  const zero = moneySummary(spending([total('GBP', { spent: '9.99', budgeted_spent: '9.99', remaining: '-9.99' })], [zeroLine]), 'GBP');
  expect(zero.primary?.budget.kind).toBe('zero');
  // The default currency leads even when it sorts later; nothing is combined across currencies.
  const mixed = moneySummary(spending([total('EUR', { spent: '12.00' }), total('USD', { spent: '50.00' }), total('JPY', { income: '100' })]), 'USD');
  expect(mixed.primary?.currency).toBe('USD');
  expect(mixed.others.map(o => [o.currency, o.spent])).toEqual([['EUR', '12.00']]);
  expect(moneySummary(spending([]), 'USD').primary).toBeNull();
});
