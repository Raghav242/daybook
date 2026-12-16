export type Module = 'tasks' | 'calendar' | 'groceries' | 'bills';
/** Settings module keys. "budget" is presented as Money (expenses, income and budgets). */
export type FeatureModule = Module | 'meals' | 'budget';
export type Frequency = 'daily' | 'weekly' | 'monthly';
/** Read-only links to a repeating definition. Echoed back on PUT, ignored by the server. */
export interface OccurrenceLink { series_id?: string | null; occurrence_date?: string | null }

export type CategoryScope = 'task' | 'expense' | 'income' | 'grocery';
export interface Category { id: string; scope: CategoryScope; name: string; archived: boolean }
/** A category reference plus its read-only display name (ignored by the server on writes). */
export interface Categorized { category_id: string | null; category?: string | null }

/** Read-only link to the synced calendar a record comes from (null for records made here). */
export interface Synced { source_id?: string | null; source?: string | null }

export interface Task extends OccurrenceLink, Categorized, Synced { id: string; title: string; notes: string; due_date: string | null; due_at: string | null; priority: 'low' | 'normal' | 'high'; completed: boolean }
export interface CalendarEntry extends Synced { id: string; title: string; description: string; start: string; end: string; all_day: boolean; start_date: string | null; end_date: string | null }
export interface Grocery extends Categorized { id: string; name: string; quantity: string; unit: string; purchased: boolean }
export interface Bill extends OccurrenceLink { id: string; name: string; amount: string; currency: string; due_date: string; paid: boolean; expense_id?: string | null }
export interface Records { tasks: Task; calendar: CalendarEntry; groceries: Grocery; bills: Bill }
export type RecordItem = Records[Module];
export type RecordInput = Omit<Task, 'id'> | Omit<CalendarEntry, 'id'> | Omit<Grocery, 'id'> | Omit<Bill, 'id'>;
/** A subscribed external calendar. Its secret address is never returned, only its host. */
export interface CalendarSource { id: string; name: string; host: string; last_synced_at: string | null; last_error: string; events: number; tasks: number }
export interface SyncResult { changed: number; sources: CalendarSource[] }
export interface Page<T> { items: T[]; total: number; offset: number; limit: number }
export interface Settings { timezone: string; default_currency: string; enabled_modules: FeatureModule[] }

export interface Recurrence { frequency: Frequency; interval: number; start_date: string; until_date: string | null }
export interface TaskSeriesInput extends Recurrence { title: string; notes: string; priority: Task['priority']; category_id: string | null }
export interface BillSeriesInput extends Recurrence { name: string; amount: string; currency: string }
export interface SeriesInputs { tasks: TaskSeriesInput; bills: BillSeriesInput }
export type RepeatingModule = keyof SeriesInputs;
export type Series<K extends RepeatingModule> = SeriesInputs[K] & { id: string };
export interface PayInput { paid_on: string; record_expense: boolean; category_id: string | null; note: string }

export interface Ingredient { id?: string; name: string; quantity: string; unit: string; category_id: string | null; category?: string | null }
export interface Recipe { id: string; name: string; servings: number; notes: string; ingredients: Ingredient[] }
export type RecipeInput = Omit<Recipe, 'id'>;
export type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export interface MealPlanEntry { id: string; plan_date: string; meal: Meal; recipe_id: string; recipe_name: string; servings: number; added_to_groceries: boolean }
export interface MealPlanInput { plan_date: string; meal: Meal; recipe_id: string; servings: number }
export interface PreviewLine { key: string; name: string; unit: string; quantity: string; category_id: string | null; category: string; sources: string[]; other_units: boolean; on_list: string | null }
export interface GroceryPreview { entries: MealPlanEntry[]; items: PreviewLine[]; skipped_entry_ids: string[] }
export interface GroceryAdditionItem { name: string; quantity: string; unit: string; category_id: string | null }
export interface GroceryAdditionResult { request_id: string; created: boolean; added: number }

export interface Expense { id: string; amount: string; currency: string; category_id: string; category: string; spent_on: string; note: string; bill_id: string | null }
export interface ExpenseInput { amount: string; currency: string; category_id: string; spent_on: string; note: string }
export interface Income { id: string; amount: string; currency: string; category_id: string; category: string; received_on: string; note: string }
export interface IncomeInput { amount: string; currency: string; category_id: string; received_on: string; note: string }
export type TransactionKind = 'expense' | 'income';
export interface Transaction { kind: TransactionKind; id: string; amount: string; currency: string; category_id: string; category: string; date: string; note: string; bill_id: string | null }
export interface Budget { id: string; category_id: string; category: string; amount: string; currency: string }
export interface BudgetInput { category_id: string; amount: string; currency: string }
export interface CategoryLine { category_id: string; category: string; currency: string; budget_id: string | null; budgeted: string | null; spent: string; remaining: string | null }
/** One currency's figures. Different currencies are never added together.
 *  `net` is recorded income minus recorded expenses for the month, not a balance. */
export interface CurrencyTotal { currency: string; income: string; spent: string; net: string; budgeted: string; budgeted_spent: string; remaining: string; unbudgeted: string }
export interface ExpectedBills { currency: string; amount: string; count: number }
/** One month of one currency's year. */
export interface MonthFigures { month: string; spent: string; income: string; net: string }
export interface CategorySpend { category_id: string; category: string; spent: string }
/** One currency's calendar year: always twelve months, January first; categories biggest first. */
export interface YearCurrency { currency: string; spent: string; income: string; net: string; months: MonthFigures[]; categories: CategorySpend[] }
export interface YearSummary { year: number; today: string; currencies: YearCurrency[] }
export interface BudgetSummary { month: string; month_end: string; today: string; categories: CategoryLine[]; totals: CurrencyTotal[]; expected_bills: ExpectedBills[]; unpaid_bills: Bill[] }

export interface Dashboard {
  today: string; timezone: string; bill_horizon: string; has_records: boolean;
  counts: { tasks_today: number; tasks_overdue: number; tasks_unscheduled: number; groceries_remaining: number; bills_overdue: number };
  overdue_tasks: Task[]; due_today: Task[]; unscheduled: Task[]; upcoming_tasks: Task[];
  agenda: CalendarEntry[]; upcoming: CalendarEntry[]; groceries: Grocery[];
  overdue_bills: Bill[]; upcoming_bills: Bill[]; bill_totals: Record<string, string>;
  meals_today: MealPlanEntry[];
  spending: { month: string; totals: CurrencyTotal[]; expected_bills: ExpectedBills[]; over_budget: CategoryLine[] } | null;
}

/** One selected calendar day (profile timezone). `more` flags lists cut short by the server. */
export interface DashboardDay {
  date: string; today: string; timezone: string;
  tasks: Task[]; events: CalendarEntry[]; bills: Bill[]; meals: MealPlanEntry[];
  more: { tasks: boolean; events: boolean; bills: boolean };
}

export interface User { id: string; username: string }
export interface AuthSession { user: User; csrf_token: string }

// AI insights. Figures in `highlights` are computed by Daybook, not the model.
/** `local`: the model runs on this machine (Ollama); otherwise it is hosted (Groq). */
export interface AiStatus { available: boolean; model: string; provider: 'ollama' | 'groq'; local: boolean; message: string }
export type InsightKind = 'good' | 'warning' | 'tip' | 'info';
export interface InsightItem { title: string; detail: string; kind: InsightKind }
export interface InsightHighlights {
  currency: string; month: string; spent: string; last_month_same_point: string; change_pct: number | null;
  top_category: { category: string; spent: string } | null; income: string; net: string; average_month: string;
  over_budget: string[];
}
export interface Insight { summary: string; insights: InsightItem[]; tip: string; highlights: InsightHighlights | null; generated_at: string; model: string }
/** `fresh` is false when money records changed after the insight was written. */
export interface InsightState { insight: Insight | null; fresh: boolean; has_data: boolean }
export interface ChatMessage { role: 'user' | 'assistant'; content: string }
