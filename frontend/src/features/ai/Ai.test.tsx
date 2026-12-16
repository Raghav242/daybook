import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, vi } from 'vitest';
import { api } from '../../shared/api/client';
import type { InsightState } from '../../shared/api/contracts';
import { settings } from '../../test-utils';
import AiInsightsView from '.';
import { Markdown } from './Markdown';

const user = { id: 'u1', username: 'Alice' };
const insight = {
  summary: 'December is calmer than usual.',
  insights: [{ title: 'Groceries over budget', detail: 'You spent $120.00 of $100.00.', kind: 'warning' as const }],
  tip: 'Cook twice a week to save $40.00.',
  highlights: { currency: 'USD', month: '2026-12', spent: '180.50', last_month_same_point: '150.00', change_pct: 20, top_category: { category: 'Groceries', spent: '120.00' }, income: '2000.00', net: '1819.50', average_month: '400.00', over_budget: ['Groceries'] },
  generated_at: '2026-12-16T14:05:00Z', model: 'llama3:latest',
};
const state = (patch: Partial<InsightState> = {}): InsightState => ({ insight, fresh: true, has_data: true, ...patch });
const props = { revision: 0, user, settings, today: '2026-12-16' };

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(api, 'aiStatus').mockResolvedValue({ available: true, model: 'llama3:latest', provider: 'ollama', local: true, message: '' });
});

test('an up-to-date insight is shown as is, without running the model', async () => {
  vi.spyOn(api, 'aiInsights').mockResolvedValue(state());
  const generate = vi.spyOn(api, 'generateInsights');
  render(<AiInsightsView {...props} user={{ ...user, id: 'fresh' }} />);
  expect(await screen.findByText('December is calmer than usual.')).toBeInTheDocument();
  expect(screen.getByText(/Generated Today, 9:05 AM · up to date/)).toBeInTheDocument();
  expect(screen.getByText('$180.50')).toBeInTheDocument();
  expect(screen.getByText(/\+20% vs \$150\.00 by this point last month/)).toBeInTheDocument();
  expect(screen.getByText('Groceries over budget')).toBeInTheDocument();
  expect(screen.getByText('Cook twice a week to save $40.00.')).toBeInTheDocument();
  await screen.findByText(/llama3:latest · runs privately on this computer/);
  expect(screen.getByText(/worked out on this computer/)).toBeInTheDocument();
  expect(generate).not.toHaveBeenCalled();
});

test('the first visit generates automatically, and the button forces a new insight', async () => {
  vi.spyOn(api, 'aiInsights').mockResolvedValue(state({ insight: null, fresh: false }));
  const generate = vi.spyOn(api, 'generateInsights').mockResolvedValue(state());
  render(<AiInsightsView {...props} user={{ ...user, id: 'first' }} />);
  expect(await screen.findByText('December is calmer than usual.')).toBeInTheDocument();
  expect(generate).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledWith(false);
  await userEvent.setup().click(screen.getByRole('button', { name: 'Generate insights' }));
  await waitFor(() => expect(generate).toHaveBeenLastCalledWith(true));
  expect(generate).toHaveBeenCalledTimes(2);
});

test('when the AI is offline the page says how to start it and does not generate', async () => {
  vi.spyOn(api, 'aiStatus').mockResolvedValue({ available: false, model: 'llama3:latest', provider: 'ollama', local: true, message: 'Start Ollama.' });
  vi.spyOn(api, 'aiInsights').mockResolvedValue(state({ insight: null, fresh: false }));
  const generate = vi.spyOn(api, 'generateInsights');
  render(<AiInsightsView {...props} user={{ ...user, id: 'offline' }} />);
  expect(await screen.findByText('Start Ollama.')).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'Your question' })).toBeDisabled();
  expect(generate).not.toHaveBeenCalled();
});

test('chat streams an answer, offers three sample questions and remembers the conversation', async () => {
  vi.spyOn(api, 'aiInsights').mockResolvedValue(state());
  const ask = vi.spyOn(api, 'askAi').mockImplementation(async (_messages, onDelta) => { onDelta('You spent '); onDelta('**$120.00** on groceries.'); });
  render(<AiInsightsView {...props} user={{ ...user, id: 'chat' }} />);
  const samples = within(screen.getByRole('group', { name: 'Sample questions' })).getAllByRole('button');
  expect(samples).toHaveLength(3);
  const u = userEvent.setup();
  await screen.findByText(/runs privately/);
  await u.type(screen.getByRole('textbox', { name: 'Your question' }), 'Groceries this month?{Enter}');
  expect(await screen.findByText('$120.00')).toContainHTML('strong');
  expect(ask.mock.calls[0][0]).toEqual([{ role: 'user', content: 'Groceries this month?' }]);
  await waitFor(() => expect(JSON.parse(localStorage.getItem('daybook:ai-chat:chat')!)).toHaveLength(2));
  await u.click(screen.getByRole('button', { name: 'Clear chat' }));
  expect(screen.queryByRole('log')).not.toBeInTheDocument();
});

test('on the hosted site the page says Groq answers, and that figures are sent there', async () => {
  vi.spyOn(api, 'aiStatus').mockResolvedValue({ available: true, model: 'openai/gpt-oss-20b', provider: 'groq', local: false, message: '' });
  vi.spyOn(api, 'aiInsights').mockResolvedValue(state());
  render(<AiInsightsView {...props} user={{ ...user, id: 'hosted' }} />);
  expect(await screen.findByText(/openai\/gpt-oss-20b · hosted by Groq/)).toBeInTheDocument();
  expect(screen.getByText(/your figures are sent to Groq/)).toBeInTheDocument();
  expect(screen.queryByText(/one-off/i)).not.toBeInTheDocument();
});

test('model text is rendered as lists and bold, never as HTML', () => {
  render(<Markdown text={'Here:\n- **Dining** $50\n- <b>x</b>\n\n1. One'} />);
  expect(screen.getAllByRole('list')).toHaveLength(2);
  expect(screen.getByText('Dining').tagName).toBe('STRONG');
  expect(screen.getByText('<b>x</b>')).toBeInTheDocument();
});
