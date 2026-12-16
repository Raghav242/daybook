from datetime import date, timedelta
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.modules.ai.facts import (
    HISTORY_MONTHS,
    BillRow,
    BudgetRow,
    ExpenseRow,
    IncomeRow,
    SeriesRow,
    Snapshot,
)
from app.modules.ai.models import AiInsight
from app.modules.bills.models import Bill, BillSeries
from app.modules.budget.models import Budget, Expense, Income
from app.modules.categories.models import Category


class AiRepository:
    """Owner-scoped reads of the money records the AI may see, and the cached insight."""

    def __init__(self, session: Session, user_id: UUID):
        self.session = session
        self.user_id = user_id

    def _named(self, model, day, since: date):
        return (
            select(model, Category.name)
            .join(
                Category,
                (Category.id == model.category_id) & (Category.user_id == model.user_id),
            )
            .where(model.user_id == self.user_id, day >= since)
            .order_by(day, model.id)
        )

    def snapshot(self, today: date, currency: str) -> Snapshot:
        first = today.replace(day=1)
        index = first.year * 12 + first.month - 1 - (HISTORY_MONTHS - 1)
        since = date(index // 12, index % 12 + 1, 1)
        expenses = [
            ExpenseRow(
                id=str(e.id),
                day=e.spent_on,
                amount=e.amount,
                currency=e.currency,
                category=name,
                note=e.note,
            )
            for e, name in self.session.execute(self._named(Expense, Expense.spent_on, since))
        ]
        income = [
            IncomeRow(i.received_on, i.amount, i.currency, name, i.note)
            for i, name in self.session.execute(self._named(Income, Income.received_on, since))
        ]
        budgets = [
            BudgetRow(b.category, b.amount, b.currency)
            for b in self.session.scalars(select(Budget).where(Budget.user_id == self.user_id))
        ]
        bills = [
            BillRow(b.name, b.amount, b.currency, b.due_date)
            for b in self.session.scalars(
                select(Bill)
                .where(
                    Bill.user_id == self.user_id,
                    Bill.paid.is_(False),
                    Bill.due_date <= today + timedelta(days=45),
                )
                .order_by(Bill.due_date, Bill.name)
            )
        ]
        series = [
            SeriesRow(s.name, s.amount, s.currency, s.frequency, s.interval)
            for s in self.session.scalars(
                select(BillSeries)
                .where(
                    BillSeries.user_id == self.user_id,
                    or_(BillSeries.until_date.is_(None), BillSeries.until_date >= today),
                )
                .order_by(BillSeries.name)
            )
        ]
        return Snapshot(today, currency, expenses, income, budgets, bills, series)

    def insight(self) -> AiInsight | None:
        return self.session.scalar(select(AiInsight).where(AiInsight.user_id == self.user_id))

    def save_insight(self, fingerprint: str, model: str, content: str, generated_at):
        record = self.insight() or AiInsight(user_id=self.user_id)
        record.fingerprint, record.model = fingerprint, model
        record.content, record.generated_at = content, generated_at
        self.session.add(record)
        self.session.commit()
        self.session.refresh(record)
        return record
