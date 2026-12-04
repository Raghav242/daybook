import { useState } from 'react';
import type { Dashboard, FeatureModule, Settings, User } from '../../shared/api/contracts';
import { longDate } from '../../shared/domain';
import type { RowActions } from '../../shared/ui/RecordRow';
import type { EntryKind } from '../capture/kinds';
import { DailyAgenda } from './DailyAgenda';
import { MealPreview } from './MealPreview';
import { MoneyPreview } from './MoneyPreview';
import { UpcomingList } from './UpcomingList';
import { WeekSelector } from './WeekSelector';
import { agendaFor, greeting, moneySummary, shiftWeek, upcomingFor, WEEK_LIMIT, weekDays, weeksFromToday } from './model';
import { useDay } from './useDay';

type Props = RowActions & {
  data: Dashboard; settings: Settings; user?: User; revision?: number;
  onAdd: (kind?: EntryKind, day?: string) => void;
};

export default function TodayView({ data, settings, user, revision = 0, onAdd, ...actions }: Props) {
  const on = (module: FeatureModule) => settings.enabled_modules.includes(module);
  const today = data.today;
  // No choice follows today, including across midnight; a choice stays until "Today".
  const [choice, setChoice] = useState<string | null>(null);
  const selected = choice ?? today;
  const [retry, setRetry] = useState(0);
  const { day, loading, error } = useDay(selected, revision + retry);

  const days = weekDays(selected);
  const offset = weeksFromToday(selected, today);
  const isToday = selected === today;
  const dayName = isToday ? 'today' : longDate(selected);
  const mealsTitle = (isToday ? 'Today' : longDate(selected).split(',')[0]) + '’s meals';
  const scheduleOn = on('tasks') || on('calendar') || on('bills');
  const upcoming = upcomingFor(data, selected, settings.enabled_modules);
  const name = user?.username;
  const moneyOn = on('budget') && data.spending !== null;
  const mealOn = on('meals') || on('groceries');

  return <div className="today">
    <div className="today-top">
    <header className="today-head">
      <h1 id="view-title" className="greeting">{greeting(new Date(), data.timezone)}{name && <>, <span className="greeting-name">{name}</span></>}</h1>
      <p className="today-date">{longDate(today)}</p>
    </header>

    <WeekSelector days={days} today={today} selected={selected}
      canPrevious={offset > -WEEK_LIMIT} canNext={offset < WEEK_LIMIT}
      onSelect={day => setChoice(day === today ? null : day)}
      onPrevious={() => setChoice(shiftWeek(selected, today, -1))}
      onNext={() => setChoice(shiftWeek(selected, today, 1))}
      onToday={() => setChoice(null)} />
    </div>

    {scheduleOn && <DailyAgenda
      title={isToday ? 'Your day' : longDate(selected)} dayName={dayName}
      agenda={day && agendaFor(day, settings.enabled_modules)}
      anytime={isToday && on('tasks') ? data.unscheduled : []} anytimeTotal={data.counts.tasks_unscheduled}
      loading={loading} error={error} onRetry={() => setRetry(r => r + 1)}
      canAddTask={on('tasks')} canAddEvent={on('calendar')}
      onAddTask={() => onAdd('tasks', selected)} onAddEvent={() => onAdd('calendar', selected)}
      {...actions} />}

    {(moneyOn || mealOn) && <div className="today-previews">
      {moneyOn && <MoneyPreview summary={moneySummary(data.spending!, settings.default_currency)} onRecord={() => onAdd('expense')} />}
      {mealOn && <MealPreview title={mealsTitle} mealsOn={on('meals')} groceriesOn={on('groceries')}
        meals={day?.meals} loading={loading} groceries={data.counts.groceries_remaining} />}
    </div>}

    {scheduleOn && <UpcomingList {...upcoming} today={today} calendarOn={on('calendar')} onOpen={actions.onEdit} />}
  </div>;
}
