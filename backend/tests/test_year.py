from datetime import date

from conftest import authenticate, category_id
from fastapi.testclient import TestClient
from test_budget import expense
from test_income import income

from app.main import app


def test_year_buckets_spending_and_income_by_month_and_currency(client):
    rent = category_id(client, "expense", "Rent")
    food = category_id(client, "expense", "Food")
    salary = category_id(client, "income", "Salary")
    expense(client, "1000.00", "USD", rent, date(2025, 1, 1))
    expense(client, "1000.00", "USD", rent, date(2025, 3, 1))
    expense(client, "40.25", "USD", food, date(2025, 3, 15))
    expense(client, "9.75", "USD", food, date(2025, 3, 31))
    expense(client, "20.00", "EUR", food, date(2025, 12, 31))
    expense(client, "999.00", "USD", rent, date(2024, 12, 31))  # other years are excluded
    expense(client, "999.00", "USD", rent, date(2026, 1, 1))
    income(client, "3000.00", "USD", salary, "2025-03-31")

    body = client.get("/api/budget/year?year=2025").json()
    assert body["year"] == 2025
    assert [c["currency"] for c in body["currencies"]] == ["EUR", "USD"]
    eur, usd = body["currencies"]

    assert len(usd["months"]) == 12 and usd["months"][0]["month"] == "2025-01"
    assert usd["months"][0] == {
        "month": "2025-01",
        "spent": "1000.00",
        "income": "0.00",
        "net": "-1000.00",
    }
    assert usd["months"][2] == {
        "month": "2025-03",
        "spent": "1050.00",
        "income": "3000.00",
        "net": "1950.00",
    }
    assert usd["months"][1]["spent"] == "0.00"
    assert (usd["spent"], usd["income"], usd["net"]) == ("2050.00", "3000.00", "950.00")
    assert [(c["category"], c["spent"]) for c in usd["categories"]] == [
        ("Rent", "2000.00"),
        ("Food", "50.00"),
    ]

    assert eur["months"][11]["spent"] == "20.00" and eur["spent"] == "20.00"
    assert eur["income"] == "0.00"


def test_year_defaults_to_this_year_and_validates(client):
    today = date.fromisoformat(client.get("/api/dashboard").json()["today"])
    body = client.get("/api/budget/year").json()
    assert body["year"] == today.year and body["currencies"] == []
    assert client.get("/api/budget/year?year=abc").status_code == 422
    assert client.get("/api/budget/year?year=12").status_code == 422


def test_year_is_isolated_between_accounts(raw_client):
    authenticate(raw_client, "Alice")
    books = category_id(raw_client, "expense", "Books")
    expense(raw_client, "8.00", "USD", books, date(2025, 5, 5))
    with TestClient(app) as bob:
        authenticate(bob, "Bob")
        assert bob.get("/api/budget/year?year=2025").json()["currencies"] == []
