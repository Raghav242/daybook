import { useCallback, useEffect, useState } from 'react';
import { formatInTimeZone } from 'date-fns-tz';
import { Plus, RefreshCw } from 'lucide-react';
import type { CalendarEntry } from '../../shared/api/contracts';
import { api } from '../../shared/api/client';
import { longDate, syncedLabel } from '../../shared/domain';
import { useResource } from '../../shared/hooks/useResource';
import { RecordRow } from '../../shared/ui/RecordRow';
import { Filters, PageHead, Pagination, type ViewProps } from '../../shared/ui/RecordsView';

export default function CalendarView({ revision, zone, onAdd, ...actions }: ViewProps) {
  const [offset, setOffset] = useState(0);
  const [period, setPeriod] = useState<'upcoming' | 'past' | 'all'>('upcoming');
  const [retry, setRetry] = useState(0);
  const load = useCallback((signal: AbortSignal) => api.list('calendar', offset, period, signal), [offset, period]);
  const { data, loading, error } = useResource(load, revision + retry, `list:calendar:${period}:${offset}`);
  const sourcesLoad = useCallback((signal: AbortSignal) => api.calendarSources(signal), []);
  const sources = useResource(sourcesLoad, revision + retry, 'calendar-sources');
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState('');
  async function syncAll() {
    if (syncing) return;
    setSyncing(true); setSyncError('');
    try {
      const result = await api.syncCalendars();
      const failed = result.sources.filter(s => s.last_error);
      if (failed.length) setSyncError('Could not sync ' + failed.map(s => '“' + s.name + '” (' + s.last_error + ')').join(', ') + '.');
      setRetry(r => r + 1);
    } catch (err) { setSyncError(err instanceof Error ? err.message : 'Could not sync your calendars.'); }
    finally { setSyncing(false); }
  }
  const synced = sources.data || [];
  const oldest = synced.reduce<typeof synced[number] | undefined>((a, b) => !a || (b.last_synced_at || '') < (a.last_synced_at || '') ? b : a, undefined);
  useEffect(() => {
    if (data && offset > 0 && offset >= data.total)
      setOffset(Math.max(0, Math.floor((data.total - 1) / 25) * 25));
  }, [data, offset]);
  const days = Object.entries((data?.items || []).reduce<Record<string, CalendarEntry[]>>((groups, event) => {
    const day = event.all_day ? event.start_date! : formatInTimeZone(event.start, zone, 'yyyy-MM-dd');
    (groups[day] ||= []).push(event);
    return groups;
  }, {}));
  return <section aria-labelledby="view-title">
    <PageHead title="Calendar" count={'Times in ' + zone} />
    {synced.length > 0
      ? <p className="sync-bar form-hint"><span>Synced from {synced.map(s => s.name).join(', ')} · updated {oldest ? syncedLabel(oldest) : 'never'}</span>
        <button className="text-button" disabled={syncing} onClick={syncAll}><RefreshCw size={14} aria-hidden="true" className={syncing ? 'spin' : undefined} />{syncing ? 'Syncing…' : 'Sync now'}</button>
        <a className="text-button" href="#settings">Manage</a></p>
      : sources.data && <p className="sync-bar form-hint"><span>Using another calendar too?</span><a className="text-button" href="#settings">Sync a calendar</a></p>}
    {syncError && <p className="error" role="alert">{syncError}</p>}
    <Filters label="Filter calendar" value={period} options={[['upcoming', 'Upcoming'], ['past', 'Past'], ['all', 'All']]} onChange={value => { setPeriod(value); setOffset(0); }} />
    {error && <div className="error" role="alert">{error}<button className="text-button" onClick={() => setRetry(r => r + 1)}>Try again</button></div>}
    {loading && !data && <p role="status" className="loading">Loading…</p>}
    {!error && data && (days.length ? <div aria-busy={loading}>{days.map(([day, events]) => <section key={day} className="day-group" aria-label={longDate(day)}>
      <h2 className="day-heading">{longDate(day)}</h2>
      <ul className="rows">{events.map(event => <RecordRow key={event.id} module="calendar" item={event} zone={zone} {...actions} />)}</ul>
    </section>)}</div> : <div className="empty"><p>No {period === 'all' ? '' : period + ' '}events.</p><button className="text-button" onClick={() => onAdd('calendar')}><Plus size={15} />Add event</button></div>)}
    {data && <Pagination offset={offset} total={data.total} loading={loading} onChange={setOffset} />}
  </section>;
}
