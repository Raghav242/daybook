import { ArrowRight, CalendarDays, Repeat } from 'lucide-react';
import type { Module, RecordItem } from '../../shared/api/contracts';
import { relativeDay, type UpcomingItem } from './model';

interface Props { items: UpcomingItem[]; hidden: number; moreOverdue: { tasks: number; bills: number }; today: string; calendarOn: boolean; onOpen: (module: Module, item: RecordItem) => void }

/** A short, dated preview. Overdue items come first and are labeled; each opens its record. */
export function UpcomingList({ items, hidden, moreOverdue, today, calendarOn, onOpen }: Props) {
  return <section className="preview upcoming-preview" aria-labelledby="upcoming-title">
    <div className="preview-head">
      <h2 id="upcoming-title" className="preview-title"><CalendarDays size={20} strokeWidth={1.8} aria-hidden="true" />Coming up</h2>
      {calendarOn && <a className="view-all" href="#calendar">Calendar<ArrowRight size={14} aria-hidden="true" /></a>}
    </div>
    {items.length === 0 ? <p className="quiet">Nothing coming up in the next seven days.</p>
      : <ol className="upcoming-list">{items.map(item => <li key={item.key} className={item.overdue ? 'overdue' : undefined}>
        <span className="upcoming-dot" aria-hidden="true" />
        <span className="upcoming-day">{item.overdue ? <><strong>Overdue</strong> · {relativeDay(item.day, today)}</> : relativeDay(item.day, today)}</span>
        <div className="upcoming-copy">
          <button className="row-title" onClick={() => onOpen(item.module, item.item)}>{item.title}</button>
          <span className="row-meta">{item.repeats && <Repeat size={12} className="inline-icon" aria-label="Repeats" />}{item.meta}</span>
        </div>
      </li>)}</ol>}
    {(hidden > 0 || moreOverdue.tasks > 0 || moreOverdue.bills > 0) && <p className="upcoming-more">
      {moreOverdue.tasks > 0 && <a className="view-all" href="#tasks">{moreOverdue.tasks} more overdue {moreOverdue.tasks === 1 ? 'task' : 'tasks'}<ArrowRight size={14} aria-hidden="true" /></a>}
      {moreOverdue.bills > 0 && <a className="view-all" href="#bills">{moreOverdue.bills} more unpaid {moreOverdue.bills === 1 ? 'bill' : 'bills'}<ArrowRight size={14} aria-hidden="true" /></a>}
      {hidden > 0 && <span className="muted">{hidden} more this week</span>}
    </p>}
  </section>;
}
