import { useState, type ReactNode } from 'react';
import { ArrowRight, CalendarClock, Plus, ReceiptText, Repeat } from 'lucide-react';
import type { Bill, Module, RecordItem, Task } from '../../shared/api/contracts';
import { money } from '../../shared/domain';
import type { RowActions } from '../../shared/ui/RecordRow';
import type { Agenda, AgendaEntry } from './model';
import { Illustration } from './Illustration';
import desk from '../../assets/illustrations/desk.svg';

/** Rows shown per group before "Show all". */
const FOLD = 6;

interface Props extends RowActions {
  title: string; dayName: string;
  agenda?: Agenda; anytime: Task[]; anytimeTotal: number;
  loading: boolean; error: string; onRetry: () => void;
  canAddTask: boolean; canAddEvent: boolean; onAddTask: () => void; onAddEvent: () => void;
}

/** The selected day: timed items on a timeline, then date-only tasks and bills, then (today) undated tasks. */
export function DailyAgenda({ title, dayName, agenda, anytime, anytimeTotal, loading, error, onRetry, canAddTask, canAddEvent, onAddTask, onAddEvent, ...actions }: Props) {
  const empty = agenda && !agenda.scheduled.length && !agenda.todo.length && !anytime.length;
  return <section className="day-panel" aria-labelledby="day-title" aria-busy={loading}>
    <Illustration src={desk} width={420} height={326} className="day-art" />
    <div className="day-body">
      <h2 id="day-title" className="panel-title">{title}</h2>
      {error && <div className="error" role="alert">{error}<button className="text-button" onClick={onRetry}>Try again</button></div>}
      {loading && !error && <p className="day-loading" role="status">Loading {dayName}…</p>}
      {agenda && <>
        {agenda.scheduled.length > 0 && <Group label="Schedule">{agenda.scheduled.map(entry => <Entry key={entry.key} entry={entry} {...actions} />)}</Group>}
        {agenda.todo.length > 0 && <Group label="To do">{agenda.todo.map(entry => <Entry key={entry.key} entry={entry} {...actions} />)}</Group>}
        {(agenda.more.tasks || agenda.more.events) && <p className="day-more">
          {agenda.more.events && <a className="view-all" href="#calendar">More events in Calendar<ArrowRight size={14} aria-hidden="true" /></a>}
          {agenda.more.tasks && <a className="view-all" href="#tasks">More tasks in Tasks<ArrowRight size={14} aria-hidden="true" /></a>}
        </p>}
      </>}
      {anytime.length > 0 && <Group label="Anytime" link={anytimeTotal > anytime.length ? <a className="view-all" href="#tasks">View all {anytimeTotal}<ArrowRight size={14} aria-hidden="true" /></a> : undefined}>
        {anytime.map(task => <Entry key={task.id} entry={{ kind: 'task', key: task.id, task }} {...actions} />)}
      </Group>}
      {empty && <div className="day-empty">
        <p>Nothing planned for {dayName}.</p>
        {(canAddTask || canAddEvent) && <div className="day-empty-actions">
          {canAddTask && <button className="button primary small" onClick={onAddTask}><Plus size={16} aria-hidden="true" />Add task</button>}
          {canAddEvent && <button className="button secondary small" onClick={onAddEvent}><Plus size={16} aria-hidden="true" />Add event</button>}
        </div>}
      </div>}
    </div>
  </section>;
}

function Group({ label, link, children }: { label: string; link?: ReactNode; children: ReactNode[] }) {
  const [open, setOpen] = useState(false);
  const shown = open ? children : children.slice(0, FOLD);
  return <div className="day-group">
    <div className="day-group-head"><h3 className="day-subhead">{label}</h3>{link}</div>
    <ul className="agenda">{shown}</ul>
    {children.length > FOLD && <button type="button" className="text-button" aria-expanded={open} onClick={() => setOpen(o => !o)}>
      {open ? 'Show fewer' : 'Show all ' + children.length}
    </button>}
  </div>;
}

function Entry({ entry, onEdit, onToggle, busy }: RowActions & { entry: AgendaEntry }) {
  const edit = (module: Module, item: RecordItem) => onEdit(module, item);
  if (entry.kind === 'event') {
    const { event, time } = entry;
    return <li className="agenda-row is-event">
      <span className="agenda-mark"><CalendarClock size={18} strokeWidth={1.8} aria-hidden="true" /><span className="visually-hidden">Event, </span></span>
      <span className="agenda-time">{time}</span>
      <div className="agenda-copy">
        <button className="row-title" onClick={() => edit('calendar', event)}>{event.title}</button>
        {event.source && <span className="row-meta">From {event.source}</span>}
        {event.description && <span className="row-meta clamp">{event.description}</span>}
      </div>
    </li>;
  }
  if (entry.kind === 'bill') return <BillEntry bill={entry.bill} onEdit={edit} onPay={() => onToggle('bills', entry.bill)} busy={busy} />;
  const { task, time } = entry;
  const meta = [task.category, task.priority === 'high' ? 'High priority' : ''].filter(Boolean).join(' · ');
  return <li className={'agenda-row is-task' + (task.completed ? ' done' : '') + (time ? '' : ' untimed')}>
    <span className="agenda-mark"><input type="checkbox" className="check" checked={task.completed} disabled={busy}
      aria-label={'Mark ' + task.title + (task.completed ? ' not complete' : ' complete')} onChange={() => onToggle('tasks', task)} /></span>
    {time && <span className="agenda-time">{time}</span>}
    <div className="agenda-copy">
      <button className="row-title" onClick={() => edit('tasks', task)}>{task.title}</button>
      {(meta || task.series_id) && <span className="row-meta">{task.series_id && <Repeat size={12} className="inline-icon" aria-label="Repeats" />}{meta}</span>}
    </div>
  </li>;
}

function BillEntry({ bill, onEdit, onPay, busy }: { bill: Bill; onEdit: (module: Module, item: RecordItem) => void; onPay: () => void; busy: boolean }) {
  return <li className={'agenda-row is-bill untimed' + (bill.paid ? ' done' : '')}>
    <span className="agenda-mark"><ReceiptText size={18} strokeWidth={1.8} aria-hidden="true" /><span className="visually-hidden">Bill, </span></span>
    <div className="agenda-copy">
      <button className="row-title" onClick={() => onEdit('bills', bill)}>{bill.name}</button>
      <span className="row-meta">{bill.series_id && <Repeat size={12} className="inline-icon" aria-label="Repeats" />}{money(bill.amount, bill.currency)} · {bill.paid ? 'Paid' : 'Due'}</span>
    </div>
    {!bill.paid && <button className="button secondary small agenda-action" disabled={busy} onClick={onPay}>Pay<span className="visually-hidden"> {bill.name}</span></button>}
  </li>;
}
