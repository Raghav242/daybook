import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { api } from '../../shared/api/client';
import type { CalendarEntry, CalendarSource, Task } from '../../shared/api/contracts';
import { RecordRow } from '../../shared/ui/RecordRow';
import { RecordEditor } from '../../shared/ui/RecordEditor';
import { categoriesLoaded, renderWithCategories, settings } from '../../test-utils';
import { CalendarSources } from './Sources';

const work: CalendarSource = { id: 's1', name: 'Work', host: 'calendar.google.com', last_synced_at: new Date().toISOString(), last_error: '', events: 12, tasks: 1 };
const event: CalendarEntry = { id: 'e1', title: 'Team meeting', description: '', start: '2026-12-10T15:00:00Z', end: '2026-12-10T16:00:00Z', all_day: false, start_date: null, end_date: null, source_id: 's1', source: 'Work' };
const task: Task = { id: 't1', title: 'Submit report', notes: 'From the board', due_date: '2026-12-11', due_at: null, priority: 'normal', category_id: null, completed: false, source_id: 's1', source: 'Work' };
const actions = { onEdit: vi.fn(), onDelete: vi.fn(), onToggle: vi.fn(), busy: false };

test('adding a calendar sends its name and address, then lists it', async () => {
  const list = vi.spyOn(api, 'calendarSources').mockResolvedValueOnce([]).mockResolvedValue([work]);
  const add = vi.spyOn(api, 'addCalendarSource').mockResolvedValue(work);
  const changed = vi.fn();
  render(<CalendarSources onChanged={changed} />);
  const user = userEvent.setup();
  await waitFor(() => expect(list).toHaveBeenCalled());
  await user.type(screen.getByLabelText('Name'), 'Work');
  await user.type(screen.getByLabelText('iCal address'), 'webcal://calendar.google.com/x/basic.ics');
  await user.click(screen.getByRole('button', { name: 'Add calendar' }));
  expect(add).toHaveBeenCalledWith('Work', 'webcal://calendar.google.com/x/basic.ics');
  expect(changed).toHaveBeenCalledWith('“Work” synced: 12 events and 1 task.');
  expect(await screen.findByText('Work')).toBeInTheDocument();
  expect(screen.getByText(/calendar\.google\.com · 12 events · 1 task · synced/)).toBeInTheDocument();
  expect(screen.getByLabelText('Name')).toHaveValue('');
});

test('a rejected address is explained and the form keeps what was typed', async () => {
  vi.spyOn(api, 'calendarSources').mockResolvedValue([]);
  vi.spyOn(api, 'addCalendarSource').mockRejectedValue(new Error('Calendar addresses must be on the public internet.'));
  render(<CalendarSources onChanged={vi.fn()} />);
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Name'), 'Home');
  await user.type(screen.getByLabelText('iCal address'), 'http://192.168.1.4/cal.ics');
  await user.click(screen.getByRole('button', { name: 'Add calendar' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('public internet');
  expect(screen.getByLabelText('iCal address')).toHaveValue('http://192.168.1.4/cal.ics');
});

test('removing a calendar asks first and says what goes with it', async () => {
  vi.spyOn(api, 'calendarSources').mockResolvedValue([work]);
  const remove = vi.spyOn(api, 'removeCalendarSource').mockResolvedValue(undefined);
  render(<CalendarSources onChanged={vi.fn()} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Remove Work' }));
  const confirm = screen.getByRole('group', { name: 'Remove Work' });
  expect(confirm).toHaveTextContent('12 events and 1 task will be removed');
  await user.click(within(confirm).getByRole('button', { name: 'Remove calendar' }));
  expect(remove).toHaveBeenCalledWith('s1');
});

test('synced rows say where they come from and cannot be deleted here', () => {
  render(<ul><RecordRow module="calendar" item={event} zone="America/New_York" {...actions} /></ul>);
  expect(screen.getByText(/From Work/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Edit Team meeting' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Delete Team meeting' })).not.toBeInTheDocument();
});

test('a synced event opens read-only', () => {
  renderWithCategories(<RecordEditor initialModule="calendar" item={event} settings={settings} onClose={vi.fn()} onSaved={vi.fn()} />);
  expect(screen.getByRole('dialog', { name: 'Synced event' })).toBeInTheDocument();
  expect(screen.getByText(/comes from your synced calendar “Work”/)).toBeInTheDocument();
  expect(screen.getByLabelText('Title')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  expect(screen.getByText('Close', { selector: '.dialog-actions button' })).toBeEnabled();
});

test('a synced task keeps its source details and saves priority and category', async () => {
  const save = vi.spyOn(api, 'save').mockResolvedValue(task as never);
  renderWithCategories(<RecordEditor initialModule="tasks" item={task} settings={settings} onClose={vi.fn()} onSaved={vi.fn()} />);
  const user = userEvent.setup();
  expect(screen.getByLabelText('Title')).toBeDisabled();
  expect(screen.getByLabelText('Due date')).toBeDisabled();
  await categoriesLoaded();
  await user.selectOptions(screen.getByLabelText('Category'), 'Work');
  await user.selectOptions(screen.getByLabelText('Priority'), 'high');
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(save).toHaveBeenCalledWith('tasks', { title: 'Submit report', notes: 'From the board', due_date: '2026-12-11', due_at: null, category_id: 'task:Work', priority: 'high', completed: false }, 't1');
});
