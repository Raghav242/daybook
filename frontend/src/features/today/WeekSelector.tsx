import { useRef, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { longDate, weekdayLabel } from '../../shared/domain';
import { weekRange } from './model';

interface Props {
  days: string[]; today: string; selected: string;
  canPrevious: boolean; canNext: boolean;
  onSelect: (day: string) => void; onPrevious: () => void; onNext: () => void; onToday: () => void;
}

/**
 * Seven day buttons, Monday to Sunday. The selected day is pressed (filled); today carries a
 * marker and is announced as today. Arrow keys, Home and End move between the days.
 */
export function WeekSelector({ days, today, selected, canPrevious, canNext, onSelect, onPrevious, onNext, onToday }: Props) {
  const list = useRef<HTMLDivElement>(null);
  const focusable = days.includes(selected) ? selected : days.includes(today) ? today : days[0];
  function keys(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const target = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: 6 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    list.current?.querySelectorAll<HTMLButtonElement>('button')[Math.min(6, Math.max(0, target))]?.focus();
  }
  const away = selected !== today;
  return <div className="week">
    <div className="week-bar">
      <p className="week-range" aria-live="polite">{weekRange(days)}</p>
      <div className="week-controls">
        {away && <button type="button" className="text-button week-today" onClick={onToday}>Today</button>}
        <button type="button" className="icon-button" aria-label="Previous week" disabled={!canPrevious} onClick={onPrevious}><ChevronLeft size={20} aria-hidden="true" /></button>
        <button type="button" className="icon-button" aria-label="Next week" disabled={!canNext} onClick={onNext}><ChevronRight size={20} aria-hidden="true" /></button>
      </div>
    </div>
    <div className="week-days" ref={list} role="group" aria-label={"Choose a day, week of " + weekRange(days)}>
      {days.map((day, index) => {
        const isToday = day === today, pressed = day === selected;
        return <button key={day} type="button" className={'week-day-button' + (isToday ? ' is-today' : '')}
          aria-pressed={pressed} aria-current={isToday ? 'date' : undefined}
          aria-label={longDate(day) + (isToday ? ', today' : '')}
          tabIndex={day === focusable ? 0 : -1}
          onKeyDown={event => keys(event, index)} onClick={() => onSelect(day)}>
          <span className="week-name">{weekdayLabel(day)}</span>
          <span className="week-number">{Number(day.slice(8))}</span>
          {isToday && <span className="today-dot" aria-hidden="true" />}
        </button>;
      })}
    </div>
  </div>;
}
