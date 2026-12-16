import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowUp, CircleAlert, Info, Lightbulb, PiggyBank, RefreshCw, Sparkles, Square, TrendingDown, Trash2 } from 'lucide-react';
import { api } from '../../shared/api/client';
import type { AiStatus, ChatMessage, Insight, InsightKind, InsightState, Settings, User } from '../../shared/api/contracts';
import { dateLabel, money, monthLabel } from '../../shared/domain';
import { Markdown } from './Markdown';
import { sampleQuestions } from './questions';

/**
 * What this page last showed, kept across visits so returning to it is instant. A generation
 * started here keeps running while you look at other pages; coming back picks it up.
 */
const memory: { user?: string; state?: InsightState; status?: AiStatus; pending?: Promise<InsightState> } = {};
function remembered(userId: string) {
  if (memory.user !== userId) { memory.user = userId; memory.state = undefined; memory.status = undefined; memory.pending = undefined; }
  return memory;
}

const chatKey = (userId: string) => 'daybook:ai-chat:' + userId;
function loadChat(userId: string): ChatMessage[] {
  try { const saved = JSON.parse(localStorage.getItem(chatKey(userId)) || '[]'); return Array.isArray(saved) ? saved : []; }
  catch { return []; }
}

const kindIcon: Record<InsightKind, typeof Info> = { good: TrendingDown, warning: CircleAlert, tip: Lightbulb, info: Info };
const kindLabel: Record<InsightKind, string> = { good: 'Good news', warning: 'Needs attention', tip: 'Tip', info: 'Note' };

function generatedLabel(insight: Insight, zone: string, today: string) {
  const at = new Date(insight.generated_at);
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(at);
  const time = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(at);
  return (day === today ? 'Today' : dateLabel(day)) + ', ' + time;
}

function Highlights({ insight }: { insight: Insight }) {
  const h = insight.highlights;
  if (!h) return null;
  const c = h.currency;
  const change = h.change_pct;
  return <dl className="figures insight-figures ai-figures">
    <div className="figure-expense"><dt>Spent in {monthLabel(h.month).split(' ')[0]}</dt><dd>{money(h.spent, c)}</dd>
      <span className={'figure-meta' + (change !== null && change > 10 ? ' warn-text' : '')}>
        {change === null ? 'Nothing by this point last month' : `${change > 0 ? '+' : ''}${change}% vs ${money(h.last_month_same_point, c)} by this point last month`}
      </span></div>
    {h.top_category && <div className="figure-sky"><dt>Biggest category</dt><dd className="figure-name">{h.top_category.category}</dd><span className="figure-meta">{money(h.top_category.spent, c)} this month</span></div>}
    <div className="figure-income"><dt>Usual month</dt><dd>{money(h.average_month, c)}</dd><span className="figure-meta">Average of the last 3 months</span></div>
  </dl>;
}

function DailyInsights({ state, status, generating, error, zone, today, onGenerate }: { state?: InsightState; status?: AiStatus; generating: boolean; error: string; zone: string; today: string; onGenerate: () => void }) {
  const insight = state?.insight;
  const offline = status && !status.available;
  return <section aria-labelledby="daily-title" aria-busy={generating}>
    <div className="section-head ai-head">
      <h2 id="daily-title" className="section-title">Today’s insights</h2>
      <button className="button secondary small" disabled={generating || offline || !state?.has_data} onClick={onGenerate}>
        <RefreshCw size={15} aria-hidden="true" className={generating ? 'spin' : undefined} />{generating ? 'Generating…' : 'Generate insights'}
      </button>
    </div>
    {insight && <p className="row-meta ai-stamp" role="status">
      {generating ? 'Your records changed. Writing new insights…' : state.fresh ? `Generated ${generatedLabel(insight, zone, today)} · up to date with your records` : `Generated ${generatedLabel(insight, zone, today)} · your records have changed since`}
    </p>}
    {error && <p className="error" role="alert">{error}</p>}
    {state && !state.has_data && <div className="empty"><p>Record a few expenses or some income and your daily insights will appear here.</p><a className="text-button" href="#transactions">Open transactions</a></div>}
    {!insight && generating && <div className="ai-pending" role="status"><Sparkles size={18} aria-hidden="true" /><div><strong>Reading your records…</strong><p className="row-meta">{status?.local === false ? 'This usually takes a few seconds.' : 'The model runs on this computer, so this can take a minute or two.'}</p></div></div>}
    {insight && <div className={generating ? 'ai-dim' : undefined}>
      <Highlights insight={insight} />
      {insight.summary && <p className="ai-summary">{insight.summary}</p>}
      {insight.insights.length > 0 && <ul className="ai-insights">{insight.insights.map((item, i) => { const Icon = kindIcon[item.kind]; return <li key={i} className={'ai-insight ' + item.kind}>
        <span className="ai-insight-icon" aria-hidden="true"><Icon size={16} /></span>
        <div><p className="ai-insight-title"><span className="visually-hidden">{kindLabel[item.kind]}: </span>{item.title}</p>{item.detail && <p className="row-meta">{item.detail}</p>}</div>
      </li>; })}</ul>}
      {insight.tip && <div className="ai-tip"><PiggyBank size={18} aria-hidden="true" /><div><p className="ai-insight-title">A way to save</p><p>{insight.tip}</p></div></div>}
    </div>}
  </section>;
}

function Chat({ userId, disabled, local }: { userId: string; disabled: boolean; local: boolean }) {
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadChat(userId));
  const [draft, setDraft] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [messages]);
  const save = (next: ChatMessage[]) => { try { localStorage.setItem(chatKey(userId), JSON.stringify(next.slice(-40))); } catch { /* storage full or blocked */ } };

  async function ask(question: string) {
    const text = question.trim();
    if (!text || streaming || disabled) return;
    const history: ChatMessage[] = [...messages, { role: 'user', content: text }];
    setMessages([...history, { role: 'assistant', content: '' }]);
    setDraft(''); setError(''); setStreaming(true);
    const abort = new AbortController();
    controller.current = abort;
    let answer = '';
    try {
      await api.askAi(history.slice(-12), piece => {
        answer += piece;
        setMessages([...history, { role: 'assistant', content: answer }]);
      }, abort.signal);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) setError(err instanceof Error ? err.message : 'The AI could not answer.');
    } finally {
      const final = answer.trim() ? [...history, { role: 'assistant' as const, content: answer }] : history;
      if (!abort.signal.aborted || answer.trim()) { setMessages(final); save(final); }
      else setMessages(history);
      setStreaming(false); controller.current = null;
    }
  }
  function submit(e: FormEvent) { e.preventDefault(); void ask(draft); }
  function keys(e: KeyboardEvent<HTMLTextAreaElement>) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(draft); } }
  function clear() { controller.current?.abort(); setMessages([]); setError(''); localStorage.removeItem(chatKey(userId)); }

  return <section aria-labelledby="chat-title" className="ai-chat">
    <div className="section-head"><h2 id="chat-title" className="section-title">Ask about your Daybook</h2>{messages.length > 0 && <button className="text-button" onClick={clear} disabled={streaming}><Trash2 size={14} aria-hidden="true" />Clear chat</button>}</div>
    <p className="form-hint">Ask about spending, budgets, bills, tasks, events or meals.</p>
    {messages.length > 0 && <div className="ai-log" ref={log} role="log" aria-live="polite" aria-label="Conversation">
      {messages.map((m, i) => <div key={i} className={'ai-message ' + m.role}>
        <span className="visually-hidden">{m.role === 'user' ? 'You said:' : 'Assistant:'}</span>
        {m.role === 'assistant' ? (m.content ? <Markdown text={m.content} /> : <p className="ai-typing" aria-label="Thinking"><span /><span /><span /></p>) : <p>{m.content}</p>}
      </div>)}
    </div>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="ai-samples" role="group" aria-label="Sample questions">
      {sampleQuestions.map(q => <button key={q} type="button" className="ai-chip" disabled={streaming || disabled} onClick={() => void ask(q)}>{q}</button>)}
    </div>
    <form className="ai-compose" onSubmit={submit}>
      <label className="visually-hidden" htmlFor="ai-question">Your question</label>
      <textarea id="ai-question" rows={1} value={draft} maxLength={2000} disabled={disabled} placeholder={disabled ? 'The AI is unavailable' : 'e.g. How much did I spend on groceries in May?'} onChange={e => setDraft(e.target.value)} onKeyDown={keys} />
      {streaming
        ? <button type="button" className="button secondary ai-send" onClick={() => controller.current?.abort()} aria-label="Stop answering"><Square size={14} aria-hidden="true" /></button>
        : <button className="button primary ai-send" disabled={!draft.trim() || disabled} aria-label="Ask"><ArrowUp size={18} aria-hidden="true" /></button>}
    </form>
    <p className="row-meta ai-disclaimer">{local
      ? 'Answers come only from your records and are worked out on this computer.'
      : 'Answers come only from your records. To answer, your figures are sent to Groq, which hosts the AI model.'} Check important figures in Money.</p>
  </section>;
}

export default function AiInsightsView({ revision, user, settings, today }: { revision: number; user: User; settings: Settings; today: string }) {
  const saved = remembered(user.id);
  const [state, setState] = useState<InsightState | undefined>(saved.state);
  const [status, setStatus] = useState<AiStatus | undefined>(saved.status);
  const [loadError, setLoadError] = useState('');
  const [generating, setGenerating] = useState(Boolean(saved.pending));
  const [genError, setGenError] = useState('');
  const [statusCheck, setStatusCheck] = useState(0);
  // Automatic generation is tried once per change of data; a failure waits for the button.
  const autoTried = useRef(false);
  const keep = useCallback((next: InsightState) => { memory.state = next; setState(next); if (next.fresh) autoTried.current = false; }, []);

  useEffect(() => {
    const controller = new AbortController();
    api.aiStatus(controller.signal).then(next => { memory.status = next; setStatus(next); }).catch(() => {});
    return () => controller.abort();
  }, [statusCheck]);

  // Reading insights is cheap and never runs the model. Repeated as records change.
  useEffect(() => {
    const controller = new AbortController();
    api.aiInsights(controller.signal).then(next => { keep(next); setLoadError(''); })
      .catch(err => { if (!controller.signal.aborted) setLoadError(err instanceof Error ? err.message : 'Could not load insights.'); });
    return () => controller.abort();
  }, [revision, keep]);

  const generate = useCallback(async (force: boolean) => {
    setGenerating(true); setGenError('');
    // A generation already running (perhaps started before you left the page) is reused.
    const run = memory.pending && !force ? memory.pending : api.generateInsights(force);
    memory.pending = run;
    try { keep(await run); }
    catch (err) { setGenError(err instanceof Error ? err.message : 'Could not generate insights.'); }
    finally { if (memory.pending === run) memory.pending = undefined; setGenerating(false); }
  }, [keep]);

  // Coming back while a generation is still running: wait for it instead of starting another.
  useEffect(() => { if (memory.pending) void generate(false); }, [generate]);

  // The first visit of a day, or any visit after records changed, writes new insights once.
  useEffect(() => {
    if (!state || !status?.available || generating || !state.has_data || autoTried.current) return;
    if (state.insight && state.fresh) return;
    autoTried.current = true;
    void generate(false);
  }, [state, status, generating, generate]);

  const offline = status && !status.available;
  return <section aria-labelledby="view-title" className="ai-view">
    <header className="page-head">
      <h1 id="view-title" className="page-title">AI Insights</h1>
      <p className="row-meta ai-model"><span className={'ai-dot' + (status ? status.available ? ' on' : ' off' : '')} aria-hidden="true" />
        {!status ? 'Checking the AI…' : !status.available ? 'AI unavailable' : status.local ? `${status.model} · runs privately on this computer` : `${status.model} · hosted by Groq`}</p>
    </header>
    {offline && <div className="error" role="alert"><span>{status.message}</span><button className="text-button" onClick={() => { autoTried.current = false; setStatusCheck(n => n + 1); }}>Try again</button></div>}
    {loadError && !state && <div className="error" role="alert">{loadError}</div>}
    {!state && !loadError && <p role="status" className="loading">Opening your insights…</p>}
    {state && <DailyInsights state={state} status={status} generating={generating} error={genError} zone={settings.timezone} today={today} onGenerate={() => void generate(true)} />}
    <Chat userId={user.id} disabled={Boolean(offline)} local={status?.local !== false} />
  </section>;
}
