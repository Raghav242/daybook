"""Exact figures for the AI, computed here so the model only reads numbers, never adds them.

Language models are good at reading and explaining but unreliable at arithmetic. Every total,
average, maximum and comparison is therefore worked out in Python with exact decimals and
handed to the model as plain text. All functions here are pure.

``compact`` output is shorter (a year of months instead of two, fewer recent rows) for hosted
providers whose free plans limit tokens per minute.
"""

import hashlib
import json
import re
from calendar import monthrange
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal
from difflib import SequenceMatcher

ZERO = Decimal("0.00")
HISTORY_MONTHS = 24
SYMBOLS = {"USD": "$", "EUR": "€", "GBP": "£", "INR": "₹", "JPY": "¥", "CAD": "CA$", "AUD": "A$"}
MONTH_NAMES = [
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
]  # fmt: skip


@dataclass(frozen=True)
class ExpenseRow:
    id: str
    day: date
    amount: Decimal
    currency: str
    category: str
    note: str = ""


@dataclass(frozen=True)
class IncomeRow:
    day: date
    amount: Decimal
    currency: str
    category: str
    note: str = ""


@dataclass(frozen=True)
class BudgetRow:
    category: str
    amount: Decimal
    currency: str


@dataclass(frozen=True)
class BillRow:
    name: str
    amount: Decimal
    currency: str
    due: date


@dataclass(frozen=True)
class SeriesRow:
    name: str
    amount: Decimal
    currency: str
    frequency: str
    interval: int


@dataclass
class Snapshot:
    """Everything the AI may know about one user's money, plus the day it is read on."""

    today: date
    currency: str
    expenses: list[ExpenseRow] = field(default_factory=list)
    income: list[IncomeRow] = field(default_factory=list)
    budgets: list[BudgetRow] = field(default_factory=list)
    unpaid_bills: list[BillRow] = field(default_factory=list)
    bill_series: list[SeriesRow] = field(default_factory=list)


# Formatting ---------------------------------------------------------------------------------


def fmt(amount: Decimal, currency: str) -> str:
    sign = "-" if amount < 0 else ""
    symbol = SYMBOLS.get(currency)
    value = f"{abs(amount):,.2f}"
    return f"{sign}{symbol}{value}" if symbol else f"{sign}{currency} {value}"


def month_key(day: date) -> str:
    return f"{day.year}-{day.month:02d}"


def month_label(key: str) -> str:
    year, month = map(int, key.split("-"))
    return f"{MONTH_NAMES[month - 1].title()} {year}"


def shift_month(key: str, delta: int) -> str:
    year, month = map(int, key.split("-"))
    index = year * 12 + month - 1 + delta
    return f"{index // 12}-{index % 12 + 1:02d}"


def pct(part: Decimal, whole: Decimal) -> int:
    return round(part / whole * 100) if whole else 0


def direction(now: Decimal, usual: Decimal) -> str:
    """Words, so the model never has to judge a sign: within 5% counts as usual."""
    if not usual:
        return "no usual figure yet"
    change = (now - usual) / usual
    return "above usual" if change > 0.05 else "below usual" if change < -0.05 else "about usual"


# Aggregation --------------------------------------------------------------------------------


def currencies(snapshot: Snapshot) -> list[str]:
    """Currencies with any money record, the user's default first."""
    found = {r.currency for r in snapshot.expenses} | {r.currency for r in snapshot.income}
    found |= {b.currency for b in snapshot.budgets}
    return sorted(found, key=lambda c: (c != snapshot.currency, c))


class Ledger:
    """One currency's spending and income, bucketed by month and category."""

    def __init__(self, snapshot: Snapshot, currency: str):
        self.today = snapshot.today
        self.currency = currency
        self.month = month_key(snapshot.today)
        self.expenses = [e for e in snapshot.expenses if e.currency == currency]
        self.income = [i for i in snapshot.income if i.currency == currency]
        # month -> category -> amount
        self.by_month: dict[str, dict[str, Decimal]] = defaultdict(lambda: defaultdict(Decimal))
        for e in self.expenses:
            self.by_month[month_key(e.day)][e.category] += e.amount
        self.income_by_month: dict[str, dict[str, Decimal]] = defaultdict(
            lambda: defaultdict(Decimal)
        )
        for i in self.income:
            self.income_by_month[month_key(i.day)][i.category] += i.amount
        self.categories = sorted({e.category for e in self.expenses}, key=str.casefold)

    def months(self) -> list[str]:
        """Months from the first record (at most two years back) to this month, newest first."""
        keys = [month_key(e.day) for e in self.expenses] + [month_key(i.day) for i in self.income]
        start = max(min(keys, default=self.month), shift_month(self.month, -(HISTORY_MONTHS - 1)))
        out, key = [], self.month
        while key >= start:
            out.append(key)
            key = shift_month(key, -1)
        return out

    def spent(self, month: str, category: str | None = None) -> Decimal:
        row = self.by_month.get(month, {})
        return row.get(category, ZERO) if category else sum(row.values(), ZERO)

    def received(self, month: str) -> Decimal:
        return sum(self.income_by_month.get(month, {}).values(), ZERO)

    def year_months(self, year: int) -> list[str]:
        last = 12 if year < self.today.year else self.today.month
        return [f"{year}-{m:02d}" for m in range(1, last + 1)]

    def year_spent(self, year: int, category: str | None = None) -> Decimal:
        return sum((self.spent(m, category) for m in self.year_months(year)), ZERO)

    def highest_month(self, months: list[str], category: str | None = None):
        figures = [(self.spent(m, category), m) for m in months if self.spent(m, category) > 0]
        return max(figures, default=None)

    def years(self) -> list[int]:
        return sorted({int(m[:4]) for m in self.months()}, reverse=True)

    def average_before(self, count: int, category: str | None = None) -> Decimal:
        """Average spending over the `count` full months before this one."""
        months = [shift_month(self.month, -n) for n in range(1, count + 1)]
        months = [m for m in months if m >= self.months()[-1]]
        if not months:
            return ZERO
        return (sum((self.spent(m, category) for m in months), ZERO) / len(months)).quantize(ZERO)

    def spent_through(self, month: str, day: int) -> Decimal:
        """Spending in `month` up to and including day-of-month `day`."""
        return sum(
            (e.amount for e in self.expenses if month_key(e.day) == month and e.day.day <= day),
            ZERO,
        )


def by_size(row: dict[str, Decimal]) -> list[tuple[str, Decimal]]:
    return sorted(((c, a) for c, a in row.items() if a), key=lambda x: (-x[1], x[0].casefold()))


# Fingerprint --------------------------------------------------------------------------------


def fingerprint(snapshot: Snapshot, model: str) -> str:
    """Changes when any money record changes, when a new month starts, or the model changes.

    Day-to-day visits with unchanged data keep the same fingerprint, so a cached insight is
    shown again rather than regenerated.
    """
    payload = {
        "month": month_key(snapshot.today),
        "model": model,
        "currency": snapshot.currency,
        "expenses": sorted(
            [e.id, str(e.day), str(e.amount), e.currency, e.category, e.note]
            for e in snapshot.expenses
        ),
        "income": sorted(
            [str(i.day), str(i.amount), i.currency, i.category, i.note] for i in snapshot.income
        ),
        "budgets": sorted([b.category, str(b.amount), b.currency] for b in snapshot.budgets),
        "bills": sorted(
            [b.name, str(b.amount), b.currency, str(b.due)] for b in snapshot.unpaid_bills
        ),
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


# Highlights (shown as figures beside the AI's words) ----------------------------------------


def highlights(snapshot: Snapshot) -> dict | None:
    """Exact headline figures for the default (or first) currency, or None without data."""
    found = currencies(snapshot)
    if not found:
        return None
    ledger = Ledger(snapshot, found[0])
    today, month = snapshot.today, ledger.month
    previous = shift_month(month, -1)
    prev_days = monthrange(*map(int, previous.split("-")))[1]
    spent = ledger.spent(month)
    last_same_point = ledger.spent_through(previous, min(today.day, prev_days))
    top = by_size(ledger.by_month.get(month, {}))
    income = ledger.received(month)
    budgets = [b for b in snapshot.budgets if b.currency == ledger.currency]
    over = [
        b.category for b in budgets if ledger.spent(month, b.category) > b.amount and b.amount > 0
    ]
    return dict(
        currency=ledger.currency,
        month=month,
        spent=str(spent),
        last_month_same_point=str(last_same_point),
        change_pct=pct(spent - last_same_point, last_same_point) if last_same_point else None,
        top_category=dict(category=top[0][0], spent=str(top[0][1])) if top else None,
        income=str(income),
        net=str(income - spent),
        average_month=str(ledger.average_before(3)),
        over_budget=over,
    )


WORDS = {"above usual": "ABOVE", "below usual": "BELOW", "about usual": "ABOUT THE SAME AS"}


def headline(snapshot: Snapshot) -> str:
    """The few facts a summary must get right, stated plainly for the end of the prompt."""
    figures = highlights(snapshot)
    if not figures:
        return ""
    ledger = Ledger(snapshot, figures["currency"])
    c, spent, usual = ledger.currency, ledger.spent(ledger.month), ledger.average_before(3)
    compared = (
        f"which is {WORDS[direction(spent, usual)]} the usual {fmt(usual, c)} a month"
        if usual
        else "with no earlier months to compare"
    )
    lines = [
        f"Key facts for {month_label(ledger.month)} so far ({c}):",
        f"- Total spending {fmt(spent, c)}, {compared}. The month is not over yet.",
    ]
    if figures["top_category"]:
        top = figures["top_category"]
        lines.append(f"- Biggest category: {top['category']} {fmt(Decimal(top['spent']), c)}")
    if usual:
        groups: dict[str, list[str]] = defaultdict(list)
        for category in ledger.categories:
            avg = ledger.average_before(3, category)
            if avg:
                groups[direction(ledger.spent(ledger.month, category), avg)].append(category)
        for label in ("above usual", "below usual", "about usual"):
            names = ", ".join(groups[label]) or "none"
            lines.append(f"- Categories {label.replace('usual', 'their usual level')}: {names}")
    over = figures["over_budget"]
    lines.append(f"- Over budget: {', '.join(over)}" if over else "- No budget is over its limit.")
    return "\n".join(lines)


# Context for the model ----------------------------------------------------------------------


def _row(row: dict[str, Decimal], currency: str, limit: int = 8) -> str:
    items = by_size(row)
    text = ", ".join(f"{c} {fmt(a, currency)}" for c, a in items[:limit])
    if len(items) > limit:
        rest = sum((a for _, a in items[limit:]), ZERO)
        text += f", other categories {fmt(rest, currency)}"
    return text


FIXED = re.compile(
    r"rent|housing|mortgage|insurance|tuition|education|loan|tax|child ?care|utilit", re.I
)
SAVING_WORDS = re.compile(r"\b(sav\w*|cut\w*|reduce|control|spend less|cheaper|afford)\b", re.I)


def saving_facts(snapshot: Snapshot, ledger: Ledger) -> list[str]:
    """Where cutting back would make the most difference, worked out for the model.

    Uses the last six full months. Usually fixed costs (rent, insurance, tuition...) are
    listed apart, since trimming them is rarely a quick win.
    """
    c = ledger.currency
    budgets = {b.category: b.amount for b in snapshot.budgets if b.currency == c}
    recent = [shift_month(ledger.month, -n) for n in range(1, 7)]
    recent = [m for m in recent if m >= ledger.months()[-1]]
    if not recent:
        return []
    rows = []
    for category in ledger.categories:
        figures = [ledger.spent(m, category) for m in recent]
        avg = (sum(figures, ZERO) / len(recent)).quantize(ZERO)
        if not avg:
            continue
        newer, older = figures[:3], figures[3:]
        trend = ""
        if older and sum(older, ZERO):
            change = pct(
                sum(newer, ZERO) / len(newer) - sum(older, ZERO) / len(older),
                sum(older, ZERO) / len(older),
            )
            trend = (
                f"rising {change:+d}% lately"
                if change > 10
                else f"falling {change:+d}% lately"
                if change < -10
                else "steady"
            )
        over = sum(1 for f in figures if category in budgets and f > budgets[category] > 0)
        rows.append((category, avg, trend, over))
    flexible = sorted((r for r in rows if not FIXED.search(r[0])), key=lambda r: -r[1])
    fixed = [r for r in rows if FIXED.search(r[0])]
    lines = [
        f"Where to save in {c} (average per month over the last {len(recent)} full months). "
        "Flexible categories, biggest first:"
    ]
    for category, avg, trend, over in flexible:
        bits = [f"averages {fmt(avg, c)} a month"]
        if trend:
            bits.append(trend)
        if over:
            bits.append(f"over budget in {over} of the last {len(recent)} months")
        cut = (avg * Decimal("0.15")).quantize(ZERO)
        bits.append(
            f"spending 15% less would save {fmt(cut, c)} a month ({fmt(cut * 12, c)} a year)"
        )
        lines.append(f"- {category}: " + "; ".join(bits))
    if fixed:
        lines.append(
            "Usually fixed costs (hard to cut quickly): "
            + ", ".join(f"{name} {fmt(avg, c)} a month" for name, avg, _, _ in fixed)
        )
    lines.append(
        "Best places to save are large flexible categories, especially ones rising or over "
        "budget. A category already below its usual level is not the first place to cut."
    )
    return lines


def currency_facts(snapshot: Snapshot, currency: str, compact: bool = False) -> list[str]:
    ledger = Ledger(snapshot, currency)
    today, month, c = snapshot.today, ledger.month, currency
    lines = [f"## Money in {c}"]
    months = ledger.months()
    shown = months[:13] if compact else months
    per_row = 6 if compact else 8

    lines.append("Spending by month, biggest categories first:")
    for m in shown:
        total = ledger.spent(m)
        if not total:
            lines.append(f"- {month_label(m)}: nothing recorded")
            continue
        so_far = " (so far)" if m == month else ""
        lines.append(
            f"- {month_label(m)}{so_far}: {fmt(total, c)} total. "
            f"{_row(ledger.by_month[m], c, per_row)}"
        )

    lines.append("Spending per year, by category:")
    for year in ledger.years():
        ym = ledger.year_months(year)
        total = ledger.year_spent(year)
        if not total:
            continue
        top = ledger.highest_month(ym)
        partial = " so far" if year == today.year else ""
        lines.append(
            f"- {year}{partial}: {fmt(total, c)} total; highest month {month_label(top[1])} "
            f"({fmt(top[0], c)})."
        )
        for category in ledger.categories:
            spent = ledger.year_spent(year, category)
            if not spent:
                continue
            best = ledger.highest_month(ym, category)
            avg = (spent / len(ym)).quantize(ZERO)
            lines.append(
                f"  - {category}: {fmt(spent, c)}; highest month {month_label(best[1])} "
                f"({fmt(best[0], c)}); monthly average {fmt(avg, c)}"
            )

    income_months = [m for m in shown if ledger.income_by_month.get(m)]
    if income_months:
        lines.append("Income by month:")
        for m in income_months[:13]:
            row = ledger.income_by_month[m]
            lines.append(f"- {month_label(m)}: {fmt(ledger.received(m), c)}. {_row(row, c)}")
        for year in ledger.years():
            received = sum((ledger.received(m) for m in ledger.year_months(year)), ZERO)
            if received:
                spent = ledger.year_spent(year)
                lines.append(
                    f"- {year} income {fmt(received, c)}; spending {fmt(spent, c)}; "
                    f"net {fmt(received - spent, c)}"
                )

    budgets = sorted((b for b in snapshot.budgets if b.currency == c), key=lambda b: b.category)
    if budgets:
        days = monthrange(today.year, today.month)[1]
        lines.append(f"Monthly budgets for {month_label(month)} (day {today.day} of {days}):")
        for b in budgets:
            spent = ledger.spent(month, b.category)
            left = b.amount - spent
            state = f"{fmt(-left, c)} OVER" if left < 0 else f"{fmt(left, c)} left"
            lines.append(
                f"- {b.category}: {fmt(spent, c)} spent of {fmt(b.amount, c)} "
                f"({pct(spent, b.amount)}%), {state}"
            )

    lines += saving_facts(snapshot, ledger)

    if len(months) > 1:
        lines.append(
            f"{month_label(month)} so far compared with the monthly average of the previous "
            "3 months:"
        )
        compared = []
        for category in ledger.categories:
            now, avg = ledger.spent(month, category), ledger.average_before(3, category)
            if now or avg:
                change = (
                    f"{pct(now - avg, avg):+d}%, {direction(now, avg)}" if avg else "new this month"
                )
                compared.append(
                    (now - avg, f"- {category}: {fmt(now, c)} vs {fmt(avg, c)} average ({change})")
                )
        lines += [text for _, text in sorted(compared, key=lambda x: -x[0])]
        total, avg = ledger.spent(month), ledger.average_before(3)
        lines.append(f"- Total: {fmt(total, c)} vs {fmt(avg, c)} average ({direction(total, avg)})")

    bills = sorted((b for b in snapshot.unpaid_bills if b.currency == c), key=lambda b: b.due)
    if bills:
        lines.append("Unpaid bills (not counted as spending until paid):")
        for b in bills[:12]:
            when = "OVERDUE since" if b.due < today else "due"
            lines.append(f"- {b.name} {fmt(b.amount, c)}, {when} {b.due:%d %b %Y}")
    series = [s for s in snapshot.bill_series if s.currency == c]
    if series:
        lines.append("Repeating bills:")
        for s in series:
            every = s.frequency if s.interval == 1 else f"every {s.interval} {s.frequency}"
            lines.append(f"- {s.name} {fmt(s.amount, c)} ({every})")

    recent = sorted(
        (e for e in ledger.expenses if e.day >= today - timedelta(days=30)),
        key=lambda e: e.day,
        reverse=True,
    )
    if recent:
        lines.append("Expenses in the last 30 days, newest first:")
        for e in recent[: 15 if compact else 40]:
            note = f' "{e.note}"' if e.note else ""
            lines.append(f"- {e.day:%d %b}: {e.category} {fmt(e.amount, c)}{note}")
    return lines


def money_facts(snapshot: Snapshot, compact: bool = False) -> str:
    today = snapshot.today
    days = monthrange(today.year, today.month)[1]
    head = [
        f"Today is {today:%A}, {today.day} {today:%B %Y}. The current month is "
        f"{today:%B %Y} (day {today.day} of {days}).",
        "Money below is what the user recorded in Daybook. Different currencies are never "
        "added together or converted.",
    ]
    found = currencies(snapshot)
    if not found:
        return "\n".join(head + ["No expenses, income or budgets have been recorded yet."])
    body = []
    for currency in found:
        body += [""] + currency_facts(snapshot, currency, compact)
    return "\n".join(head + body)


# Question focus -----------------------------------------------------------------------------

SYNONYMS = [
    ["grocery", "groceries", "supermarket", "food shopping"],
    ["dining", "restaurant", "restaurants", "eating out", "eat out", "takeout", "food delivery"],
    ["transport", "transportation", "travel", "commute", "uber", "lyft", "taxi", "gas", "fuel",
     "transit", "bus", "train", "metro", "car"],
    ["housing", "rent", "mortgage"],
    ["utilities", "utility", "electricity", "water", "internet", "phone"],
    ["education", "tuition", "school", "college", "university", "books"],
    ["entertainment", "movies", "subscriptions", "subscription", "streaming", "games"],
    ["health", "medical", "doctor", "pharmacy", "gym", "fitness"],
    ["shopping", "clothes", "clothing"],
]  # fmt: skip
WORD = re.compile(r"[a-z]+")
TOTAL = re.compile(r"\b(total|overall|altogether|in all|this year|whole year)\b", re.I)


def _stem(word: str) -> str:
    for suffix, repl in (("ies", "y"), ("es", ""), ("s", "")):
        if len(word) > 4 and word.endswith(suffix):
            return word[: -len(suffix)] + repl
    return word


def _close(a: str, b: str) -> bool:
    a, b = _stem(a), _stem(b)
    return a == b or (min(len(a), len(b)) >= 5 and SequenceMatcher(None, a, b).ratio() >= 0.8)


def match_categories(question: str, categories: list[str]) -> list[str]:
    """Categories the question is about, allowing for typos, plurals and common synonyms."""
    text = question.casefold()
    words = WORD.findall(text)
    found = []
    for category in categories:
        names = WORD.findall(category.casefold())
        hit = any(_close(w, n) for w in words for n in names)
        if not hit:
            for group in SYNONYMS:
                if any(_close(n, g) for n in names for g in group if " " not in g):
                    hit = any(
                        (g in text) if " " in g else any(_close(w, g) for w in words) for g in group
                    )
                    if hit:
                        break
        if hit:
            found.append(category)
    return found


def match_months(question: str, today: date) -> list[str]:
    text = question.casefold()
    current = month_key(today)
    found = []
    if "this month" in text:
        found.append(current)
    if "last month" in text or "previous month" in text:
        found.append(shift_month(current, -1))
    years = [int(y) for y in re.findall(r"\b(20\d\d)\b", text)]
    for index, name in enumerate(MONTH_NAMES, start=1):
        short = name[:3]
        pattern = rf"\b({name}|{short}|sept)\b" if index == 9 else rf"\b({name}|{short})\b"
        if index == 5:
            pattern = r"\bmay\b(?!\s+i\b)"  # "may I" is not the month
        if not re.search(pattern, text):
            continue
        for year in years or [today.year if index <= today.month else today.year - 1]:
            found.append(f"{year}-{index:02d}")
    return list(dict.fromkeys(found))


def focus(snapshot: Snapshot, question: str) -> str:
    """Exact figures for the categories and months a question names, or "" if none."""
    lines = []
    today = snapshot.today
    for currency in currencies(snapshot):
        ledger = Ledger(snapshot, currency)
        c = currency
        categories = match_categories(question, ledger.categories)
        months = match_months(question, today)
        if SAVING_WORDS.search(question):
            lines += saving_facts(snapshot, ledger)
        last = shift_month(ledger.month, -1)
        for category in categories:
            lines.append(f"{category} ({c}):")
            lines.append(
                f"- This month ({month_label(ledger.month)}) so far: "
                f"{fmt(ledger.spent(ledger.month, category), c)}"
            )
            lines.append(
                f"- Last month ({month_label(last)}): {fmt(ledger.spent(last, category), c)}"
            )
            for year in ledger.years()[:2]:
                spent = ledger.year_spent(year, category)
                best = ledger.highest_month(ledger.year_months(year), category)
                label = f"{year} so far" if year == today.year else str(year)
                top = f"; highest month {month_label(best[1])} ({fmt(best[0], c)})" if best else ""
                lines.append(f"- {label} total: {fmt(spent, c)}{top}")
            best = ledger.highest_month(ledger.months(), category)
            if best:
                lines.append(
                    f"- Highest month on record: {month_label(best[1])} ({fmt(best[0], c)})"
                )
            series = [
                f"{month_label(m)} {fmt(ledger.spent(m, category), c)}"
                for m in ledger.months()[:12]
            ]
            lines.append("- Last 12 months: " + "; ".join(series))
            for m in months:
                lines.append(f"- {month_label(m)}: {fmt(ledger.spent(m, category), c)}")
        if not categories and TOTAL.search(question):
            for year in ledger.years()[:2]:
                if year == today.year or str(year) in question:
                    label = f"{year} so far" if year == today.year else str(year)
                    lines.append(f"{label} ({c}): total spending {fmt(ledger.year_spent(year), c)}")
        if not categories:
            for m in months:
                row = ledger.by_month.get(m, {})
                text = f"{month_label(m)} ({c}): spending {fmt(ledger.spent(m), c)}"
                if row:
                    text += f". {_row(row, c, 12)}"
                lines.append(text)
    return "\n".join(lines)
