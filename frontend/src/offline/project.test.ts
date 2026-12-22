import { expect, test } from 'vitest';
import { original, project } from './project';
import type { Snapshot } from './storage';

const path = '/transactions?month=2026-12&kind=all&offset=0&limit=25';
const state: Snapshot = {
  user: { id: 'user', username: 'test' },
  pages: { '/settings': { timezone: 'UTC' }, '/categories': [{ id: 'food', name: 'Food' }] },
  updated: 0,
  queue: [
    {
      resource: 'expenses',
      operation: 'local',
      before: null,
      value: {
        amount: '10.20',
        currency: 'USD',
        category_id: 'food',
        spent_on: '2026-12-01',
        note: 'Lunch',
      },
    },
  ],
};

test('offline spending stays in the selected month, category and transaction kind', () => {
  const empty = { items: [], total: 0 };
  const page = project(state, path, empty);
  expect(page.total).toBe(1);
  expect(page.items).toMatchObject([{ id: 'local', category: 'Food', kind: 'expense', amount: '10.20' }]);
  expect(project(state, path.replace('12', '11'), empty)).toEqual(empty);
  expect(project(state, path.replace('all', 'income'), empty)).toEqual(empty);
  expect(project(state, path + '&category=travel', empty)).toEqual(empty);
  expect(empty.total).toBe(0);
  expect(original({ ...state, pages: { [path]: page } }, 'expenses', 'local')).toEqual({
    ...state.queue[0].value,
    id: 'local',
    category: 'Food',
    bill_id: null,
  });
});

test('offline delete disappears from the list without mutating the saved version', () => {
  const before = { id: 'milk', name: 'Milk', purchased: false };
  const saved = { items: [before], total: 1 };
  const change = { resource: 'groceries', operation: 'remove', value: null, before };
  expect(project(state, '/groceries?purchased=false', saved, [change])).toEqual({ items: [], total: 0 });
  expect(project(state, '/groceries?purchased=false', saved, [{ ...change, problem: 'conflict' }])).toEqual(
    saved,
  );
  expect(saved.items).toEqual([before]);
});
