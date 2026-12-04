import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, vi } from 'vitest';
import { api } from '../../shared/api/client';
import type { Dashboard, DashboardDay, FeatureModule, Task } from '../../shared/api/contracts';
import TodayView from '.';

const task = (id: string, title: string, extra: Partial<Task> = {}): Task => ({ id, title, notes: '', due_date: null, due_at: null, priority: 'normal', category_id: null, completed: false, ...extra });
const data: Dashboard = {
  today: '2026-12-03', timezone: 'UTC', bill_horizon: '2027-01-02', has_records: true,
  counts: { tasks_today: 2, tasks_overdue: 1, tasks_unscheduled: 4, groceries_remaining: 6, bills_overdue: 0 },
  overdue_tasks: [task('o1', 'Return library books', { due_date: '2026-12-01' })], due_today: [], unscheduled: [task('u1', 'Sort the photos')],
  upcoming_tasks: [task('r1', 'Submit assignment', { due_date: '2026-12-06', series_id: 's' })], agenda: [], groceries: [],
  upcoming: [{ id: 'e9', title: 'Dentist', description: '', start: '2026-12-04T09:00:00Z', end: '2026-12-04T10:00:00Z', all_day: false, start_date: null, end_date: null }],
  overdue_bills: [], upcoming_bills: [{ id: 'b2', name: 'Electricity bill', amount: '62.40', currency: 'USD', due_date: '2026-12-04', paid: false }], bill_totals: {},
  meals_today: [],
  spending: { month: '2026-12-01', expected_bills: [], over_budget: [], totals: [
    { currency: 'USD', income: '0.00', spent: '459.02', net: '-459.02', budgeted: '800.00', budgeted_spent: '380.00', remaining: '420.00', unbudgeted: '79.02' },
  ] },
};
const day = (date: string, extra: Partial<DashboardDay> = {}): DashboardDay => ({ date, today: '2026-12-03', timezone: 'UTC', tasks: [], events: [], bills: [], meals: [], more: { tasks: false, events: false, bills: false }, ...extra });
const thursday = day('2026-12-03', {
  events: [{ id: 'e1', title: 'Attend Data Structures lecture', description: 'Online (Zoom)', start: '2026-12-03T09:00:00Z', end: '2026-12-03T10:00:00Z', all_day: false, start_date: null, end_date: null }],
  tasks: [task('t1', 'Study for algorithms quiz', { due_at: '2026-12-03T13:00:00Z' }), task('t2', 'Email the TA', { due_date: '2026-12-03' })],
  meals: [
    { id: 'm0', plan_date: '2026-12-03', meal: 'breakfast', recipe_id: 'p', recipe_name: 'Porridge', servings: 1, added_to_groceries: false },
    { id: 'm1', plan_date: '2026-12-03', meal: 'dinner', recipe_id: 'r', recipe_name: 'Vegetable stir-fry', servings: 2, added_to_groceries: false },
  ],
});
const all: FeatureModule[] = ['tasks', 'calendar', 'groceries', 'bills', 'meals', 'budget'];
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

function view(enabled_modules = all, dashboard = data) {
  const actions = { onAdd: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn(), onToggle: vi.fn(), busy: false };
  const result = render(<TodayView data={dashboard} user={{ id: 'u', username: 'Raghav' }} settings={{ timezone: 'UTC', default_currency: 'USD', enabled_modules }} {...actions} />);
  return { actions, ...result };
}

test('greets by name and shows the week with today marked and selected', async () => {
  vi.spyOn(api, 'day').mockResolvedValue(thursday);
  view();
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Good (morning|afternoon|evening), Raghav$/);
  expect(screen.getByText('Thursday, December 3')).toBeInTheDocument();
  const week = screen.getByRole('group', { name: /Choose a day/ });
  const days = within(week).getAllByRole('button');
  expect(days.map(d => d.textContent)).toEqual(['Mon30', 'Tue1', 'Wed2', 'Thu3', 'Fri4', 'Sat5', 'Sun6']);
  const today = within(week).getByRole('button', { name: 'Thursday, December 3, today' });
  expect(today).toHaveAttribute('aria-current', 'date');
  expect(today).toHaveAttribute('aria-pressed', 'true');
  expect(await screen.findByText('Attend Data Structures lecture')).toBeInTheDocument();
  expect(api.day).toHaveBeenCalledWith('2026-12-03', expect.any(AbortSignal));
  expect(screen.queryByRole('button', { name: 'Today' })).not.toBeInTheDocument();
});

test('only tasks get checkboxes; completing reuses the shared toggle and events open the editor', async () => {
  vi.spyOn(api, 'day').mockResolvedValue(thursday);
  const { actions } = view();
  const user = userEvent.setup();
  await screen.findByText('Attend Data Structures lecture');
  const panel = screen.getByRole('heading', { name: 'Your day' }).closest('section')!;
  expect(within(panel).getAllByRole('checkbox').map(c => c.getAttribute('aria-label'))).toEqual([
    'Mark Study for algorithms quiz complete', 'Mark Email the TA complete', 'Mark Sort the photos complete',
  ]);
  expect(within(panel).getByText('9:00 – 10:00 AM')).toBeInTheDocument();
  await user.click(within(panel).getByRole('checkbox', { name: 'Mark Email the TA complete' }));
  expect(actions.onToggle).toHaveBeenCalledWith('tasks', thursday.tasks[1]);
  await user.click(within(panel).getByRole('button', { name: 'Attend Data Structures lecture' }));
  expect(actions.onEdit).toHaveBeenCalledWith('calendar', thursday.events[0]);
  // Undated tasks appear only for today, with a link to the rest.
  expect(within(panel).getByRole('link', { name: /View all 4/ })).toHaveAttribute('href', '#tasks');
});

test('selecting another day loads it, ignores late answers for earlier picks and offers Today', async () => {
  const pending: Record<string, (value: DashboardDay) => void> = {};
  vi.spyOn(api, 'day').mockImplementation(date => date === '2026-12-03' ? Promise.resolve(thursday) : new Promise(resolve => { pending[date] = resolve; }));
  const { actions } = view();
  const user = userEvent.setup();
  await screen.findByText('Attend Data Structures lecture');
  await user.click(screen.getByRole('button', { name: 'Friday, December 4' }));
  expect(screen.getByRole('status')).toHaveTextContent('Loading Friday, December 4');
  expect(screen.queryByText('Attend Data Structures lecture')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Saturday, December 5' }));
  await act(async () => pending['2026-12-05'](day('2026-12-05', { tasks: [task('s1', 'Saturday chore', { due_date: '2026-12-05' })] })));
  await act(async () => pending['2026-12-04'](day('2026-12-04', { tasks: [task('f1', 'Friday chore', { due_date: '2026-12-04' })] })));
  expect(screen.getByRole('heading', { level: 2, name: 'Saturday, December 5' })).toBeInTheDocument();
  expect(screen.getByText('Saturday chore')).toBeInTheDocument();
  expect(screen.queryByText('Friday chore')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Saturday, December 5' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Thursday, December 3, today' })).toHaveAttribute('aria-pressed', 'false');
  // Saturday's meals, not today's; an empty plan offers planning.
  expect(screen.getByRole('heading', { name: 'Saturday’s meals' })).toBeInTheDocument();
  expect(screen.queryByText('Porridge')).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Plan meals' })).toHaveAttribute('href', '#meals');
  expect(screen.queryByRole('button', { name: 'Mark Sort the photos complete' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Today' }));
  expect(await screen.findByRole('heading', { name: 'Your day' })).toBeInTheDocument();
  expect(actions.onAdd).not.toHaveBeenCalled();
});

test('week arrows keep the weekday, keyboard arrows move between days, and empty days offer adding', async () => {
  vi.spyOn(api, 'day').mockImplementation(async date => date === '2026-12-03' ? thursday : day(date));
  const { actions } = view();
  const user = userEvent.setup();
  await screen.findByText('Attend Data Structures lecture');
  await user.click(screen.getByRole('button', { name: 'Next week' }));
  expect(screen.getByText('Dec 7 – Dec 13')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Thursday, December 10' })).toHaveAttribute('aria-pressed', 'true');
  expect(await screen.findByText('Nothing planned for Thursday, December 10.')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Add task' }));
  expect(actions.onAdd).toHaveBeenCalledWith('tasks', '2026-12-10');
  await user.click(screen.getByRole('button', { name: 'Add event' }));
  expect(actions.onAdd).toHaveBeenCalledWith('calendar', '2026-12-10');
  screen.getByRole('button', { name: 'Thursday, December 10' }).focus();
  await user.keyboard('{ArrowRight}');
  expect(screen.getByRole('button', { name: 'Friday, December 11' })).toHaveFocus();
  await user.keyboard('{End}');
  expect(screen.getByRole('button', { name: 'Sunday, December 13' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(screen.getByRole('button', { name: 'Sunday, December 13' })).toHaveAttribute('aria-pressed', 'true');
  await user.click(screen.getByRole('button', { name: 'Previous week' }));
  expect(screen.getByRole('button', { name: 'Thursday, December 3, today' })).toHaveAttribute('aria-pressed', 'true');
});

test('previews use real figures: budget meter, every planned meal and grocery count', async () => {
  vi.spyOn(api, 'day').mockResolvedValue(thursday);
  view();
  const money = screen.getByRole('heading', { name: 'Money' }).closest('section')!;
  expect(within(money).getByText('$459.02')).toBeInTheDocument();
  expect(within(money).getByText('in December 2026 · USD')).toBeInTheDocument();
  const meter = within(money).getByRole('meter', { name: '$380.00 of $800.00 budgeted' });
  expect(meter).toHaveAttribute('aria-valuenow', '48');
  expect(within(money).getByText('$79.02 spent outside budgets')).toBeInTheDocument();
  const meal = screen.getByRole('heading', { name: 'Today’s meals' }).closest('section')!;
  expect(await within(meal).findByRole('link', { name: 'Vegetable stir-fry' })).toHaveAttribute('href', '#meals');
  // Every meal of the day, in meal order, each with its label.
  expect(within(meal).getAllByRole('listitem').map(li => li.textContent)).toEqual(['BreakfastPorridgeServes 1', 'DinnerVegetable stir-fryServes 2']);
  expect(within(meal).getByRole('link', { name: '6 items on your grocery list' })).toHaveAttribute('href', '#groceries');
  // Decorative art is hidden from assistive technology.
  expect(document.querySelectorAll('.illustration img[alt=""]')).toHaveLength(2);
  expect(screen.queryAllByRole('img')).toHaveLength(0);
});

test('money without a budget shows no meter and multiple currencies stay apart', async () => {
  vi.spyOn(api, 'day').mockResolvedValue(thursday);
  view(all, { ...data, spending: { month: '2026-12-01', expected_bills: [{ currency: 'USD', amount: '62.40', count: 1 }], over_budget: [], totals: [
    { currency: 'EUR', income: '0.00', spent: '12.00', net: '-12.00', budgeted: '0.00', budgeted_spent: '0.00', remaining: '0.00', unbudgeted: '12.00' },
    { currency: 'USD', income: '0.00', spent: '50.00', net: '-50.00', budgeted: '0.00', budgeted_spent: '0.00', remaining: '0.00', unbudgeted: '50.00' },
  ] } });
  const money = screen.getByRole('heading', { name: 'Money' }).closest('section')!;
  expect(within(money).queryByRole('meter')).not.toBeInTheDocument();
  expect(within(money).getByText('$50.00')).toBeInTheDocument();
  expect(within(money).getByText(/No budget set for USD/)).toBeInTheDocument();
  expect(within(money).getByRole('link', { name: 'Set a budget' })).toHaveAttribute('href', '#budgets');
  expect(within(money).getByText('€12.00 spent in EUR')).toBeInTheDocument();
  expect(within(money).getByText('1 unpaid bill · $62.40 still due')).toBeInTheDocument();
  await screen.findByText('Attend Data Structures lecture');
});

test('coming up labels overdue items, skips the selected day and opens records', async () => {
  vi.spyOn(api, 'day').mockResolvedValue(thursday);
  const { actions } = view();
  const user = userEvent.setup();
  await screen.findByText('Attend Data Structures lecture');
  const upcoming = screen.getByRole('heading', { name: 'Coming up' }).closest('section')!;
  expect(within(upcoming).getAllByRole('listitem').map(li => li.textContent)).toEqual([
    'Overdue · Tue 1 DecReturn library booksTask', 'TomorrowDentist9:00 AM', 'TomorrowElectricity billBill · $62.40', 'Sun 6 DecSubmit assignmentTask',
  ]);
  await user.click(within(upcoming).getByRole('button', { name: 'Electricity bill' }));
  expect(actions.onEdit).toHaveBeenCalledWith('bills', data.upcoming_bills[0]);
});

test('disabled modules are left out entirely', async () => {
  vi.spyOn(api, 'day').mockResolvedValue(thursday);
  view(['tasks']);
  expect(await screen.findByText('Email the TA')).toBeInTheDocument();
  expect(screen.queryByText('Attend Data Structures lecture')).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Money' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Today’s meals' })).not.toBeInTheDocument();
  expect(screen.queryByText('Electricity bill')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Add event' })).not.toBeInTheDocument();
});

test('a failed day load can be retried', async () => {
  const load = vi.spyOn(api, 'day').mockRejectedValueOnce(new Error('Could not reach Daybook.')).mockResolvedValue(thursday);
  view();
  const user = userEvent.setup();
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach Daybook.');
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Attend Data Structures lecture')).toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(2);
});
