"""Create a sample Daybook account with about 18 months of realistic records.

For trying out Money and AI Insights locally. Everything goes through the public API, so
the data follows the same rules as records typed into the app. A new account is created; an
existing account is never changed.

    python scripts/seed_sample_data.py [--api http://127.0.0.1:8001/api]
                                       [--username sample] [--password sample-passphrase-2026]

Amounts are made up but realistic. A fixed random seed makes every run produce the same records
(relative to today's date).
"""

import argparse
import random
import sys
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import httpx

MONTHS = 18
ZONE = "America/New_York"


class Seeder:
    def __init__(self, api: str):
        self.api = api.rstrip("/")
        self.client = httpx.Client(timeout=30)
        self.categories: dict[tuple[str, str], str] = {}
        self.count = 0

    def post(self, path, body):
        response = self.client.post(self.api + path, json=body)
        if response.status_code >= 400:
            sys.exit(f"{path} failed ({response.status_code}): {response.text}")
        self.count += 1
        return response.json()

    def register(self, username, password):
        csrf = self.client.get(self.api + "/auth/csrf").json()["csrf_token"]
        response = self.client.post(
            self.api + "/auth/register",
            json={"username": username, "password": password},
            headers={"X-CSRF-Token": csrf},
        )
        if response.status_code == 409:
            sys.exit(f'The account "{username}" already exists. Pass --username to pick another.')
        response.raise_for_status()
        self.client.headers["X-CSRF-Token"] = response.json()["csrf_token"]
        settings = self.client.get(self.api + "/settings").json()
        settings.update(timezone=ZONE, default_currency="USD")
        self.client.put(self.api + "/settings", json=settings).raise_for_status()
        for category in self.client.get(self.api + "/categories").json():
            self.categories[(category["scope"], category["name"])] = category["id"]

    def category(self, scope, name):
        key = (scope, name)
        if key not in self.categories:
            self.categories[key] = self.post("/categories", {"scope": scope, "name": name})["id"]
        return self.categories[key]

    def expense(self, day, amount, category, note):
        self.post(
            "/expenses",
            {
                "amount": f"{amount:.2f}",
                "currency": "USD",
                "category_id": self.category("expense", category),
                "spent_on": str(day),
                "note": note,
            },
        )

    def income(self, day, amount, category, note):
        self.post(
            "/income",
            {
                "amount": f"{amount:.2f}",
                "currency": "USD",
                "category_id": self.category("income", category),
                "received_on": str(day),
                "note": note,
            },
        )


def month_starts(today: date):
    for back in range(MONTHS - 1, -1, -1):
        index = today.year * 12 + today.month - 1 - back
        yield date(index // 12, index % 12 + 1, 1)


def seed_money(s: Seeder, today: date, rng: random.Random):
    def on(first, day):
        return first.replace(day=min(day, 28))

    def spend(day, amount, category, note):
        if day <= today:
            s.expense(day, round(amount, 2), category, note)

    for first in month_starts(today):
        m, winter = first.month, first.month in (12, 1, 2)
        # Income: a twice-monthly paycheck, scholarships at the start of each semester.
        for day in (1, 15):
            if on(first, day) <= today:
                s.income(on(first, day), 1450.00, "Salary", "Research assistant pay")
        if m in (1, 8) and on(first, 10) <= today:
            s.income(on(first, 10), 2500.00, "Scholarship", "Semester scholarship")
        if m == 3 and on(first, 18) <= today:
            s.income(on(first, 18), 150.00, "Gift", "Birthday money from family")
        if m == 12 and on(first, 12) <= today:
            s.income(on(first, 12), 200.00, "Gift", "Holiday gift")
        if m in (6, 10) and on(first, 20) <= today:
            s.income(on(first, 20), rng.choice([300, 420, 480]), "Freelance", "Tutoring")

        # Housing and fixed monthly costs.
        rent = 1425.00 if first >= date(2026, 9, 1) else 1350.00
        spend(on(first, 1), rent, "Housing", "Rent")
        spend(on(first, 4), 59.99, "Utilities", "Internet")
        heat = {12: 128, 1: 142, 2: 121, 3: 92, 7: 88, 8: 94}.get(m, 64)
        spend(on(first, 17), heat + rng.uniform(-9, 9), "Utilities", "Electricity and gas")
        spend(on(first, 22), 45.00, "Phone", "Phone plan")
        spend(on(first, 2), 90.00, "Transport", "Monthly transit pass")
        for day, amount, note in [(5, 11.99, "Spotify"), (9, 15.49, "Netflix"),
                                  (12, 2.99, "iCloud storage"), (3, 35.00, "Gym membership")]:
            spend(on(first, day), amount, "Subscriptions", note)

        # Groceries: a weekly trip plus a monthly bulk run; more for holidays and in May.
        boost = 1.45 if m == 5 else 1.25 if m in (11, 12) else 1.0
        for day in (2, 9, 16, 23):
            store, low, high = rng.choice([("Trader Joe's", 48, 86), ("Star Market", 55, 105),
                                           ("Whole Foods", 62, 118), ("H Mart", 40, 78)])
            spend(on(first, day + rng.randint(0, 2)), rng.uniform(low, high) * boost, "Groceries", store)
        spend(on(first, 26), rng.uniform(115, 185) * boost, "Groceries", "Costco")
        if m == 5:
            spend(on(first, 18), 96.40, "Groceries", "Hosting friends for a potluck")

        # Dining and coffee: more in summer and around the holidays.
        meals = rng.randint(6, 9) + (2 if m in (6, 7, 12) else 0)
        for _ in range(meals):
            place, low, high = rng.choice([("Chipotle", 12, 16), ("Sweetgreen", 14, 18),
                                           ("Thai restaurant", 22, 38), ("Pizza night", 18, 32),
                                           ("Ramen with friends", 24, 42), ("Brunch", 26, 45)])
            spend(on(first, rng.randint(1, 28)), rng.uniform(low, high), "Dining", place)
        for _ in range(rng.randint(4, 8)):
            spend(on(first, rng.randint(1, 28)), rng.uniform(4.5, 7.25), "Dining", "Coffee")

        # Rideshares: more in winter.
        for _ in range(rng.randint(2, 4) + (2 if winter else 0)):
            spend(on(first, rng.randint(1, 28)), rng.uniform(11, 29), "Transport", "Uber")

        # Shopping, health and fun.
        for _ in range(rng.randint(1, 3)):
            spend(on(first, rng.randint(1, 28)), rng.uniform(14, 85), "Shopping", "Amazon order")
        if rng.random() < 0.5:
            spend(on(first, rng.randint(1, 28)), rng.uniform(9, 38), "Health", "Pharmacy")
        if rng.random() < 0.6:
            spend(on(first, rng.randint(1, 28)), rng.choice([14.50, 16.00, 28.00]), "Entertainment", "Movie tickets")
        if m in (4, 10):
            spend(on(first, 14), rng.choice([65.00, 85.00]), "Entertainment", "Concert tickets")
        if m == 11:
            spend(on(first, 8), 189.99, "Shopping", "Winter jacket")
        if m == 12:
            for who, amount in [("Mom", 85.00), ("Dad", 60.00), ("Sister", 45.00), ("Friends", 70.00)]:
                spend(on(first, rng.randint(1, 15)), amount, "Gifts", f"Holiday gift for {who}")
        if m in (1, 6):
            spend(on(first, 11), 120.00 if m == 1 else 95.00, "Health", "Dentist copay")

        # School: tuition at the start of each semester, plus textbooks.
        if m in (1, 8):
            term = "Spring" if m == 1 else "Fall"
            spend(on(first, 6), 9800.00, "Education", f"{term} {first.year} tuition")
            spend(on(first, 12), rng.uniform(110, 210), "Education", "Textbooks")

    # A few larger purchases.
    spend(date(2025, 9, 5), 1299.00, "Shopping", "New laptop")
    spend(date(2025, 12, 18), 418.60, "Travel", "Flight home for the holidays")
    spend(date(2026, 7, 3), 286.00, "Travel", "Weekend trip to Maine")


def seed_budgets_and_bills(s: Seeder, today: date):
    for category, amount in [("Groceries", 350), ("Dining", 200), ("Transport", 160),
                             ("Shopping", 150), ("Entertainment", 80)]:
        s.post("/budgets", {"category_id": s.category("expense", category),
                            "amount": f"{amount}.00", "currency": "USD"})
    next_month = (today.replace(day=1) + timedelta(days=32)).replace(day=1)
    for name, amount, start in [("Rent", "1425.00", next_month),
                                ("Electricity and gas", "128.00", today + timedelta(days=6)),
                                ("Phone plan", "45.00", today + timedelta(days=11))]:
        s.post("/bill-series", {"name": name, "amount": amount, "currency": "USD",
                                "frequency": "monthly", "interval": 1, "start_date": str(start)})
    s.post("/bills", {"name": "Renter's insurance (yearly)", "amount": "132.00", "currency": "USD",
                      "due_date": str(today + timedelta(days=4)), "paid": False})


def seed_plan(s: Seeder, today: date):
    zone = ZoneInfo(ZONE)

    def at(day, hour, minute=0):
        return datetime.combine(day, time(hour, minute), zone).astimezone(timezone.utc).isoformat()

    for title, due, priority in [("Submit project report", today, "high"),
                                 ("Pay renter's insurance", today + timedelta(days=3), "normal"),
                                 ("Return library books", today - timedelta(days=2), "normal"),
                                 ("Book flight for spring break", today + timedelta(days=10), "low"),
                                 ("Email advisor about thesis draft", today + timedelta(days=1), "high")]:
        s.post("/tasks", {"title": title, "notes": "", "due_date": str(due), "due_at": None,
                          "priority": priority, "completed": False, "category_id": None})
    for title, day, hour, length in [("Study group", today, 18, 2),
                                     ("Final exam: Machine Learning", today + timedelta(days=2), 9, 3),
                                     ("Dentist", today + timedelta(days=5), 14, 1),
                                     ("Dinner with friends", today + timedelta(days=3), 19, 2)]:
        s.post("/calendar", {"title": title, "description": "", "start": at(day, hour),
                             "end": at(day, hour + length), "all_day": False,
                             "start_date": None, "end_date": None})
    for name, quantity, unit in [("Eggs", "12", ""), ("Oat milk", "2", "cartons"),
                                 ("Spinach", "1", "bag"), ("Chicken thighs", "2", "lb"),
                                 ("Rice", "1", "bag"), ("Bananas", "6", "")]:
        s.post("/groceries", {"name": name, "quantity": quantity, "unit": unit,
                              "purchased": False, "category_id": None})


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api", default="http://127.0.0.1:8001/api")
    parser.add_argument("--username", default="sample")
    parser.add_argument("--password", default="sample-passphrase-2026")
    args = parser.parse_args()
    today = datetime.now(ZoneInfo(ZONE)).date()
    seeder = Seeder(args.api)
    seeder.register(args.username, args.password)
    rng = random.Random(2026)
    seed_money(seeder, today, rng)
    seed_budgets_and_bills(seeder, today)
    seed_plan(seeder, today)
    print(f'Created "{args.username}" with {seeder.count} records '
          f"(password: {args.password}).")


if __name__ == "__main__":
    main()
