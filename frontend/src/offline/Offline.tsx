import { useCallback, useEffect, useState, useRef } from 'react';
import { api, runSync } from '../shared/api/client';
import type { User } from '../shared/api/contracts';
import { discard, recover, status, unlock } from './sync';
import { addDays, todayIn, weekStart } from '../shared/domain';

import { hasLegacy } from './storage';
import { Wifi, WifiOff } from 'lucide-react';

export function Connection() {
  const [label, setLabel] = useState(navigator.onLine ? '' : 'Offline');
  const disconnected = useRef(!navigator.onLine);
  useEffect(() => {
    let timer: number | undefined;
    function offline() {
      window.clearTimeout(timer);
      disconnected.current = true;
      setLabel('Offline');
    }
    function update() {
      const view = status();
      if (!navigator.onLine || (view.state && !view.verified && !view.running && view.message))
        return offline();
      if (disconnected.current && (!view.state || view.verified)) {
        disconnected.current = false;
        setLabel('Connected');
        timer = window.setTimeout(() => setLabel(''), 2500);
      }
    }
    window.addEventListener('offline', offline);
    window.addEventListener('online', update);
    window.addEventListener('offline-status', update);
    update();
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', update);
      window.removeEventListener('offline-status', update);
    };
  }, []);
  const Icon = label === 'Offline' ? WifiOff : Wifi;
  return label ? (
    <span role="status" className="network-indicator">
      <Icon size={16} aria-hidden="true" />
      {label}
    </span>
  ) : null;
}

async function prepare() {
  const settings = await api.settings();
  const today = todayIn(settings.timezone);
  const month = today.slice(0, 7);
  const week = weekStart(today);
  const jobs: Promise<unknown>[] = [
    api.dashboard(),
    api.categories(),
    api.budgets(),
    api.budgetSummary(month),
    api.transactions(month, 'all'),
    api.recipes(),
    api.mealPlan(week),
    ...Array.from({ length: 7 }, (_, i) => api.day(addDays(week, i))),
  ];
  for (const key of ['tasks', 'groceries', 'bills', 'calendar'] as const) {
    for (const filter of key === 'calendar' ? ['upcoming', 'all', 'past'] : ['false', 'true', ''])
      jobs.push(api.list(key, 0, filter));
  }
  const results = await Promise.allSettled(jobs);
  return results.some((r) => r.status === 'rejected');
}

export function Offline({ user, settings }: { user: User; settings: boolean }) {
  const [view, setView] = useState(status);
  const [note, setNote] = useState('');
  const enabled = !!view.state;
  useEffect(() => {
    const update = () => setView(status());
    window.addEventListener('offline-status', update);
    return () => window.removeEventListener('offline-status', update);
  }, []);
  useEffect(() => {
    if (enabled) return runSync();
  }, [enabled]);
  const download = useCallback(async () => {
    setNote('Saving this week and recent records…');
    try {
      setNote(
        (await prepare())
          ? 'Some views are unavailable. Refresh offline data once connected.'
          : 'Recent views saved. Open other pages online to keep a copy.',
      );
    } catch {
      setNote('Could not refresh. Check your connection.');
    }
  }, []);
  const [legacy, setLegacy] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (settings && enabled) void hasLegacy(user.id).then(setLegacy, () => setLegacy(false));
  }, [settings, enabled, user.id]);
  const enable = useCallback(async () => {
    setBusy(true);
    try {
      await unlock(user.id, user);
      void navigator.storage?.persist?.().catch(() => false);
      await download();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [download, user]);

  const attempted = useRef(false);
  useEffect(() => {
    if (enabled || attempted.current || !navigator.locks || !window.isSecureContext) return;
    attempted.current = true;
    void enable();
  }, [enable, enabled]);

  if (!settings) return null;
  if (!view.state)
    return (
      <section className="offline-card">
        <h2>Offline access</h2>
        <p>
          Use this on a personal device. Anyone with access to this browser can open saved records until you
          sign out.
        </p>
        {navigator.locks && window.isSecureContext ? (
          <button disabled={busy} className="button primary" onClick={enable}>
            Retry offline setup
          </button>
        ) : (
          <p>Offline access needs a secure browser with Web Locks.</p>
        )}
        {note && <p>{note}</p>}
      </section>
    );
  const { queue, updated } = view.state;
  const problems = queue.filter((c) => c.problem);
  return (
    <section className="offline-card">
      <div className="split">
        <span role="status">
          {queue.length
            ? queue.length + ' pending on this device'
            : view.running
              ? 'Connecting…'
              : view.verified
                ? 'Offline access enabled'
                : 'Using saved copy'}
        </span>
        <button
          className="text-button"
          disabled={view.running}
          onClick={() => window.dispatchEvent(new Event('offline-retry'))}
        >
          Sync now
        </button>
      </div>
      {(!view.verified || queue.length > 0) && (
        <small>Totals reflect the last server response. {view.message}</small>
      )}
      {view.message && view.verified && !queue.length && <small>{view.message}</small>}
      {note && <p>{note}</p>}
      {queue.length > problems.length && (
        <details>
          <summary>Pending changes</summary>
          {queue
            .filter((c) => !c.problem)
            .map((c) => (
              <p key={c.operation}>
                {c.payment ? 'Payment' : !c.before ? 'Add' : !c.value ? 'Delete' : 'Edit'} · {c.resource} ·{' '}
                {String(
                  c.value?.title ||
                    c.value?.name ||
                    c.value?.note ||
                    c.value?.amount ||
                    c.before?.title ||
                    c.before?.name ||
                    c.before?.amount ||
                    'Record',
                )}
              </p>
            ))}
        </details>
      )}
      {problems.map((c) => (
        <details key={c.operation}>
          <summary>
            Review {c.resource} · {c.problem}
          </summary>
          <p>
            Your saved change is below. Copy the details you need before discarding this change. You can then
            edit the latest server version.
          </p>
          <pre>
            {JSON.stringify(
              { previous: c.before, payment: c.payment, requested: c.value ?? 'Delete' },
              null,
              2,
            )}
          </pre>
          <button
            className="text-button"
            onClick={() => {
              if (confirm('Discard this local change and keep the server version?'))
                void discard(c.operation);
            }}
          >
            Discard local change
          </button>
        </details>
      ))}
      {settings && (
        <>
          <p>
            Latest saved page · {updated ? new Date(updated).toLocaleString() : 'Preparing'}. Unvisited pages,
            repeating schedules, account changes and AI may require a connection.
          </p>
          <button className="text-button" onClick={() => void download()}>
            Refresh offline data
          </button>
          {legacy && !view.state.recovered && (
            <details>
              <summary>Recover unsynced changes from the previous version</summary>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  setBusy(true);
                  try {
                    await recover(String(new FormData(form).get('previous')));
                    setNote('Previous queue recovered.');
                  } catch {
                    setNote('Could not recover the previous copy. Check the old passphrase.');
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <label>
                  Previous passphrase
                  <input type="password" name="previous" autoComplete="off" required />
                </label>
                <button className="button secondary" disabled={busy}>
                  Recover changes
                </button>
              </form>
            </details>
          )}
        </>
      )}
    </section>
  );
}
