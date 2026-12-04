import { formatInTimeZone } from 'date-fns-tz';
import type { Bill, CalendarEntry, CategoryLine, CurrencyTotal, Dashboard, DashboardDay, ExpectedBills, FeatureModule, MealPlanEntry, Module, RecordItem, Task } from '../../shared/api/contracts';
import { addDays, dateLabel, money, timeLabel, weekStart } from '../../shared/domain';

/** Calendar dates (YYYY-MM-DD) and instants are interpreted in the profile timezone throughout. */

export function greeting(now: Date, zone: string) {
  const hour = Number(formatInTimeZone(now, zone, 'H'));
  return hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 17 ? 'Good afternoon' : 'Good evening';
}

/** Monday to Sunday of the week containing `day`. */
export const weekDays = (day: string) => { const start = weekStart(day); return Array.from({ length: 7 }, (_, i) => addDays(start, i)); };
export const weekRange = (days: string[]) => dateLabel(days[0]) + ' – ' + dateLabel(days[6]);

/** Moving a week keeps the weekday, but lands on today when the new week contains it. */
export function shiftWeek(selected: string, today: string, weeks: number) {
  const next = addDays(selected, weeks * 7);
  return weekStart(next) === weekStart(today) ? today : next;
}
/** The server accepts dates within 400 days of today; the selector stays inside a year. */
export const WEEK_LIMIT = 52;
export const weeksFromToday = (day: string, today: string) =>
  Math.round((Date.parse(weekStart(day) + 'T12:00:00Z') - Date.parse(weekStart(today) + 'T12:00:00Z')) / (7 * 864e5));

const localDay = (instant: string, zone: string) => formatInTimeZone(instant, zone, 'yyyy-MM-dd');

/** "9:00 – 10:00 AM", or "11:30 AM – 12:30 PM" when the half of the day changes. */
export function timeRange(start: string, end: string, zone: string) {
  const a = timeLabel(start, zone), b = timeLabel(end, zone);
  return a.slice(-2) === b.slice(-2) ? a.slice(0, -3) + ' – ' + b : a + ' – ' + b;
}

export type AgendaEntry =
  | { kind: 'event'; key: string; event: CalendarEntry; time: string }
  | { kind: 'task'; key: string; task: Task; time?: string }
  | { kind: 'bill'; key: string; bill: Bill };
export interface Agenda { scheduled: AgendaEntry[]; todo: AgendaEntry[]; more: { tasks: boolean; events: boolean } }

/**
 * Split a day into its timeline (all-day and timed events, timed tasks) and its to-do list
 * (date-only tasks, then bills due that day). Disabled modules are left out.
 */
export function agendaFor(day: DashboardDay, enabled: FeatureModule[]): Agenda {
  const on = (m: FeatureModule) => enabled.includes(m);
  const zone = day.timezone;
  const events = on('calendar') ? day.events : [];
  const tasks = on('tasks') ? day.tasks : [];
  const timed: { sort: string; entry: AgendaEntry }[] = [
    ...events.map(event => {
      if (event.all_day) return { sort: '0', entry: { kind: 'event' as const, key: 'e' + event.id, event, time: 'All day' } };
      const starts = localDay(event.start, zone) < day.date, ends = localDay(event.end, zone) > day.date;
      const time = starts && ends ? 'All day' : starts ? 'Until ' + timeLabel(event.end, zone) : ends ? 'From ' + timeLabel(event.start, zone) : timeRange(event.start, event.end, zone);
      return { sort: starts ? '1' : '2' + event.start, entry: { kind: 'event' as const, key: 'e' + event.id, event, time } };
    }),
    ...tasks.filter(t => t.due_at).map(task => ({ sort: '2' + task.due_at, entry: { kind: 'task' as const, key: 't' + task.id, task, time: timeLabel(task.due_at!, zone) } })),
  ];
  timed.sort((a, b) => a.sort.localeCompare(b.sort));
  const dated = tasks.filter(t => !t.due_at).sort((a, b) => Number(a.completed) - Number(b.completed));
  return {
    scheduled: timed.map(t => t.entry),
    todo: [
      ...dated.map(task => ({ kind: 'task' as const, key: 't' + task.id, task })),
      ...(on('bills') ? day.bills : []).map(bill => ({ kind: 'bill' as const, key: 'b' + bill.id, bill })),
    ],
    more: { tasks: on('tasks') && day.more.tasks, events: on('calendar') && day.more.events },
  };
}

export const dinners = (meals: MealPlanEntry[]) => meals.filter(m => m.meal === 'dinner');

const OVERDUE_ROWS = 3;
export interface UpcomingItem { key: string; day: string; sort: string; title: string; meta: string; overdue: boolean; repeats: boolean; module: Module; item: RecordItem }

/**
 * Overdue tasks and bills first, then the next week's events, tasks and bills, in date order.
 * Anything on the selected day is already in the daily panel, so it is left out here.
 */
export function upcomingFor(data: Dashboard, selected: string, enabled: FeatureModule[], limit = 6) {
  const on = (m: FeatureModule) => enabled.includes(m);
  const zone = data.timezone;
  const taskDay = (task: Task) => task.due_date || localDay(task.due_at!, zone);
  const task = (t: Task, overdue: boolean): UpcomingItem => ({
    key: 't' + t.id, day: taskDay(t), sort: taskDay(t) + '1' + (t.due_at || ''), title: t.title, overdue, repeats: Boolean(t.series_id), module: 'tasks', item: t,
    meta: t.due_at ? 'Task · ' + timeLabel(t.due_at, zone) : 'Task',
  });
  const bill = (b: Bill, overdue: boolean): UpcomingItem => ({
    key: 'b' + b.id, day: b.due_date, sort: b.due_date + '2', title: b.name, overdue, repeats: Boolean(b.series_id), module: 'bills', item: b,
    meta: 'Bill · ' + money(b.amount, b.currency),
  });
  const overdue = [
    ...(on('tasks') ? data.overdue_tasks : []).map(t => task(t, true)),
    ...(on('bills') ? data.overdue_bills : []).map(b => bill(b, true)),
  ];
  const soon = [
    ...(on('calendar') ? data.upcoming : []).map((e): UpcomingItem => {
      const day = e.all_day ? e.start_date! : localDay(e.start, zone);
      return { key: 'e' + e.id, day, sort: day + '0' + (e.all_day ? '' : e.start), title: e.title, overdue: false, repeats: false, module: 'calendar', item: e, meta: e.all_day ? 'All day' : timeLabel(e.start, zone) };
    }),
    ...(on('tasks') ? data.upcoming_tasks : []).map(t => task(t, false)),
    ...(on('bills') ? data.upcoming_bills.filter(b => b.due_date > data.today) : []).map(b => bill(b, false)),
  ];
  const byDate = (a: UpcomingItem, b: UpcomingItem) => a.sort.localeCompare(b.sort);
  const notSelected = (item: UpcomingItem) => item.day !== selected;
  // At most three overdue rows, so the preview still shows what is coming.
  const late = overdue.sort(byDate).filter(notSelected).slice(0, OVERDUE_ROWS);
  const items = [...late, ...soon.sort(byDate).filter(notSelected)];
  const shown = items.slice(0, limit);
  const shownOverdue = (module: Module) => shown.filter(i => i.overdue && i.module === module).length;
  return {
    items: shown, hidden: items.slice(limit).filter(i => !i.overdue).length,
    // Overdue records beyond this preview (the server sends at most five of each).
    moreOverdue: {
      tasks: on('tasks') ? Math.max(0, data.counts.tasks_overdue - shownOverdue('tasks')) : 0,
      bills: on('bills') ? Math.max(0, data.counts.bills_overdue - shownOverdue('bills')) : 0,
    },
  };
}

/** Labels relative to today: "Today", "Tomorrow", "Yesterday", otherwise "Fri 4 Dec". */
export function relativeDay(day: string, today: string) {
  if (day === today) return 'Today';
  if (day === addDays(today, 1)) return 'Tomorrow';
  if (day === addDays(today, -1)) return 'Yesterday';
  const d = new Date(day + 'T12:00:00Z');
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d).replace(',', '');
}

/** A budget comparison is shown only for a currency with a positive total budget. */
export type BudgetStatus =
  | { kind: 'none' }
  | { kind: 'zero' }
  | { kind: 'under' | 'near' | 'over'; budgeted: string; used: string; remaining: string; percent: number };
export interface MoneyLine { currency: string; spent: string; income: string; unbudgeted: string; budget: BudgetStatus; overCategories: CategoryLine[] }
export interface MoneySummary { month: string; primary: MoneyLine | null; others: MoneyLine[]; bills: ExpectedBills[] }

const NEAR = 85;
function line(total: CurrencyTotal, over: CategoryLine[]): MoneyLine {
  // Figures come from the budget service; Number() is used only to compare and draw.
  const budgeted = Number(total.budgeted);
  let budget: BudgetStatus = { kind: 'none' };
  if (budgeted > 0) {
    const percent = Math.round((Number(total.budgeted_spent) / budgeted) * 100);
    budget = { kind: Number(total.remaining) < 0 ? 'over' : percent >= NEAR ? 'near' : 'under', budgeted: total.budgeted, used: total.budgeted_spent, remaining: total.remaining, percent };
  } else if (over.length) budget = { kind: 'zero' };
  return { currency: total.currency, spent: total.spent, income: total.income, unbudgeted: total.unbudgeted, budget, overCategories: over };
}

/**
 * The month's spending per currency, default currency first. The budget comparison uses the
 * service's own figures: spending in budgeted categories against their total. Spending outside
 * any budget is reported separately, never added to a made-up overall budget.
 */
export function moneySummary(spending: NonNullable<Dashboard['spending']>, currency: string): MoneySummary {
  const lines = spending.totals
    .filter(t => Number(t.spent) !== 0 || Number(t.budgeted) !== 0)
    .map(t => line(t, spending.over_budget.filter(c => c.currency === t.currency)));
  const index = Math.max(0, lines.findIndex(l => l.currency === currency));
  return { month: spending.month, primary: lines[index] ?? null, others: lines.filter((_, i) => i !== index), bills: spending.expected_bills };
}
