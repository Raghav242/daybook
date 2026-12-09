import type { TransactionKind } from '../../shared/api/contracts';
import { useCategories } from '../../shared/useCategories';

const scopes: [TransactionKind, string][] = [['expense', 'Expense categories'], ['income', 'Income sources']];

/** The categories a transaction list of this kind can contain: active first, then archived. */
export function useTransactionCategories(kind: TransactionKind | 'all') {
  const { all } = useCategories();
  return scopes.filter(([scope]) => kind === 'all' || kind === scope).map(([scope, title]) => ({
    scope, title,
    options: all.filter(c => c.scope === scope).sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name)),
  })).filter(g => g.options.length);
}
