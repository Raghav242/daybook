"""AI insights and chat over the user's own Daybook data, using a local or hosted model."""

import json
import re
import threading
from collections import defaultdict
from datetime import datetime, timezone
from uuid import UUID
from zoneinfo import ZoneInfo

from app.modules.ai import facts
from app.modules.ai.providers import AiUnavailable, get_client
from app.modules.ai.repository import AiRepository
from app.modules.dashboard.service import DashboardService
from app.modules.settings.service import SettingsService

KINDS = {"good", "warning", "tip", "info"}
# One generation per user at a time: a second tab waits, then reuses the first result.
_locks: dict[UUID, threading.Lock] = defaultdict(threading.Lock)

INSIGHT_SYSTEM = """You are the finance assistant inside Daybook, a personal organizer.
You write short, specific, friendly daily insights about the user's own spending.
Rules:
- Use only the figures in the data. Copy amounts exactly as written. Never invent numbers \
and never add numbers up yourself.
- Comparisons are already labelled "above usual", "below usual" or "about usual". Follow \
those labels exactly; the summary must agree with the insights.
- Speak to the user as "you". No greetings, no sign-offs."""

INSIGHT_REQUEST = """Write today's insights about my money as JSON with exactly this shape:
{
  "summary": "two sentences on how this month is going",
  "insights": [
    {"title": "short headline, at most 8 words", "detail": "one or two sentences citing figures", "kind": "good|warning|tip|info"}
  ],
  "tip": "one concrete way to save, taken from the Where to save section, naming a category and an amount"
}
Give 3 to 5 insights. Use "warning" for a budget that is over or close to its limit, a big \
increase over the usual, or an overdue bill; "good" for spending below the usual; "tip" for a \
saving idea; "info" otherwise. If little is recorded, say what recording more would show."""

CHAT_SYSTEM = """You are Daybook Assistant. You answer questions about the user's own \
Daybook: money, tasks, calendar, meals and groceries. The data below is everything you know.
Rules:
1. Answer only from the data. If it does not contain the answer, say so plainly and suggest \
what the user could record in Daybook.
2. Copy amounts exactly as they appear. When a total, average or highest month is listed, use \
it; do not add numbers up yourself.
3. For where to save or cut back, use the "Where to save" section: recommend the large \
flexible categories, especially rising or over-budget ones, and quote its savings amounts. \
Never advise cutting a category because it is already below its usual level.
4. "This month" is {month}. A month named without a year means its most recent occurrence, \
which is never in the future.
5. When the user's message ends with "Exact figures for this question", rely on those first.
6. Be concise: give the direct answer in the first sentence, then at most 5 short bullet \
points if they help. Use **bold** for key amounts. Do not show your working.

# Daybook data
{data}"""


def _clean(value, limit):
    return re.sub(r"\s+", " ", str(value or "")).strip()[:limit]


def parse_insight(text: str) -> dict:
    """Read the model's JSON, tolerating stray text around it. Raises ValueError if unusable."""
    match = re.search(r"\{.*\}", text, re.S)
    if not match:
        raise ValueError("no JSON object")
    data = json.loads(match.group(0))
    insights = []
    for item in data.get("insights") or []:
        if not isinstance(item, dict) or not item.get("title"):
            continue
        kind = str(item.get("kind", "info")).lower()
        insights.append(
            dict(
                title=_clean(item["title"], 120),
                detail=_clean(item.get("detail"), 600),
                kind=kind if kind in KINDS else "info",
            )
        )
    summary = _clean(data.get("summary"), 800)
    if not summary and not insights:
        raise ValueError("empty insight")
    return dict(summary=summary, insights=insights[:6], tip=_clean(data.get("tip"), 400))


def _time(value: datetime, zone: ZoneInfo) -> str:
    return value.astimezone(zone).strftime("%a %d %b, %I:%M %p").replace(" 0", " ")


def life_facts(dashboard: dict, enabled: list[str], zone: ZoneInfo) -> str:
    """Today's plan from the Today summary, for modules the user has turned on."""
    lines = ["## Today's plan and lists"]

    def tasks(label, items):
        if items:
            lines.append(f"{label}:")
            for t in items[:10]:
                due = f" (due {t.due_date:%d %b})" if getattr(t, "due_date", None) else ""
                lines.append(f"- {t.title}{due}, {t.priority} priority")

    if "tasks" in enabled:
        tasks("Overdue tasks", dashboard.get("overdue_tasks"))
        tasks("Tasks due today", dashboard.get("due_today"))
        tasks("Upcoming tasks", dashboard.get("upcoming_tasks"))
        unscheduled = dashboard.get("counts", {}).get("tasks_unscheduled", 0)
        if unscheduled:
            lines.append(f"Tasks without a date: {unscheduled}")
    if "calendar" in enabled:
        for label, key in (("Today's events", "agenda"), ("Upcoming events", "upcoming")):
            events = dashboard.get(key) or []
            if events:
                lines.append(f"{label}:")
                for e in events[:10]:
                    when = (
                        f"{e.start_date:%a %d %b} (all day)" if e.all_day else _time(e.start, zone)
                    )
                    lines.append(f"- {e.title}: {when}")
    if "meals" in enabled and dashboard.get("meals_today"):
        lines.append("Meals planned today:")
        for m in dashboard["meals_today"]:
            name = getattr(m, "recipe_name", None) or getattr(
                getattr(m, "recipe", None), "name", ""
            )
            lines.append(f"- {m.meal}: {name}")
    if "groceries" in enabled and dashboard.get("groceries"):
        names = ", ".join(g.name for g in dashboard["groceries"][:20])
        count = dashboard.get("counts", {}).get("groceries_remaining", 0)
        lines.append(f"Grocery list ({count} to buy): {names}")
    if len(lines) == 1:
        lines.append("Nothing planned.")
    return "\n".join(lines)


class AiService:
    def __init__(
        self,
        repository: AiRepository,
        settings: SettingsService,
        client=None,
        dashboard: DashboardService | None = None,
    ):
        if repository.user_id != settings.repository.user_id:
            raise ValueError("AI services must use the same authenticated owner.")
        self.repository = repository
        self.settings = settings
        self.client = client or get_client()
        self.dashboard = dashboard

    def _zone(self):
        return ZoneInfo(self.settings.get().timezone)

    def snapshot(self, now: datetime | None = None) -> facts.Snapshot:
        settings = self.settings.get()
        today = (now or datetime.now(timezone.utc)).astimezone(ZoneInfo(settings.timezone)).date()
        return self.repository.snapshot(today, settings.default_currency)

    def status(self):
        about = dict(provider=self.client.provider, local=self.client.local)
        try:
            return dict(available=True, model=self.client.resolve_model(), message="", **about)
        except AiUnavailable as error:
            return dict(available=False, model=self.client.model, message=error.message, **about)

    # Daily insight ----------------------------------------------------------------------

    def _present(self, record, fresh: bool, snapshot: facts.Snapshot):
        return dict(
            insight=(
                dict(
                    **json.loads(record.content),
                    generated_at=record.generated_at,
                    model=record.model,
                )
                if record
                else None
            ),
            fresh=fresh,
            has_data=bool(snapshot.expenses or snapshot.income),
        )

    def insights(self, now: datetime | None = None):
        """The cached insight and whether it still matches the data. Never calls the model."""
        snapshot = self.snapshot(now)
        record = self.repository.insight()
        # The fingerprint includes the model name, so compare against the stored model.
        fresh = bool(record) and record.fingerprint == facts.fingerprint(snapshot, record.model)
        return self._present(record, fresh, snapshot)

    def generate(self, force: bool = False, now: datetime | None = None):
        """Generate a new insight, unless the cached one matches the data and `force` is off."""
        with _locks[self.repository.user_id]:
            snapshot = self.snapshot(now)
            record = self.repository.insight()
            if (
                record
                and not force
                and record.fingerprint == facts.fingerprint(snapshot, record.model)
            ):
                return self._present(record, True, snapshot)
            model = self.client.resolve_model()
            messages = [
                {"role": "system", "content": INSIGHT_SYSTEM},
                {
                    "role": "user",
                    "content": facts.money_facts(snapshot, self.client.compact)
                    + "\n\n"
                    + facts.headline(snapshot)
                    + "\n\n"
                    + INSIGHT_REQUEST,
                },
            ]
            parsed = None
            for _ in range(2):  # a model occasionally returns broken JSON
                try:
                    parsed = parse_insight(self.client.chat(model, messages, json_mode=True))
                    break
                except (ValueError, json.JSONDecodeError):
                    continue
            if parsed is None:
                raise AiUnavailable("The AI's answer couldn't be read. Try generating again.")
            parsed["highlights"] = facts.highlights(snapshot)
            record = self.repository.save_insight(
                facts.fingerprint(snapshot, model),
                model,
                json.dumps(parsed),
                now or datetime.now(timezone.utc),
            )
            return self._present(record, True, snapshot)

    # Chat -------------------------------------------------------------------------------

    def chat_messages(self, history: list[dict], now: datetime | None = None):
        """The model to use and the full message list, with exact figures for the question."""
        model = self.client.resolve_model()
        snapshot = self.snapshot(now)
        data = facts.money_facts(snapshot, self.client.compact)
        if self.dashboard:
            settings = self.settings.get()
            data += "\n\n" + life_facts(
                self.dashboard.get(now), list(settings.enabled_modules), self._zone()
            )
        system = CHAT_SYSTEM.replace("{month}", f"{snapshot.today:%B %Y}").replace("{data}", data)
        recent = [dict(m) for m in history[-self.client.history :]]
        messages = [{"role": "system", "content": system}] + recent
        question = messages[-1]["content"]
        focus = facts.focus(snapshot, question)
        if focus:
            messages[-1]["content"] = f"{question}\n\nExact figures for this question:\n{focus}"
        return model, messages

    def stream(self, model: str, messages: list[dict]):
        return self.client.stream(model, messages)
