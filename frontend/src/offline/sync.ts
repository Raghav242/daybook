import type { User } from '../shared/api/contracts';
import { openVault, recoverLegacy, type Change, type Row } from './storage';
import { localRow, original, project, recordPath } from './project';

type Remote = <T>(path: string, init?: RequestInit) => Promise<T>;
type Vault = Awaited<ReturnType<typeof openVault>>;
export const preferred = 'daybook.offline.device';
let vault: Vault | undefined;
let release: (() => void) | undefined;
let verified = false;
let running = false;
let message = '';
let generation = 0;
let lockVersion = 0;
let wake = () => {};
export function status() {
  return { state: vault?.state, verified, running, message };
}
export function notify(refresh = false) {
  window.dispatchEvent(new Event('offline-status'));
  if (refresh) window.dispatchEvent(new Event('offline-refresh'));
}
export async function recover(pass: string) {
  const v = vault;
  if (!v) return;
  const changes = await recoverLegacy(v.state.user.id, pass);
  await v.change((state) => {
    check(v);
    if (state.recovered) return;
    state.queue.push(...changes);
    state.recovered = true;
  });
  notify(true);
  wake();
}

export function lock() {
  lockVersion += 1;
  vault = undefined;
  verified = false;
  message = '';
  running = false;
  release?.();
  release = undefined;
}
export async function unlock(id: string, user?: User) {
  if (vault || release) throw Error('Already unlocked.');
  const version = lockVersion;
  await new Promise<void>((resolve, reject) => {
    navigator.locks
      .request('daybook:' + id, { ifAvailable: true }, (held) => {
        if (version !== lockVersion) {
          reject(Error('Account changed.'));
          return;
        }
        if (!held) {
          reject(Error('Close the other Daybook window first.'));
          return;
        }
        return new Promise<void>((done) => {
          release = done;
          resolve();
        });
      })
      .catch(reject);
  });
  const handle = release;
  try {
    const next = await openVault(id, user ? { user, pages: {}, queue: [], updated: 0 } : undefined);
    if (handle !== release) throw Error('Account changed.');
    localStorage.setItem(preferred, id);
    vault = next;
    verified = !!user;
    notify(true);
    return next.state.user;
  } catch (e) {
    if (handle === release) lock();
    throw e;
  }
}

function code(error: unknown) {
  return (error as { status?: number })?.status;
}
function check(v: Vault) {
  if (v !== vault) throw Error('Account changed.');
}

async function enqueue(v: Vault, resource: string, id: string | undefined, init: RequestInit, pay = false) {
  const value = init.method === 'DELETE' ? null : JSON.parse(String(init.body));
  let result: Row | undefined;
  await v.change((state) => {
    check(v);
    const pending = id && state.queue.find((c) => (c.before?.id ?? c.operation) === id);
    if (pending && (pay || pending.payment || pending.sent || pending.problem))
      throw Error('Finish syncing or review this record before changing it again.');
    if (
      resource === 'meal-plan' &&
      state.queue.some((c) => c.resource === 'recipes' && c.operation === value?.recipe_id)
    )
      throw Error('Sync this new recipe before planning a meal with it.');
    const change: Change = pending || {
      operation: crypto.randomUUID(),
      resource,
      before: id ? original(state, resource, id) : null,
      value,
    };
    if (pay) {
      change.payment = value;
      change.value = { ...change.before, paid: true };
      delete change.value.id;
    } else change.value = value;
    if (!pending) state.queue.push(change);
    if (!change.before && !value) state.queue.splice(state.queue.indexOf(change), 1);
    if (value) result = localRow(state, change);
  });
  notify(true);
  wake();
  return result;
}

export async function offlineRequest<T>(remote: Remote, path: string, init?: RequestInit): Promise<T> {
  const v = vault;
  if (!v || path.startsWith('/auth/')) return remote<T>(path, init);
  const headers = { 'X-Daybook-Owner': v.state.user.id };
  if (init?.method && init.method !== 'GET') {
    const payment = /^\/bills\/([^/]+)\/pay$/.exec(path);
    if (payment) return (await enqueue(v, 'bills', payment[1], init, true)) as T;
    const match = recordPath.exec(path);
    if (match) return (await enqueue(v, match[1], match[2], init)) as T;
    if (!verified || !navigator.onLine) throw Error('This action needs a connection. Try again after sync.');
    return remote<T>(path, { ...init, headers });
  }
  const start = generation;
  // Local edits should be visible immediately even if the server fell asleep
  // while this tab was suspended. Refresh once the queue has drained.
  if (v.state.queue.some((c) => !c.problem) && path in v.state.pages)
    return project(v.state, path, v.state.pages[path]) as T;
  if (verified && navigator.onLine) {
    try {
      const signal = AbortSignal.any([AbortSignal.timeout(12000), ...(init?.signal ? [init.signal] : [])]);
      const value = await remote<T>(path, { ...init, signal, headers });
      check(v);
      if (start === generation && !path.startsWith('/ai/')) {
        await v
          .change((state) => {
            if (start !== generation || v !== vault) return;
            delete state.pages[path];
            state.pages[path] = value;
            state.updated = Date.now();
            // Limit historical query variants. Never evict the outbox or boot pages.
            const keys = Object.keys(state.pages);
            if (keys.length > 160) {
              const oldest = keys.find(
                (k) =>
                  !['/settings', '/dashboard', '/categories'].includes(k) &&
                  !k.includes('offset=0&limit=25&completed=') &&
                  !k.includes('offset=0&limit=25&purchased='),
              );
              if (oldest) delete state.pages[oldest];
            }
          })
          .catch(() => {
            message = 'Storage full or unavailable. This page was not saved offline.';
            notify();
          });
      }
      return project(v.state, path, value) as T;
    } catch (e) {
      check(v);
      if (init?.signal?.aborted || (code(e) ?? 500) < 500) throw e;
      verified = false;
      notify();
      wake();
    }
  }
  const cached = v.state.pages[path];
  if (cached === undefined) throw Error('This view is not saved on this device yet. Reconnect to load it.');
  return project(v.state, path, cached) as T;
}

export async function discard(operation: string) {
  const v = vault;
  if (!v) return;
  await v.change((state) => {
    state.queue = state.queue.filter((c) => c.operation !== operation || !c.problem);
  });
  notify(true);
}

export function startSync(me: () => Promise<{ user: User }>, remote: Remote) {
  const v = vault;
  if (!v) return;
  let stopped = false;
  async function run() {
    if (stopped || v !== vault || running || !v) return;
    if (!navigator.onLine) {
      verified = false;
      notify();
      return;
    }
    const wasVerified = verified;
    let changed = false;
    running = true;
    notify();
    try {
      const session = await me();
      check(v);
      if (session.user.id !== v.state.user.id) {
        window.dispatchEvent(new Event('daybook:session-expired'));
        return;
      }
      verified = true;
      message = '';
      while (!stopped && v === vault) {
        const item = v.state.queue.find((c) => !c.problem);
        if (!item) break;
        await v.change((state) => {
          const c = state.queue.find((x) => x.operation === item.operation);
          if (c) c.sent = true;
        });
        const c = v.state.queue.find((x) => x.operation === item.operation);
        if (!c) continue;
        check(v);
        const { operation, resource, before, value, payment } = c;
        let saved: { id: string; record?: Row };
        try {
          saved = await remote('/offline', {
            method: 'POST',
            signal: AbortSignal.timeout(30000),
            body: JSON.stringify({ operation, resource, before, value, payment, owner: v.state.user.id }),
          });
        } catch (e) {
          check(v);
          if (![404, 409, 422].includes(code(e) ?? 0)) throw e;
          await v.change((state) => {
            state.queue.find((x) => x.operation === operation)!.problem = (e as Error).message;
          });
          changed = true;
          continue;
        }
        check(v);
        generation++;
        await v.change((state) => {
          for (const [path, page] of Object.entries(state.pages)) {
            const applied = { ...c, operation: saved.id, value: saved.record ?? c.value };
            state.pages[path] = project(state, path, page, [applied]);
          }
          state.queue = state.queue.filter((x) => x.operation !== operation);
        });
        changed = true;
      }
    } catch (e) {
      if (v === vault) {
        verified = false;
        if (code(e) === 401) window.dispatchEvent(new Event('daybook:session-expired'));
        else message = 'Waiting for the server. Saved changes will retry.';
      }
    } finally {
      if (v === vault) {
        running = false;
        notify(changed || verified !== wasVerified);
      }
    }
  }
  const retry = () => {
    void run();
  };
  const resume = () => {
    if (!document.hidden && (!verified || v.state.queue.length)) retry();
  };
  const offline = () => {
    if (v === vault) {
      verified = false;
      notify();
    }
  };
  wake = retry;
  const timer = setInterval(() => {
    if (!verified || v.state.queue.some((c) => !c.problem)) retry();
  }, 20000);
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('online', retry);
  window.addEventListener('offline', offline);
  window.addEventListener('offline-retry', retry);
  retry();
  return () => {
    stopped = true;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', resume);
    window.removeEventListener('online', retry);
    window.removeEventListener('offline', offline);
    window.removeEventListener('offline-retry', retry);
  };
}
