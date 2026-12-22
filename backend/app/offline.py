"""Apply a single offline change and its replay receipt in one transaction."""

import hashlib
import json
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import ValidationError
from sqlalchemy import Column, ForeignKey, String, Uuid
from sqlalchemy.orm import Session

from app.core.errors import Conflict, Invalid
from app.core.schemas import Input
from app.infrastructure.database import Base, get_session
from app.modules.auth.dependencies import current_user
from app.modules.bills import routes as bills
from app.modules.budget import routes as money
from app.modules.calendar import routes as calendar
from app.modules.groceries import routes as groceries
from app.modules.meals import routes as meals
from app.modules.tasks import routes as tasks

router = APIRouter()


class Receipt(Base):
    __tablename__ = "offline_receipts"
    user_id = Column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    operation = Column(Uuid, primary_key=True)
    digest = Column(String(64), nullable=False)
    record_id = Column(Uuid)


class Change(Input):
    owner: UUID
    operation: UUID
    resource: str
    before: dict | None
    value: dict | None
    payment: dict | None = None


RESOURCES = {
    "tasks": (tasks, "Task", ""),
    "calendar": (calendar, "CalendarEntry", ""),
    "groceries": (groceries, "Grocery", ""),
    "bills": (bills, "Bill", ""),
    "expenses": (money, "Expense", "_expense"),
    "income": (money, "Income", "_income"),
    "budgets": (money, "Budget", "_budget"),
    "recipes": (meals, "Recipe", "_recipe"),
    "meal-plan": (meals, "MealPlan", "_entry"),
}


@router.post("/offline")
def apply(change: Change, session: Session = Depends(get_session), user=Depends(current_user)):
    if user.id != change.owner or change.resource not in RESOURCES:
        raise Conflict("Check your account and record type.")
    if change.payment is not None and (
        change.resource != "bills" or change.before is None or change.value is None
    ):
        raise Invalid("A payment requires an existing bill.")
    digest = hashlib.sha256(
        json.dumps(change.model_dump(mode="json"), sort_keys=True).encode()
    ).hexdigest()
    receipt = session.get(Receipt, (user.id, change.operation))
    if receipt:
        if receipt.digest != digest:
            raise Conflict("This change identifier is already in use.")
        return {"id": receipt.record_id}
    receipt = Receipt(user_id=user.id, operation=change.operation, digest=digest)
    session.add(receipt)
    # Reserve the unique key before any write. Concurrent retries can safely retry
    # after a uniqueness error. Repository commits must not commit the outer transaction.
    session.flush()
    routes, name, suffix = RESOURCES[change.resource]
    with Session(bind=session.connection(), join_transaction_mode="create_savepoint") as inner:
        service = routes.get_service(inner, user)
        try:
            value = (
                getattr(routes, name + "Input").model_validate(change.value)
                if change.value is not None
                else None
            )
            if change.before is not None:
                record_id = UUID(change.before["id"])
                record = getattr(service, "get" + suffix)(record_id)
                inner.refresh(record, with_for_update=True)
                current = (
                    getattr(routes, name + "Output").model_validate(record).model_dump(mode="json")
                )
                if current != change.before:
                    raise Conflict("This record changed on another device. Review both versions.")
                if change.payment is not None:
                    service.pay(record_id, bills.PayInput.model_validate(change.payment))
                elif value is None:
                    getattr(service, "delete" + suffix)(record_id)
                else:
                    getattr(service, "update" + suffix)(record_id, value)
                receipt.record_id = record_id
            elif value is not None:
                receipt.record_id = getattr(service, "create" + suffix)(value).id
            else:
                raise Invalid("Missing record.")
            if change.value is not None:
                result_record = getattr(service, "get" + suffix)(receipt.record_id)
                saved = (
                    getattr(routes, name + "Output")
                    .model_validate(result_record)
                    .model_dump(mode="json")
                )
            else:
                saved = None
        except (ValidationError, ValueError, KeyError, TypeError, AttributeError) as exc:
            raise Invalid("Check the fields in this offline change.") from exc
    result = {"id": receipt.record_id, "record": saved}
    session.commit()
    return result
