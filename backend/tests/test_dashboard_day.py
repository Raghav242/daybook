from datetime import date, datetime, timedelta, timezone
from uuid import UUID

from app.infrastructure.database import get_session
from app.main import app
from app.modules.dashboard.repository import DAY_LIMIT, DashboardRepository
from app.modules.dashboard.service import DashboardService
from app.modules.settings.repository import SettingsRepository
from app.modules.settings.service import SettingsService
from tests.conftest import authenticate


def create(client, module, data):
    response = client.post("/api/" + module, json=data)
    assert response.status_code == 201, response.text
    return response.json()


def day(client, value):
    response = client.get("/api/dashboard/day", params={"date": value})
    assert response.status_code == 200, response.text
    return response.json()


def service_for(client):
    dependency = app.dependency_overrides[get_session]()
    session = next(dependency)
    user_id = UUID(client.get("/api/auth/me").json()["user"]["id"])
    service = DashboardService(
        DashboardRepository(session, user_id), SettingsService(SettingsRepository(session, user_id))
    )
    return dependency, service


def test_selected_day_uses_profile_timezone_boundaries(client):
    client.put("/api/settings", json={"timezone": "America/Los_Angeles"})
    # 2026-12-04 in Los Angeles runs from 08:00Z on the 4th to 08:00Z on the 5th.
    create(client, "tasks", {"title": "Late on the 3rd", "due_at": "2026-12-04T07:30:00Z"})
    create(client, "tasks", {"title": "Early on the 4th", "due_at": "2026-12-04T08:30:00Z"})
    create(client, "tasks", {"title": "Date only", "due_date": "2026-12-04"})
    create(client, "tasks", {"title": "No date"})
    create(
        client,
        "calendar",
        {"title": "Lecture", "start": "2026-12-04T17:00:00Z", "end": "2026-12-04T18:00:00Z"},
    )
    create(
        client,
        "calendar",
        {"title": "Late call", "start": "2026-12-05T07:30:00Z", "end": "2026-12-05T08:30:00Z"},
    )
    create(
        client,
        "calendar",
        {
            "title": "Conference",
            "all_day": True,
            "start_date": "2026-12-03",
            "end_date": "2026-12-05",
            "start": "2026-12-03T08:00:00Z",
            "end": "2026-12-05T08:00:00Z",
        },
    )
    dependency, service = service_for(client)
    result = service.day(date(2026, 12, 4), datetime(2026, 12, 3, 20, tzinfo=timezone.utc))
    dependency.close()
    assert result["today"] == date(2026, 12, 3)
    assert [t.title for t in result["tasks"]] == ["Date only", "Early on the 4th"]
    assert {e.title for e in result["events"]} == {"Lecture", "Late call", "Conference"}
    assert result["more"] == {"tasks": False, "events": False, "bills": False}


def test_selected_day_on_daylight_saving_change_is_23_hours(client):
    client.put("/api/settings", json={"timezone": "America/Los_Angeles"})
    # 2026-03-08 starts at 08:00Z and ends at 07:00Z on the 9th (clocks spring forward).
    create(client, "tasks", {"title": "Inside", "due_at": "2026-03-09T06:30:00Z"})
    create(client, "tasks", {"title": "Next day", "due_at": "2026-03-09T07:30:00Z"})
    dependency, service = service_for(client)
    result = service.day(date(2026, 3, 8), datetime(2026, 3, 8, 18, tzinfo=timezone.utc))
    dependency.close()
    assert [t.title for t in result["tasks"]] == ["Inside"]


def test_selected_day_keeps_completed_tasks_bills_and_meals(client):
    today = client.get("/api/dashboard").json()["today"]
    done = create(client, "tasks", {"title": "Finished", "due_date": today})
    done_id = done.pop("id")
    done["completed"] = True
    assert client.put("/api/tasks/" + done_id, json=done).status_code == 200
    create(client, "tasks", {"title": "Open", "due_date": today})
    create(client, "bills", {"name": "Power", "amount": "40.00", "due_date": today})
    recipe = client.post("/api/recipes", json={"name": "Stir-fry", "servings": 2}).json()
    for meal in ("dinner", "breakfast"):
        response = client.post(
            "/api/meal-plan",
            json={"plan_date": today, "meal": meal, "recipe_id": recipe["id"], "servings": 2},
        )
        assert response.status_code == 201, response.text
    result = day(client, today)
    assert result["date"] == today == result["today"]
    # Open tasks first; finished ones stay visible so they can be reopened.
    assert [(t["title"], t["completed"]) for t in result["tasks"]] == [
        ("Open", False),
        ("Finished", True),
    ]
    assert [b["name"] for b in result["bills"]] == ["Power"]
    assert [m["meal"] for m in result["meals"]] == ["breakfast", "dinner"]
    assert result["meals"][1]["recipe_name"] == "Stir-fry"


def test_selected_day_materializes_repeating_tasks_beyond_today(client):
    today = date.fromisoformat(client.get("/api/dashboard").json()["today"])
    response = client.post(
        "/api/task-series",
        json={"title": "Water plants", "frequency": "weekly", "start_date": today.isoformat()},
    )
    assert response.status_code == 201, response.text
    later = today + timedelta(weeks=10)
    assert [t["title"] for t in day(client, later.isoformat())["tasks"]] == ["Water plants"]
    titles = [t["title"] for t in day(client, later.isoformat())["tasks"]]
    assert titles == ["Water plants"]  # generation is idempotent


def test_busy_day_reports_more(client):
    today = client.get("/api/dashboard").json()["today"]
    for index in range(DAY_LIMIT + 2):
        create(client, "tasks", {"title": f"Task {index:02}", "due_date": today})
    result = day(client, today)
    assert len(result["tasks"]) == DAY_LIMIT
    assert result["more"]["tasks"] is True


def test_selected_day_is_owner_scoped_and_validated(raw_client):
    authenticate(raw_client, "first-user")
    today = raw_client.get("/api/dashboard").json()["today"]
    create(raw_client, "tasks", {"title": "Private", "due_date": today})
    raw_client.post("/api/auth/logout")
    raw_client.cookies.clear()
    authenticate(raw_client, "second-user")
    assert day(raw_client, today)["tasks"] == []
    assert raw_client.get("/api/dashboard/day").status_code == 422
    assert raw_client.get("/api/dashboard/day", params={"date": "not-a-day"}).status_code == 422
    far = (date.fromisoformat(today) + timedelta(days=5000)).isoformat()
    assert raw_client.get("/api/dashboard/day", params={"date": far}).status_code == 422
    raw_client.post("/api/auth/logout")
    raw_client.cookies.clear()
    raw_client.headers.pop("X-CSRF-Token")
    assert raw_client.get("/api/dashboard/day", params={"date": today}).status_code == 401
