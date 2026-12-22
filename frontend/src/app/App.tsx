import { Offline } from '../offline/Offline';
import { preferred, status, unlock } from '../offline/sync';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, clearSession } from '../shared/api/client';
import type { Bill, Module, RecordItem, User } from '../shared/api/contracts';
import { AuthScreen } from '../features/auth/AuthScreen';
import { dayInMonth, titleOf, todayIn, toggleInput } from '../shared/domain';
import { clearResourceCache, useResource } from '../shared/hooks/useResource';
import { CategoriesProvider } from '../shared/categories';
import { Dialog } from '../shared/ui/Dialog';
import { RecordEditor } from '../shared/ui/RecordEditor';
import { PageAddContext, type PageAdd } from '../shared/ui/pageAdd';
import TodayView from '../features/today';
import TasksView from '../features/tasks';
import CalendarView from '../features/calendar';
import GroceriesView from '../features/groceries';
import BillsView from '../features/bills';
import SettingsView from '../features/settings';
import MealsView from '../features/meals';
import AiInsightsView from '../features/ai';
import { BudgetsView, MoneyOverview, TransactionsView } from '../features/money';
import { InsightsView } from '../features/money/Insights';
import { PayDialog } from '../features/bills/PayDialog';
import { QuickAdd } from '../features/capture/QuickAdd';
import { entryKinds, type EntryKind } from '../features/capture/kinds';
import { enabledRoute, parseRoute, routeModule, routeTitles, type Route } from './routes';
import { AddButton, Shell } from './Shell';

export default function App() {
  const [device]=useState(()=>{try{return localStorage.getItem(preferred);}catch{return null;}});
  const [local,setLocal]=useState<User|null|undefined>(device?undefined:null);
  const opening=useRef<Promise<User>|null>(null);
  useEffect(()=>{
    if(!device)return;
    opening.current??=unlock(device);
    opening.current.then(setLocal,()=>setLocal(null));
  },[device]);
  if(local===undefined)return null;
  return <Session initial={local}/>;
}

function Session({initial}:{initial:User|null}) {
  const [user, setUser] = useState<User | null>(initial);
  const [loading, setLoading] = useState(!initial);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [revision, setRevision] = useState(0);
  const [checking, setChecking] = useState(0);
  const sessionVersion = useRef(0);
  const [tabId] = useState(() => crypto.randomUUID());
  useEffect(() => {
    if(initial && !checking)return;
    const controller = new AbortController();
    const version = sessionVersion.current;
    api.me(controller.signal).then(session => {
      if (!controller.signal.aborted && version === sessionVersion.current) {setUser(session.user); setError('');}
    }).catch(err => {
      if (!controller.signal.aborted && version === sessionVersion.current) {
        setUser(null); clearSession();
        if (!(err instanceof ApiError && err.status === 401)) setError(err instanceof Error ? err.message : 'Could not check your session.');
      }
    }).finally(() => {if (!controller.signal.aborted && version === sessionVersion.current) setLoading(false);});
    return () => controller.abort();
  }, [checking,initial]);
  useEffect(() => {
    const expired = () => {clearSession(); sessionVersion.current++; clearResourceCache(); setUser(null); setLoading(false); setRevision(r => r + 1); setMessage('Your session has ended. Sign in again to continue.');};
    window.addEventListener('daybook:session-expired', expired);
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('daybook-account');
    const recheck = () => {sessionVersion.current++; clearSession(); clearResourceCache(); setUser(null); setLoading(true); setRevision(r => r + 1); setChecking(r => r + 1);};
    if (channel) channel.onmessage = event => {if (event.data?.sender !== tabId) recheck();};
    // On returning to this window, check the session quietly. The page is rebuilt only when the
    // account changed (another tab signed out or in as someone else), never on a plain return,
    // so switching windows doesn't reload Daybook. Browser password-manager dialogs can restore
    // window focus too; guest drafts and errors are preserved because guests are not checked.
    const focused = (event: FocusEvent) => {
      if (event.target instanceof Node || !user) return;
      if (status().state) { window.dispatchEvent(new Event('offline-retry')); return; }
      const version = sessionVersion.current;
      api.me().then(session => { if (version === sessionVersion.current && session.user.id !== user.id) recheck(); })
        .catch(err => { if (version === sessionVersion.current && err instanceof ApiError && err.status === 401) expired(); });
    };
    window.addEventListener('focus', focused);
    return () => {window.removeEventListener('daybook:session-expired', expired); window.removeEventListener('focus', focused); channel?.close();};
  }, [tabId, user]);
  function changed(next: User | null) {
    sessionVersion.current++; clearResourceCache(); setLoading(false); setUser(next); setRevision(r => r + 1); setMessage('');
    if (typeof BroadcastChannel !== 'undefined') {const channel = new BroadcastChannel('daybook-account'); channel.postMessage({sender: tabId}); channel.close();}
  }
  if (loading) return <main className="auth-shell"><p role="status">Opening your Daybook…</p></main>;
  if (error) return <main className="auth-shell"><div role="alert"><p>{error}</p><button className="button secondary" onClick={() => {setError(''); setLoading(true); setChecking(r => r + 1);}}>Try again</button></div></main>;
  if (!user) return <AuthScreen message={message} onSignedIn={next => changed(next)}/>;
  // Unmounting the complete private tree discards resources, drafts and dialogs.
  return <PrivateApp key={user.id + ':' + revision} user={user} onLoggedOut={() => changed(null)}/>;
}

/** `day` prefills the date of a task or event added from a chosen day on Today. */
type Adding = { kind?: EntryKind; kinds?: EntryKind[]; day?: string };

/** On a section page, Add offers only what belongs there. Today, AI Insights and Settings offer everything. */
const routeKinds: Partial<Record<Route, EntryKind[]>> = {
  tasks: ['tasks'], calendar: ['calendar'], groceries: ['groceries'], bills: ['bills'],
  money: ['expense', 'income'], transactions: ['expense', 'income'],
};

function PrivateApp({user, onLoggedOut}: {user: User; onLoggedOut: () => void}) {
  const [hash, setHash] = useState(() => window.location.hash);
  const [revision, setRevision] = useState(0);
  const [adding, setAdding] = useState<Adding>();
  const [editor, setEditor] = useState<{module: Module; item: RecordItem}>();
  const [deleting, setDeleting] = useState<{module: Module; item: RecordItem}>();
  const [paying, setPaying] = useState<Bill>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [mutationError, setMutationError] = useState('');
  const [month, setMonth] = useState('');
  const [pageAdd, setPageAdd] = useState<PageAdd>();
  async function logout() {
    if (busy) return;
    if(status().state?.queue.length && !confirm('Unsynced changes will stay encrypted on this device. Enable offline access again after signing in to sync them. Sign out?'))return;
    setBusy(true); setMutationError('');
    try {await api.logout(); onLoggedOut();}
    catch (err) {
      if (err instanceof ApiError && err.status === 401) {clearSession(); onLoggedOut();}
      else setMutationError(err instanceof Error ? err.message : 'Could not sign out.');
    }
    finally {setBusy(false);}
  }
  const settingsLoad = useCallback((signal: AbortSignal) => api.settings(signal), []);
  const dashboardLoad = useCallback((signal: AbortSignal) => api.dashboard(signal), []);
  const settingsResource = useResource(settingsLoad, revision);
  const dashboard = useResource(dashboardLoad, revision);
  const settings = settingsResource.data;
  useEffect(() => {
    const navigate = () => { if (window.location.hash === '#main-content') return; setHash(window.location.hash); setMutationError(''); window.scrollTo({top: 0}); };
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 5000); return () => clearTimeout(timer); }, [notice]);
  // Refresh date-sensitive summaries across local midnight and after returning to the app.
  useEffect(() => {
    const refresh = () => setRevision(r => r + 1);
    const visible = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('offline-refresh',refresh);
    const timer = setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', visible);
    return () => { clearInterval(timer); window.removeEventListener('offline-refresh',refresh); document.removeEventListener('visibilitychange', visible); };
  }, []);
  const enabled = settings?.enabled_modules || [];
  const syncOn = enabled.includes('calendar') || enabled.includes('tasks');
  // Keep synced calendars fresh while the app is open: on opening, then every quarter hour.
  // The server skips calendars synced in the last half hour, so this stays cheap.
  useEffect(() => {
    if (!syncOn) return;
    let active = true;
    const sync = () => api.syncCalendars(true).then(result => { if (active && result.changed > 0) setRevision(r => r + 1); }).catch(() => {});
    void sync();
    const timer = setInterval(sync, 15 * 60000);
    return () => { active = false; clearInterval(timer); };
  }, [syncOn]);
  const route: Route = parseRoute(hash, enabled);
  useEffect(() => { document.title = routeTitles[route] + ' · Daybook'; }, [route]);
  function saved(message = 'Saved.') { setRevision(r => r + 1); setAdding(undefined); setEditor(undefined); setPaying(undefined); setNotice(message); setMutationError(''); }
  async function toggle(module: Module, item: RecordItem) {
    if (busy) return;
    // Marking a bill paid asks whether to record the payment as spending.
    if (module === 'bills' && 'paid' in item && !item.paid) { setMutationError(''); setPaying(item); return; }
    setBusy(true); setMutationError('');
    try {
      await api.save(module, toggleInput(item), item.id);
      const done = 'completed' in item ? !item.completed : 'purchased' in item ? !item.purchased : 'paid' in item ? !item.paid : false;
      saved(done ? '“' + titleOf(item) + '” done.' : '“' + titleOf(item) + '” reopened.');
    }
    catch (err) { setMutationError(err instanceof Error ? err.message : 'Could not update status.'); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!deleting || busy) return;
    setBusy(true); setMutationError('');
    try { await api.delete(deleting.module, deleting.item.id); setDeleting(undefined); saved('Deleted “' + titleOf(deleting.item) + '”.'); requestAnimationFrame(() => document.getElementById('main-content')?.focus()); }
    catch (err) { setMutationError(err instanceof Error ? err.message : 'Could not delete.'); }
    finally { setBusy(false); }
  }
  const actions = { onEdit: (module: Module, item: RecordItem) => setEditor({module, item}), onDelete: (module: Module, item: RecordItem) => { setMutationError(''); setDeleting({module, item}); }, onToggle: toggle, busy };
  const today = dashboard.data?.today || (settings ? todayIn(settings.timezone) : '');
  const currentMonth = month || today.slice(0, 7);
  const scope = routeKinds[route];
  const addable = entryKinds(enabled).filter(k => !scope || scope.includes(k.kind));
  const canAdd = settings ? addable.length > 0 : false;
  const add = (kind?: EntryKind, day?: string) => setAdding({kind, kinds: scope, day});
  // Adding while viewing another month on a Money page dates the entry in that month.
  const addDay = route === 'money' || route === 'transactions' ? dayInMonth(currentMonth, today) : today;
  const addButton = pageAdd
    ? <AddButton label={pageAdd.label} disabled={false} onClick={pageAdd.run} />
    : <AddButton label={addable.length === 1 ? 'Add ' + addable[0].label.toLowerCase() : 'Add'} disabled={!canAdd} onClick={() => add()} />;
  const listProps = { revision, zone: settings?.timezone || 'UTC', today, onAdd: (module: Module) => add(module), ...actions };
  const moneyProps = { revision, today, currency: settings?.default_currency || 'USD', month: currentMonth, onMonth: setMonth, onAdd: add, onChanged: (message?: string) => saved(message) };
  const routeOff = settings && !enabledRoute(route, enabled);
  return <CategoriesProvider revision={revision}><PageAddContext.Provider value={setPageAdd}>
    <Shell route={route} user={user} enabled={enabled} busy={busy} onLogout={logout} addButton={addButton}>
      <Offline user={user} settings={route==='settings'}/>
      {notice && <p className="toast" role="status"><span>{notice}</span><button className="icon-button" aria-label="Dismiss" onClick={() => setNotice('')}>×</button></p>}
      {mutationError && !deleting && <p className="error" role="alert">{mutationError}</p>}
      {settingsResource.error && <div className="error" role="alert">{settingsResource.error}<button className="text-button" onClick={() => setRevision(r => r + 1)}>Try again</button></div>}
      {!settings && settingsResource.loading && <p role="status" className="loading">Opening your Daybook…</p>}
      {routeOff && <div className="empty"><h1 className="page-title">{routeTitles[route]} is turned off</h1><p>Your records are kept. Turn the {routeModule[route] === 'budget' ? 'Money' : routeTitles[route]} module on in Settings to see them.</p><a href="#settings" className="button secondary small">Open settings</a></div>}
      {settings && !routeOff && <>
        {route === 'today' && <>{dashboard.error && <div role="alert" className="error">{dashboard.error}<button className="text-button" onClick={() => setRevision(r => r + 1)}>Try again</button></div>}{!dashboard.data && dashboard.loading && <p role="status" className="loading">Gathering your day…</p>}{dashboard.data && <TodayView data={dashboard.data} settings={settings} user={user} revision={revision} onAdd={add} {...actions} />}</>}
        {route === 'tasks' && <TasksView {...listProps} />}
        {route === 'calendar' && <CalendarView {...listProps} />}
        {route === 'groceries' && <GroceriesView {...listProps} />}
        {route === 'bills' && <BillsView {...listProps} />}
        {route === 'meals' && <MealsView revision={revision} today={today} onChanged={saved} />}
        {route === 'money' && <MoneyOverview {...moneyProps} />}
        {route === 'transactions' && <TransactionsView {...moneyProps} />}
        {route === 'insights' && <InsightsView {...moneyProps} />}
        {route === 'budgets' && <BudgetsView {...moneyProps} />}
        {route === 'ai' && <AiInsightsView revision={revision} user={user} settings={settings} today={today} />}
        {route === 'settings' && <SettingsView settings={settings} onSaved={message => saved(message)} />}
      </>}
    </Shell>
    {adding && settings && <QuickAdd settings={settings} today={today} day={adding.day ?? addDay} recordDay={adding.day} initial={adding.kind} kinds={adding.kinds} onClose={() => setAdding(undefined)} onSaved={saved} />}
    {editor && settings && <RecordEditor initialModule={editor.module} item={editor.item} settings={settings} onClose={() => setEditor(undefined)} onSaved={saved} />}
    {paying && settings && <PayDialog bill={paying} today={today} budgetEnabled={enabled.includes('budget')} onClose={() => setPaying(undefined)} onPaid={saved} />}
    {deleting && <Dialog title="Delete this?" pending={busy} onClose={() => { setDeleting(undefined); setMutationError(''); }}><p className="dialog-lead">“{titleOf(deleting.item)}” will be permanently deleted.</p>{mutationError && <p className="error" role="alert">{mutationError}</p>}<div className="dialog-actions"><button className="button secondary" disabled={busy} onClick={() => { setDeleting(undefined); setMutationError(''); }}>Keep it</button><button className="button danger" disabled={busy} onClick={remove}>{busy ? 'Deleting…' : 'Delete'}</button></div></Dialog>}
  </PageAddContext.Provider></CategoriesProvider>;
}
