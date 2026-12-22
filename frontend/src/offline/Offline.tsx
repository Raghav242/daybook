import { useEffect, useState, type FormEvent } from 'react';
import { api, runSync } from '../shared/api/client';
import type { User } from '../shared/api/contracts';
import { discard, lock, status, unlock } from './sync';
import { addDays, todayIn, weekStart } from '../shared/domain';

export function Unlock({
  id,
  onOpen,
  onSkip,
}: {
  id: string;
  onOpen: (user: User) => void;
  onSkip: () => void;
}) {
  return (
    <main className="auth-shell">
      <section className="offline-card">
        <h1 className="page-title">Open Daybook</h1>
        <p>Unlock your saved copy while Daybook connects.</p>
        <Passphrase id={id} onOpen={onOpen} />
        <button className="text-button" onClick={onSkip}>
          Use online sign-in instead
        </button>
      </section>
    </main>
  );
}

function Passphrase({ id, user, onOpen }: { id: string; user?: User; onOpen: (user: User) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const pass = String(data.get('pass'));
    if (user && pass !== data.get('repeat')) {
      setError('The passphrases differ.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (user) void navigator.storage?.persist?.().catch(() => false);
      onOpen(await unlock(id, pass, user));
    } catch (err) {
      setError(
        err instanceof DOMException
          ? 'Could not open the offline copy. Check your passphrase and device storage.'
          : (err as Error).message,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit}>
      <label>
        Offline passphrase
        <input name="pass" type="password" required minLength={10} autoComplete="off" />
      </label>
      {user && (
        <label>
          Repeat passphrase
          <input name="repeat" type="password" required minLength={10} autoComplete="off" />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="button primary" disabled={busy}>
        {busy ? 'Opening…' : user ? 'Enable or unlock' : 'Unlock'}
      </button>
    </form>
  );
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
  async function download() {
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
  }
  if (!view.state)
    return settings ? (
      <section className="offline-card">
        <h2>Offline access</h2>
        <p>
          On a personal device, use a separate passphrase of at least 10 characters. Keep it safe. Losing it
          or clearing site data can permanently lose unsynced changes. If you already have a copy, enter its
          existing passphrase twice.
        </p>
        {navigator.locks && window.isSecureContext ? (
          <Passphrase user={user} id={user.id} onOpen={() => void download()} />
        ) : (
          <p>Offline access needs a secure browser with Web Locks.</p>
        )}
      </section>
    ) : null;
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
                ? 'Changes synced'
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
          <button
            className="text-button"
            onClick={() => {
              lock();
              location.reload();
            }}
          >
            Lock offline copy
          </button>
        </>
      )}
    </section>
  );
}
