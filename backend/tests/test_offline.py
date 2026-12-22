from uuid import uuid4


def test_replay(client):
    def send(**changes):
        return client.post("/api/offline", json={**data, **changes})

    data = dict(
        owner=client.get("/api/auth/me").json()["user"]["id"],
        operation=str(uuid4()),
        resource="tasks",
        before=None,
        value={"title": "Only once"},
    )
    assert send(owner=str(uuid4())).status_code == 409
    assert send(value={}).status_code == 422
    result = send()
    assert result.status_code == 200, result.text
    assert send().json()["id"] == result.json()["id"]
    assert send(value={"title": "Different"}).status_code == 409
    assert client.get("/api/tasks").json()["total"] == 1
    path = "/api/tasks/" + result.json()["id"]
    old = client.get(path).json()
    data.update(before=old, operation=str(uuid4()), value={"title": "Edited"})
    assert send().status_code == 200
    assert client.get(path).json()["title"] == "Edited"
    assert send(operation=str(uuid4()), value=None).status_code == 409
    data.update(before=client.get(path).json(), operation=str(uuid4()), value=None)
    assert send().status_code == send().status_code == 200
    assert client.get(path).status_code == 404


def test_money_retries_and_owner(client):
    owner = client.get("/api/auth/me").json()["user"]["id"]
    assert (
        client.get("/api/dashboard", headers={"X-Daybook-Owner": str(uuid4())}).status_code == 401
    )
    category = client.post(
        "/api/categories", json={"scope": "expense", "name": "Test lunch"}
    ).json()["id"]
    data = dict(
        owner=owner,
        operation=str(uuid4()),
        resource="expenses",
        before=None,
        value=dict(amount="13.45", currency="USD", category_id=category, spent_on="2026-10-15"),
    )

    def twice():
        first = client.post("/api/offline", json=data)
        assert first.status_code == 200, first.text
        assert client.post("/api/offline", json=data).json()["id"] == first.json()["id"]
        return first.json()["record"]

    expense = twice()
    data.update(operation=str(uuid4()), before=expense, value={**data["value"], "amount": "11.50"})
    assert twice()["amount"] == "11.50"
    bill = client.post(
        "/api/bills", json=dict(name="Water", amount="30", due_date="2026-10-15")
    ).json()
    data.update(
        operation=str(uuid4()),
        resource="bills",
        before=bill,
        value=dict(name="Water", amount="30", due_date="2026-10-15", paid=True),
        payment=dict(paid_on="2026-10-15", category_id=category, record_expense=True),
    )
    assert twice()["paid"]
    assert client.get("/api/expenses?month=2026-10").json()["total"] == 2
