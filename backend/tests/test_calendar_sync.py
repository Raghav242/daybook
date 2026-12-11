"""Synced calendars: importing iCalendar feeds into calendar entries and tasks."""

from datetime import date, datetime, timedelta, timezone

import pytest

from app.modules.calendar import feeds
from tests.conftest import authenticate

FEED = "https://calendar.example.com/private/basic.ics"
TODAY = datetime.now(timezone.utc).date()


def stamp(day: date, hour=None):
    return day.strftime("%Y%m%d") + ("" if hour is None else f"T{hour:02d}0000Z")


def vcalendar(*components):
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//EN", *components, "END:VCALENDAR"]
    return ("\r\n".join(lines) + "\r\n").encode()


def vevent(uid, summary, start, end=None, *extra):
    lines = ["BEGIN:VEVENT", f"UID:{uid}", f"SUMMARY:{summary}"]
    lines.append(("DTSTART;VALUE=DATE:" if len(start) == 8 else "DTSTART:") + start)
    if end:
        lines.append(("DTEND;VALUE=DATE:" if len(end) == 8 else "DTEND:") + end)
    return "\r\n".join([*lines, *extra, "END:VEVENT"])


def vtodo(uid, summary, *extra):
    return "\r\n".join(["BEGIN:VTODO", f"UID:{uid}", f"SUMMARY:{summary}", *extra, "END:VTODO"])


@pytest.fixture
def served(monkeypatch):
    """Feed bodies by address, fetched instead of the network."""
    bodies = {}

    def fetch(url):
        if url not in bodies:
            raise feeds.FeedError("The calendar server refused this address.")
        return bodies[url]

    monkeypatch.setattr(feeds, "fetch", fetch)
    return bodies


def base_feed():
    tomorrow = TODAY + timedelta(days=1)
    return vcalendar(
        vevent("meeting@x", "Team meeting", stamp(tomorrow, 15), stamp(tomorrow, 16)),
        vevent("trip@x", "Conference", stamp(tomorrow), stamp(tomorrow + timedelta(days=2))),
        vevent(
            "standup@x",
            "Standup",
            stamp(TODAY, 14),
            stamp(TODAY, 15),
            "RRULE:FREQ=DAILY;COUNT=3",
        ),
        vevent("gone@x", "Cancelled lunch", stamp(tomorrow, 17), None, "STATUS:CANCELLED"),
        vtodo("todo-1@x", "Submit report", "DUE;VALUE=DATE:" + stamp(tomorrow)),
        vtodo("todo-2@x", "Old chore", "STATUS:COMPLETED"),
    )


def add(client, url=FEED, name="Work"):
    return client.post("/api/calendar-sources", json={"name": name, "url": url})


def events(client):
    response = client.get("/api/calendar", params={"period": "all", "limit": 100})
    assert response.status_code == 200, response.text
    return response.json()["items"]


def tasks(client):
    return client.get("/api/tasks", params={"limit": 100}).json()["items"]


def test_adding_a_calendar_imports_events_and_todos(client, served):
    served[FEED] = base_feed()
    response = add(client)
    assert response.status_code == 201, response.text
    source = response.json()
    assert source["name"] == "Work"
    assert source["host"] == "calendar.example.com"
    assert "url" not in source, "the secret address is never returned"
    assert (source["events"], source["tasks"], source["last_error"]) == (5, 1, "")

    imported = events(client)
    titles = sorted(e["title"] for e in imported)
    assert titles == ["Conference", "Standup", "Standup", "Standup", "Team meeting"]
    assert {e["source"] for e in imported} == {"Work"}
    conference = next(e for e in imported if e["title"] == "Conference")
    assert conference["all_day"] is True
    assert conference["end_date"] == (TODAY + timedelta(days=3)).isoformat()

    [todo] = tasks(client)
    assert (todo["title"], todo["source"], todo["completed"]) == ("Submit report", "Work", False)
    assert todo["due_date"] == (TODAY + timedelta(days=1)).isoformat()


def test_resync_updates_in_place_and_removes_deleted_items(client, served):
    served[FEED] = base_feed()
    source = add(client).json()
    first = {e["title"]: e["id"] for e in events(client)}
    tomorrow = TODAY + timedelta(days=1)
    served[FEED] = vcalendar(
        vevent("meeting@x", "Team meeting (moved)", stamp(tomorrow, 18), stamp(tomorrow, 19)),
        vtodo("todo-1@x", "Submit report", "STATUS:COMPLETED"),
    )
    response = client.post(f"/api/calendar-sources/{source['id']}/sync")
    assert response.status_code == 200, response.text
    assert response.json()["changed"] > 0
    [meeting] = events(client)
    assert meeting["id"] == first["Team meeting"], "the same row is updated, not replaced"
    assert meeting["title"] == "Team meeting (moved)"
    assert tasks(client)[0]["completed"] is True

    again = client.post(f"/api/calendar-sources/{source['id']}/sync").json()
    assert again["changed"] == 0, "an unchanged feed changes nothing"


def test_synced_events_are_read_only_and_tasks_keep_local_progress(client, served):
    served[FEED] = base_feed()
    add(client)
    event = next(e for e in events(client) if e["title"] == "Team meeting")
    edited = {**event, "title": "Renamed"}
    edited.pop("id")
    assert client.put(f"/api/calendar/{event['id']}", json=edited).status_code == 409
    assert client.delete(f"/api/calendar/{event['id']}").status_code == 409

    [todo] = tasks(client)
    body = {k: v for k, v in todo.items() if k != "id"}
    retitled = client.put(f"/api/tasks/{todo['id']}", json={**body, "title": "Other"})
    assert retitled.status_code == 409
    assert "synced calendar" in retitled.json()["error"]["message"]
    done = client.put(
        f"/api/tasks/{todo['id']}", json={**body, "completed": True, "priority": "high"}
    )
    assert done.status_code == 200, done.text
    assert client.delete(f"/api/tasks/{todo['id']}").status_code == 409

    client.post("/api/calendar-sources/sync")
    [todo] = tasks(client)
    assert (todo["completed"], todo["priority"]) == (True, "high"), "sync keeps local progress"


def test_removing_a_calendar_removes_only_its_records(client, served):
    served[FEED] = base_feed()
    source = add(client).json()
    own = client.post(
        "/api/calendar",
        json={
            "title": "Mine",
            "start": "2030-01-01T10:00:00Z",
            "end": "2030-01-01T11:00:00Z",
        },
    )
    assert own.status_code == 201
    client.post("/api/tasks", json={"title": "My task"})
    assert client.delete(f"/api/calendar-sources/{source['id']}").status_code == 204
    assert [e["title"] for e in events(client)] == ["Mine"]
    assert [t["title"] for t in tasks(client)] == ["My task"]
    assert client.get("/api/calendar-sources").json() == []


def test_failed_sync_keeps_events_and_reports_the_error(client, served):
    served[FEED] = base_feed()
    source = add(client).json()
    del served[FEED]
    result = client.post(f"/api/calendar-sources/{source['id']}/sync").json()
    [state] = result["sources"]
    assert "refused" in state["last_error"]
    assert state["events"] == 5


def test_stale_sync_skips_recently_synced_calendars(client, served, monkeypatch):
    served[FEED] = base_feed()
    add(client)
    calls = []
    monkeypatch.setattr(feeds, "fetch", lambda url: calls.append(url) or served[url])
    client.post("/api/calendar-sources/sync", params={"stale": "true"})
    assert calls == []
    client.post("/api/calendar-sources/sync")
    assert calls == [FEED]


def test_adding_checks_the_address_first(client, served):
    response = add(client)
    assert response.status_code == 422
    assert client.get("/api/calendar-sources").json() == []
    served[FEED] = b"<html>Sign in</html>"
    assert "iCalendar" in add(client).json()["error"]["message"]
    served[FEED] = base_feed()
    assert add(client, url=FEED.replace("https://", "webcal://")).status_code == 201
    assert add(client, name="Again").status_code == 409


def test_calendars_belong_to_their_owner(raw_client, served):
    served[FEED] = base_feed()
    authenticate(raw_client, "first-user")
    source = add(raw_client).json()
    raw_client.post("/api/auth/logout")
    authenticate(raw_client, "second-user")
    assert raw_client.get("/api/calendar-sources").json() == []
    assert events(raw_client) == []
    assert raw_client.post(f"/api/calendar-sources/{source['id']}/sync").status_code == 404
    assert raw_client.delete(f"/api/calendar-sources/{source['id']}").status_code == 404


def test_synced_events_appear_on_the_day_view(client, served):
    served[FEED] = base_feed()
    add(client)
    tomorrow = (TODAY + timedelta(days=1)).isoformat()
    day = client.get("/api/dashboard/day", params={"date": tomorrow}).json()
    assert {(e["title"], e["source"]) for e in day["events"]} >= {("Team meeting", "Work")}


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/cal.ics",
        "http://localhost/cal.ics",
        "http://169.254.169.254/latest/meta-data",
        "http://10.0.0.5/cal.ics",
        "http://[::1]/cal.ics",
        "http://[::ffff:127.0.0.1]/cal.ics",
        "file:///etc/passwd",
        "https://user:secret@calendar.example.com/cal.ics",
    ],
)
def test_private_and_unsupported_addresses_are_refused(url):
    with pytest.raises(feeds.FeedError):
        feeds.fetch(url)


def test_webcal_addresses_mean_https():
    assert (
        feeds.normalize_url(" webcal://cal.example.com/a.ics ") == "https://cal.example.com/a.ics"
    )


def test_moving_one_occurrence_of_a_repeating_event_keeps_its_entry(client, served):
    tomorrow = TODAY + timedelta(days=1)
    series = vevent(
        "daily@x", "Gym", stamp(TODAY, 12), stamp(TODAY, 13), "RRULE:FREQ=DAILY;COUNT=3"
    )
    served[FEED] = vcalendar(series)
    source = add(client).json()
    before = {e["start"]: e["id"] for e in events(client)}
    moved = vevent(
        "daily@x",
        "Gym (late)",
        stamp(tomorrow, 20),
        stamp(tomorrow, 21),
        "RECURRENCE-ID:" + stamp(tomorrow, 12),
    )
    served[FEED] = vcalendar(series, moved)
    client.post(f"/api/calendar-sources/{source['id']}/sync")
    after = events(client)
    assert len(after) == 3
    late = next(e for e in after if e["title"] == "Gym (late)")
    original = datetime.combine(tomorrow, datetime.min.time(), timezone.utc).replace(hour=12)
    assert late["id"] == before[original.isoformat().replace("+00:00", "Z")]


def test_floating_times_are_read_in_the_account_timezone(client, served):
    client.put(
        "/api/settings",
        json={**client.get("/api/settings").json(), "timezone": "Asia/Kolkata"},
    )
    day = TODAY + timedelta(days=2)
    served[FEED] = vcalendar(vevent("float@x", "Dinner", day.strftime("%Y%m%d") + "T193000", None))
    add(client)
    [dinner] = events(client)
    expected = datetime.combine(day, datetime.min.time()).replace(hour=14, tzinfo=timezone.utc)
    assert dinner["start"] in (expected.isoformat(), expected.isoformat().replace("+00:00", "Z"))
