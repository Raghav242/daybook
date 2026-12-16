import json
from contextlib import contextmanager
from datetime import date
from decimal import Decimal

import httpx
import pytest
from conftest import category_id

from app.core import config
from app.modules.ai import facts, providers
from app.modules.ai.facts import BudgetRow, ExpenseRow, IncomeRow, Snapshot
from app.modules.ai.providers import AiUnavailable, GroqClient, OllamaClient, get_client
from app.modules.ai.service import parse_insight

D = Decimal
TODAY = date(2026, 12, 16)


def expense(day, amount, category, note="", currency="USD", id=None):
    return ExpenseRow(id or f"{day}-{category}-{amount}", day, D(amount), currency, category, note)


def sample():
    return Snapshot(
        today=TODAY,
        currency="USD",
        expenses=[
            expense(date(2026, 5, 3), "420.00", "Groceries"),
            expense(date(2026, 5, 20), "80.00", "Dining"),
            expense(date(2026, 11, 2), "300.00", "Groceries"),
            expense(date(2026, 11, 9), "150.00", "Dining"),
            expense(date(2026, 12, 4), "120.00", "Groceries"),
            expense(date(2026, 12, 10), "60.50", "Transport"),
            expense(date(2026, 8, 20), "9800.00", "Education", note="Fall tuition"),
            expense(date(2025, 7, 1), "500.00", "Groceries"),
        ],
        income=[IncomeRow(date(2026, 12, 1), D("2000.00"), "USD", "Salary")],
        budgets=[BudgetRow("Groceries", D("100.00"), "USD")],
    )


def test_ledger_figures():
    ledger = facts.Ledger(sample(), "USD")
    assert ledger.spent("2026-12", "Groceries") == D("120.00")
    assert ledger.year_spent(2026, "Groceries") == D("840.00")
    assert ledger.year_spent(2026) == D("10930.50")  # everything counts, tuition included
    assert ledger.highest_month(ledger.year_months(2026), "Groceries") == (D("420.00"), "2026-05")


def test_money_facts_state_exact_figures():
    text = facts.money_facts(sample())
    assert "Wednesday, 16 December 2026" in text
    assert "December 2026 (so far): $180.50 total. Groceries $120.00, Transport $60.50" in text
    assert "Groceries: $840.00; highest month May 2026 ($420.00)" in text
    assert "Education: $9,800.00; highest month August 2026" in text
    assert "Groceries: $120.00 spent of $100.00 (120%), $20.00 OVER" in text
    assert "one-off" not in text.casefold()


def test_compact_facts_cover_a_year_not_two():
    snapshot = sample()
    full, compact = facts.money_facts(snapshot), facts.money_facts(snapshot, compact=True)
    assert "- July 2025:" in full and "- July 2025:" not in compact
    assert "- December 2025:" in compact
    assert len(compact) < len(full)


def test_focus_matches_typos_synonyms_and_months():
    snapshot = sample()
    assert facts.match_categories("how much on groceres this year", ["Groceries", "Dining"]) == [
        "Groceries"
    ]
    assert facts.match_categories("eating out costs?", ["Groceries", "Dining"]) == ["Dining"]
    assert facts.match_categories("my uber spending", ["Transport"]) == ["Transport"]
    assert facts.match_months("how much did I spend in may for dining", TODAY) == ["2026-05"]
    assert facts.match_months("what about march 2025 and last month", TODAY) == [
        "2026-11",
        "2025-03",
    ]
    assert "- May 2026: $80.00" in facts.focus(snapshot, "how much did I spend in may for dining")
    focus = facts.focus(snapshot, "total I have spent on groceres this year")
    assert "- 2026 so far total: $840.00; highest month May 2026 ($420.00)" in focus
    assert facts.focus(snapshot, "hello there") == ""
    focus = facts.focus(snapshot, "how much have I spent in total this year")
    assert "2026 so far (USD): total spending $10,930.50" in focus


def test_fingerprint_changes_with_data_and_month_only():
    snapshot = sample()
    base = facts.fingerprint(snapshot, "gpt-oss:20b")
    snapshot.today = date(2026, 12, 20)
    assert facts.fingerprint(snapshot, "gpt-oss:20b") == base  # another day, same data
    assert facts.fingerprint(snapshot, "openai/gpt-oss-20b") != base  # another model
    snapshot.today = date(2027, 1, 2)
    assert facts.fingerprint(snapshot, "gpt-oss:20b") != base  # a new month
    snapshot.today = TODAY
    snapshot.expenses.append(expense(TODAY, "5.00", "Dining"))
    assert facts.fingerprint(snapshot, "gpt-oss:20b") != base


def test_highlights_and_headline():
    snapshot = sample()
    figures = facts.highlights(snapshot)
    assert figures["spent"] == "180.50" and figures["over_budget"] == ["Groceries"]
    assert figures["top_category"] == {"category": "Groceries", "spent": "120.00"}
    text = facts.headline(snapshot)
    assert "- Over budget: Groceries" in text
    assert "- Categories above their usual level: Groceries" in text
    assert "- Categories below their usual level: Dining" in text


def test_saving_facts_rank_flexible_categories_and_set_fixed_costs_apart():
    snapshot = Snapshot(today=TODAY, currency="USD")
    for month in range(6, 12):
        snapshot.expenses += [
            expense(date(2026, month, 1), "1400.00", "Rent"),
            expense(date(2026, month, 5), "100.00" if month < 9 else "200.00", "Dining"),
            expense(date(2026, month, 9), "50.00", "Transport"),
        ]
    snapshot.budgets = [BudgetRow("Dining", D("150.00"), "USD")]
    lines = facts.saving_facts(snapshot, facts.Ledger(snapshot, "USD"))
    assert lines[1].startswith("- Dining: averages $150.00 a month; rising +100% lately")
    assert "over budget in 3 of the last 6 months" in lines[1]
    assert "spending 15% less would save $22.50 a month ($270.00 a year)" in lines[1]
    assert lines[2].startswith("- Transport: averages $50.00 a month; steady")
    assert "Usually fixed costs (hard to cut quickly): Rent $1,400.00 a month" in lines
    assert "Where to save" in facts.focus(snapshot, "where can I control my spending to save")


def test_parse_insight_tolerates_noise_and_bad_kinds():
    text = 'Here you go: {"summary": "Fine.", "insights": [{"title": "A", "detail": "B", "kind": "alarm"}, {"x": 1}], "tip": "Cook"}'
    assert parse_insight(text) == {
        "summary": "Fine.",
        "insights": [{"title": "A", "detail": "B", "kind": "info"}],
        "tip": "Cook",
    }
    with pytest.raises(ValueError):
        parse_insight("no json here")


# Providers ----------------------------------------------------------------------------------


def test_provider_follows_configuration(monkeypatch):
    monkeypatch.setattr(config, "AI_PROVIDER", "groq")
    assert isinstance(get_client(), GroqClient)
    monkeypatch.setattr(config, "AI_PROVIDER", "ollama")
    assert isinstance(get_client(), OllamaClient)
    assert OllamaClient().model == "llama3"  # the default local model
    assert GroqClient().model == "openai/gpt-oss-20b"


def test_groq_needs_a_key_and_never_spends_a_request_on_status():
    with pytest.raises(AiUnavailable, match="GROQ_API_KEY"):
        GroqClient(api_key="").resolve_model()
    assert GroqClient(api_key="k", model="openai/gpt-oss-20b").resolve_model() == (
        "openai/gpt-oss-20b"
    )


def test_groq_chat_sends_low_reasoning_and_json_mode(monkeypatch):
    sent = {}

    def post(url, json, headers, timeout):
        sent.update(url=url, body=json, headers=headers)
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"a": 1}'}}]})

    monkeypatch.setattr(providers.httpx, "post", post)
    answer = GroqClient(api_key="secret").chat(
        "openai/gpt-oss-20b", [{"role": "user", "content": "hi"}], json_mode=True
    )
    assert answer == '{"a": 1}'
    assert sent["url"] == "https://api.groq.com/openai/v1/chat/completions"
    assert sent["headers"] == {"Authorization": "Bearer secret"}
    assert sent["body"]["reasoning_effort"] == "low" and sent["body"]["include_reasoning"] is False
    assert sent["body"]["response_format"] == {"type": "json_object"}


def test_groq_rate_limit_and_bad_key_are_explained(monkeypatch):
    responses = iter(
        [httpx.Response(429, headers={"retry-after": "17"}), httpx.Response(401, json={})]
    )
    monkeypatch.setattr(providers.httpx, "post", lambda *a, **k: next(responses))
    client = GroqClient(api_key="k")
    with pytest.raises(AiUnavailable, match="limit was reached for now. Try again in 17 seconds"):
        client.chat("m", [])
    with pytest.raises(AiUnavailable, match="rejected the API key"):
        client.chat("m", [])


def test_groq_streams_server_sent_events(monkeypatch):
    events = [
        'data: {"choices": [{"delta": {"role": "assistant"}}]}',
        'data: {"choices": [{"delta": {"content": "You spent "}}]}',
        "",
        'data: {"choices": [{"delta": {"content": "$12.00."}}]}',
        "data: [DONE]",
    ]

    @contextmanager
    def stream(method, url, json, headers, timeout):
        yield httpx.Response(200, content="\n".join(events).encode())

    monkeypatch.setattr(providers.httpx, "stream", stream)
    assert "".join(GroqClient(api_key="k").stream("m", [])) == "You spent $12.00."


def test_ollama_asks_gpt_oss_for_brief_reasoning():
    body = OllamaClient()._body("gpt-oss:20b", [], False, True, 0.2)
    assert body["think"] == "low" and body["format"] == "json"
    assert "think" not in OllamaClient()._body("llama3:latest", [], False, False, 0.2)


# Through the API, with a fake model --------------------------------------------------------


class FakeModel:
    provider, local, compact, history, model = "ollama", True, False, 12, "llama3:latest"
    calls = 0
    offline = False

    def resolve_model(self):
        if FakeModel.offline:
            raise AiUnavailable("offline")
        return "llama3:latest"

    def chat(self, model, messages, **kwargs):
        FakeModel.calls += 1
        return json.dumps(
            {
                "summary": f"Run {FakeModel.calls}.",
                "insights": [{"title": "Groceries up", "detail": "x", "kind": "warning"}],
                "tip": "Cook at home.",
            }
        )

    def stream(self, model, messages, **kwargs):
        FakeModel.last = messages
        yield "You spent "
        yield "**$12.00**."


@pytest.fixture
def fake(monkeypatch):
    FakeModel.calls, FakeModel.offline = 0, False
    monkeypatch.setattr("app.modules.ai.service.get_client", FakeModel)
    return FakeModel


def add_expense(client, amount, category, day="2026-12-10"):
    response = client.post(
        "/api/expenses",
        json={
            "amount": amount,
            "currency": "USD",
            "category_id": category,
            "spent_on": day,
            "note": "",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_insight_is_cached_until_data_changes(client, fake):
    groceries = category_id(client, "expense", "Groceries")
    add_expense(client, "12.00", groceries)
    state = client.get("/api/ai/insights").json()
    assert state == {"insight": None, "fresh": False, "has_data": True}

    first = client.post("/api/ai/insights", json={}).json()
    assert first["fresh"] and first["insight"]["summary"] == "Run 1."
    assert first["insight"]["insights"][0]["kind"] == "warning"
    # Visiting again with unchanged data reuses the insight without calling the model.
    assert client.post("/api/ai/insights", json={}).json()["insight"]["summary"] == "Run 1."
    assert client.get("/api/ai/insights").json()["fresh"] is True
    assert fake.calls == 1

    add_expense(client, "30.00", groceries)
    assert client.get("/api/ai/insights").json()["fresh"] is False
    assert client.post("/api/ai/insights", json={}).json()["insight"]["summary"] == "Run 2."
    # The button forces a new one even when nothing changed.
    forced = client.post("/api/ai/insights", json={"force": True}).json()
    assert forced["insight"]["summary"] == "Run 3."


def test_chat_streams_and_adds_exact_figures(client, fake):
    groceries = category_id(client, "expense", "Groceries")
    add_expense(client, "12.00", groceries, day=str(date.today()))
    response = client.post(
        "/api/ai/chat",
        json={"messages": [{"role": "user", "content": "How much on groceries this month?"}]},
    )
    assert response.status_code == 200
    lines = [json.loads(line) for line in response.text.splitlines()]
    assert "".join(line.get("delta", "") for line in lines) == "You spent **$12.00**."
    assert lines[-1]["done"] is True
    system, question = fake.last[0]["content"], fake.last[-1]["content"]
    assert "## Money in USD" in system and "## Today's plan" in system
    assert "Exact figures for this question" in question and "$12.00" in question


def test_status_and_offline_errors(client, fake):
    assert client.get("/api/ai/status").json() == {
        "available": True,
        "model": "llama3:latest",
        "provider": "ollama",
        "local": True,
        "message": "",
    }
    fake.offline = True
    assert client.get("/api/ai/status").json()["message"] == "offline"
    response = client.post("/api/ai/insights", json={"force": True})
    assert response.status_code == 503 and response.json()["error"]["message"] == "offline"
    response = client.post("/api/ai/chat", json={"messages": [{"role": "user", "content": "hi"}]})
    assert response.status_code == 503
