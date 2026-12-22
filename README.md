# Daybook

**Live app:** https://daybook-u91p.onrender.com/

Daybook is a hosted organizer for everyday life. Each person signs up for their own private account and keeps their day, plans and money in one place: tasks, an agenda calendar, meal plans and groceries, bills, expenses, income, budgets and yearly money insights.

The app has four sections:

- **Today**: the selected day's agenda, open tasks, bills due, planned meals and a money preview.
- **Plan**: tasks (with repeats), calendar events, a meal planner and recipes that turn into grocery lists. Other calendars (Google, Outlook, iCloud or any iCal/ICS link) can be synced in, bringing their events into Calendar and their to-dos into Tasks.
- **Money**: transactions, monthly budgets, bills (one-off or recurring) and year-over-year insights.
- **AI Insights**: daily spending insights and a chat that answers questions about your Daybook.

A single **Add** action creates any record from anywhere. The app works on phones and desktops.

## Offline access on a personal device

Open the production site online in Chrome, sign in and open **Settings → Offline access**. Choose **Enable offline access** and wait for **Recent views saved**. Use Chrome’s install option or keep using the existing home screen icon for the same site. The production build serves a versioned app shell over HTTPS. Keep the same origin and browser profile to access your local copy. Close all Daybook windows to finish installing an app update.

- **Startup**. The browser uses a locally stored key to open saved records automatically while the app checks your session. Anyone with access to your browser can view them. Use a personal device with a screen lock. Signing out disables automatic opening. On reconnection the navigation bar briefly shows **Connected**.
- **Coverage**. Setup saves the current week, recent lists, current month transactions, categories, settings and summaries. Visiting additional pages online saves their results. Up to 160 query results are retained. Use **Refresh offline data** before a trip. Totals and summaries reflect their last server response.
- **Editing**. Tasks, calendar entries, groceries, bills and recorded payments, expenses, income, budgets, recipes and planned meals queue locally. Sync a new recipe before scheduling it. Creating or changing a repeating series, account and category management, calendar imports, grocery generation and AI need the server.
- **Sync**. Keep one Daybook tab open. The app retries on reconnect, on reopen, and while open. If your session expires, use online sign-in and enable offline access again via Settings. Conflicts keep your proposed change available for review. Copy any details to keep before choosing **Discard local change**, then edit the latest version.
- **Recovery**. Check Settings for pending changes before clearing site data or changing devices. Unsynced changes can be lost if the device or browser storage is lost. The browser may decline the persistent storage request. After upgrading from a passphrase-protected version, enable offline access again online. If there were unsynced edits in the previous copy, use **Recover unsynced changes** in Settings and supply the old passphrase once to import them.

### Offline verification

Run `npm run build` and `node offline-smoke.mjs` in `frontend` with Chrome installed. Set `DAYBOOK_PYTHON` to a Python executable with the backend dependencies if the default Windows project virtual environment is unavailable. The test starts a local service with a temporary SQLite database, upgrades a populated schema, and exercises offline writes and synchronization. No production credentials are required.

## AI Insights

The AI Insights page writes daily insights on your spending and answers questions in a chat, such as "how much did I spend on groceries this month?", "which month had my highest transport spending?" or "where can I cut back to save?". It also knows your tasks, events, meals and grocery list.

- **Daily insights** are written automatically the first time you open the page and then kept. They are rewritten only when your money records change (or a new month starts), or when you choose **Generate insights**.
- Every total, average and comparison is calculated by Daybook with exact decimals; the model only explains the figures.

| Where | Provider and model | Settings |
| ----- | ------------------ | -------- |
| Your computer | [Ollama](https://ollama.com) with `llama3`; nothing leaves the machine | `ollama pull llama3`; `OLLAMA_URL` (default `http://localhost:11434`, `http://host.docker.internal:11434` in Docker); `OLLAMA_MODEL` |
| Hosted app | [Groq](https://console.groq.com) free plan with `openai/gpt-oss-20b`; figures are sent to Groq to answer | `GROQ_API_KEY`; `GROQ_MODEL` |

`AI_PROVIDER` picks one (`ollama` or `groq`); by default Groq is used when `GROQ_API_KEY` is set. Without a reachable model, the page says so and the rest of Daybook works normally. To fill a local account with realistic records for trying it out, run `python scripts/seed_sample_data.py`.

## Architecture

Daybook is a modular monolith with three parts:

| Layer    | Stack                                                       |
| -------- | ----------------------------------------------------------- |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS                    |
| Backend  | FastAPI, Pydantic, SQLAlchemy 2, Alembic                    |
| Database | PostgreSQL 17 (SQLite is used for tests and offline preview) |

```text
React feature views → typed API client → FastAPI routes
                                           ↓
                       application services → repositories → PostgreSQL
```

- Each backend feature lives in `backend/app/modules/<feature>` (auth, tasks, calendar, groceries, meals, bills, budget, categories, recurrence, dashboard, settings, ai) and is split into routes, services and repositories.
- **Accounts:** every record belongs to one user. Every query filters by owner, and same-owner foreign keys enforce this in the database too. Passwords are hashed with Argon2id. Sessions use HttpOnly cookies with CSRF protection and rate-limited login.
- **Money:** amounts are exact decimals, grouped by currency and never converted between currencies.
- **Schema:** Alembic migrations are the only way the schema is created or changed. The backend runs them on startup.
- **Production:** one container serves both the API (`/api/*`) and the built frontend from the same HTTPS origin.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full design and [DEPLOYMENT.md](DEPLOYMENT.md) for hosting on Render with Neon PostgreSQL.

## Run locally with Docker (recommended)

You need Docker Desktop, or Docker Engine with Compose v2.

```powershell
Copy-Item .env.example .env      # then set POSTGRES_PASSWORD in .env
docker compose up --build -d
```

- App: http://localhost:5173
- API docs: http://localhost:8001/docs

Open the app and choose **Create an account**. Data is stored in a named PostgreSQL volume, so it survives restarts.

## Run on the host (development)

You need Python 3.12+, Node.js 22.12+ and PostgreSQL 17. You can start only the database with `docker compose up -d db`.

Backend (from `backend/`):

```powershell
python -m venv ..\.venv
..\.venv\Scripts\python.exe -m pip install -r requirements.txt
$env:POSTGRES_HOST='localhost'; $env:POSTGRES_PORT='5432'; $env:POSTGRES_DB='daybook'
$env:POSTGRES_USER='daybook'; $env:POSTGRES_PASSWORD='<from .env>'
$env:SESSION_COOKIE_SECURE='false'
..\.venv\Scripts\python.exe -m alembic upgrade head
..\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

To skip PostgreSQL, set `$env:DATABASE_URL='sqlite:///./daybook.db'` instead of the `POSTGRES_*` variables.

Frontend (from `frontend/`):

```powershell
npm ci
npm run dev
```

Open http://127.0.0.1:5173. Vite forwards `/api` requests to the backend on port 8000.

## Tests and checks

```powershell
# backend/
..\.venv\Scripts\python.exe -m pytest -q
..\.venv\Scripts\python.exe -m ruff check app tests migrations

# frontend/
npm run typecheck
npm run lint
npm test
```

See [VERIFICATION.md](VERIFICATION.md) for PostgreSQL test runs and production smoke checks.

## More documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): module boundaries, ownership and data model
- [DEPLOYMENT.md](DEPLOYMENT.md): production deployment and configuration
- [VERIFICATION.md](VERIFICATION.md): verification steps
- [ROADMAP.md](ROADMAP.md): planned work
