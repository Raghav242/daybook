import { useCallback, useState, type FormEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../../shared/api/client';
import type { CalendarSource } from '../../shared/api/contracts';
import { syncedLabel } from '../../shared/domain';
import { useResource } from '../../shared/hooks/useResource';
import { InfoTip } from '../../shared/ui/InfoTip';

/** Subscribe to other calendars by their iCal address, sync them, and remove them. */
export function CalendarSources({ onChanged }: { onChanged: (message?: string) => void }) {
  const [retry, setRetry] = useState(0);
  const load = useCallback((signal: AbortSignal) => api.calendarSources(signal), []);
  const { data, loading, error } = useResource(load, retry, 'calendar-sources');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [pending, setPending] = useState('');
  const [failure, setFailure] = useState('');
  const [removing, setRemoving] = useState<CalendarSource>();
  async function run(key: string, action: () => Promise<string>) {
    if (pending) return;
    setPending(key); setFailure('');
    try { const message = await action(); setRetry(r => r + 1); onChanged(message); }
    catch (err) { setFailure(err instanceof Error ? err.message : 'Something went wrong. Try again.'); }
    finally { setPending(''); }
  }
  function add(e: FormEvent) {
    e.preventDefault();
    void run('add', async () => {
      const source = await api.addCalendarSource(name.trim(), url.trim());
      setName(''); setUrl('');
      return '“' + source.name + '” synced: ' + count(source.events, 'event') + ' and ' + count(source.tasks, 'task') + '.';
    });
  }
  return <section aria-labelledby="sources-title" className="category-manager">
    <div className="title-with-info"><h2 id="sources-title" className="section-title">Synced calendars</h2><InfoTip label="About synced calendars">Bring in events and to-dos from Google Calendar, Outlook, Apple iCloud or any app that offers an iCal (ICS) link. Events appear in Calendar and to-dos in Tasks. They refresh every half hour while Daybook is open, and changes made in the other calendar show up here.</InfoTip></div>
    <details className="form-hint sources-help"><summary>Where do I find the link?</summary><ul>
      <li><strong>Google Calendar:</strong> Settings → choose the calendar → Integrate calendar → <em>Secret address in iCal format</em>.</li>
      <li><strong>Outlook:</strong> Settings → Calendar → Shared calendars → Publish a calendar → copy the <em>ICS</em> link.</li>
      <li><strong>Apple iCloud:</strong> Calendar → share the calendar → tick <em>Public Calendar</em> → copy the link.</li>
    </ul><p>Treat a secret link like a password: anyone with it can read that calendar. Daybook never shows it again after you add it.</p></details>
    {error && <div className="error" role="alert">{error}<button className="text-button" onClick={() => setRetry(r => r + 1)}>Try again</button></div>}
    {loading && !data && <p role="status" className="loading">Loading…</p>}
    {data && data.length > 0 && <ul className="rows">{data.map(source => <li key={source.id} className="row category-row">
      <div className="row-copy">
        <span className="row-title static">{source.name}</span>
        <span className="row-meta">{[source.host, count(source.events, 'event'), count(source.tasks, 'task'), 'synced ' + syncedLabel(source)].join(' · ')}</span>
        {source.last_error && <span className="row-meta warn-text">Last sync failed: {source.last_error}</span>}
      </div>
      <div className="row-actions visible">
        <button className="text-button" disabled={Boolean(pending)} aria-label={'Sync ' + source.name + ' now'} onClick={() => run('sync-' + source.id, async () => {
          const result = await api.syncCalendarSource(source.id);
          const state = result.sources[0];
          if (state?.last_error) throw new Error('Could not sync “' + source.name + '”: ' + state.last_error);
          return '“' + source.name + '” is up to date.';
        })}><RefreshCw size={14} aria-hidden="true" className={pending === 'sync-' + source.id ? 'spin' : undefined} />{pending === 'sync-' + source.id ? 'Syncing…' : 'Sync now'}</button>
        <button className="text-button" disabled={Boolean(pending)} aria-label={'Remove ' + source.name} onClick={() => setRemoving(source)}>Remove</button>
      </div>
      {removing?.id === source.id && <div className="inline-confirm full" role="group" aria-label={'Remove ' + source.name}>
        <p>Its {count(source.events, 'event')} and {count(source.tasks, 'task')} will be removed from Daybook. The other calendar is not changed.</p>
        <div><button type="button" className="button secondary" disabled={Boolean(pending)} onClick={() => setRemoving(undefined)}>Keep it</button>
          <button type="button" className="button danger" disabled={Boolean(pending)} onClick={() => run('remove', async () => { await api.removeCalendarSource(source.id); setRemoving(undefined); return 'Removed “' + source.name + '” and its items.'; })}>{pending === 'remove' ? 'Removing…' : 'Remove calendar'}</button></div>
      </div>}
    </li>)}</ul>}
    <form className="inline-form" onSubmit={add}>
      <label>Name<input value={name} maxLength={80} required disabled={Boolean(pending)} placeholder="e.g. Work" onChange={e => setName(e.target.value)} /></label>
      <label>iCal address<input type="url" value={url} maxLength={2000} required disabled={Boolean(pending)} placeholder="https://… or webcal://…" autoComplete="off" spellCheck={false} onChange={e => setUrl(e.target.value)} /></label>
      <button className="button secondary small" disabled={Boolean(pending) || !name.trim() || !url.trim()}>{pending === 'add' ? 'Syncing…' : 'Add calendar'}</button>
    </form>
    {failure && <p role="alert" className="error">{failure}</p>}
  </section>;
}

function count(n: number, noun: string) { return n + ' ' + noun + (n === 1 ? '' : 's'); }
