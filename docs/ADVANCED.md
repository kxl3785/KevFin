# KevFin — advanced guide

The [main README](../README.md) covers installing the desktop app. This page is for
everything else: running KevFin on a home server, other platforms, how the pieces
work, and developing it.

> ⚠️ **KevFin has no login screen.** Keep it on your home network or behind
> something like Tailscale — **don't expose it directly to the internet.**

## Run on a NAS or home server (Docker)

These steps are for a Synology NAS; other Docker hosts work the same way with
`docker compose`. The fastest way onto a NAS is to **pull the pre-built image** — no terminal, no
building on the box. (Each `v*` release publishes a multi-arch image to
`ghcr.io/kxl3785/kevfin` via [`publish-image.yml`](../.github/workflows/publish-image.yml).)

1. In **File Station**, open the `docker` shared folder, create a folder `kevfin`,
   and inside it a `data` folder.
2. **Container Manager → Project → Create.** For *Source*, choose
   **"Create docker-compose.yml"** and paste this:

   ```yaml
   services:
     kevfin:
       image: ghcr.io/kxl3785/kevfin:latest
       container_name: kevfin
       restart: unless-stopped
       ports:
         - "3001:3001"
       volumes:
         - /volume1/docker/kevfin/data:/app/data
       environment:
         - NODE_ENV=production
         - DB_PATH=/app/data/kevfin.db
         - KEVFIN_ENV_PATH=/app/data/kevfin.env
   ```

   (This is [`docker-compose.synology.yml`](../docker-compose.synology.yml), which
   has the same content plus commented-out lines for the optional API keys.)
3. Set the project path to `/volume1/docker/kevfin`, then **Next → Done**.
4. Browse to **`http://<nas-ip>:3001`** and link your accounts from the in-app
   **⚙ Setup** hub. All your keys (Plaid, SimpleFIN, Zillow, the Claude assistant
   token) can be entered there — they're saved to the volume and survive updates.

> ⚠️ KevFin has **no auth layer.** Reach it over your LAN or **Tailscale** only —
> do not port-forward `3001` to the public internet.

**Updating:** Container Manager → your project → **Build/Pull** (re-pulls
`:latest`). Your database in `data/` is never touched.

### Other deployment options

KevFin is also packaged as a desktop app ([DESKTOP.md](../DESKTOP.md)). To **build
from source on the NAS** instead of pulling (e.g. via a Portainer Git stack, the
owner's own GitOps setup), see [DEPLOY-SYNOLOGY.md](../DEPLOY-SYNOLOGY.md); for the
generic Docker / tarball walkthrough see [DEPLOY.md](../DEPLOY.md).

## Intel Mac or Linux

The ready-made download is for Apple-silicon Macs and Windows. On an Intel Mac or
Linux you can either:

- run the Docker image with [Docker Desktop](https://www.docker.com/products/docker-desktop/)
  using the same `docker-compose` file as the NAS setup above (change the volume
  path to a folder on your computer), then open `http://localhost:3001`; or
- run it from source (see [For developers](#for-developers)).

## Features in detail

- **Net worth** — daily history points, ~5-year backfill (cash/credit from
  transactions, brokerage from holdings × historical prices, real estate from a
  Zestimate history or the Zillow Home Value Index), index comparison, and drag
  across the chart to measure the change between two dates. The
  backfill also runs itself when history is missing or gap-ridden — a first run,
  or days the server was off — so the chart fills in without being asked.
- **Accounts** — connect institutions via [SimpleFIN](https://www.simplefin.org/) or
  [Plaid](https://plaid.com/); rename, recategorize (drag & drop), and hide accounts.
- **Real estate** — track properties with an amortized mortgage estimator so equity
  reflects paydown to date. Current value comes from a Zillow provider, and the
  historical trend is drawn from the ZIP-level [Zillow Home Value
  Index](https://www.zillow.com/research/data/) (ZHVI). For a sharper, home-specific
  curve you can paste that property's own Zestimate history from Zillow — open the
  home on Zillow, switch its Home-value chart to **Table view**, and paste it into
  the property's **Value history** panel (the property's **···** menu). Those
  points override ZHVI for that home. Each home's growth rate comes from its own
  5-year value history, and **Carrying costs** opens a yearly statement: what you
  pay (principal, interest, tax, insurance, HOA, less any rent) and what you keep
  (principal paid down plus appreciation).
- **Investments** — fund look-through to asset class / sector / region / individual
  stock and bond credit quality, with manual asset-class overrides and your own
  description of untickered holdings (a 401(k) trust = "VTI 60, BND 40").
  Holdings come from the fund company (Vanguard, SPDR) or the fund's SEC N-PORT
  filing; stock/bond/cash splits, sectors and fees from Yahoo, with SEC company
  records and shareholder reports filling the gaps. Feeder funds are followed to
  their master fund, and Berkshire Hathaway to the listed stocks it owns; a stock
  held several ways is one row in **What you own**. Also: allocation against your
  own targets or a risk profile with a rebalancing worksheet, a **Fund fees** card
  (each fund opens onto the accounts holding it), **Where your investments sit**
  (asset location by account tax type) and **Bond quality** (each grade opens onto
  the funds behind it). Results are stored, so the tab opens fast. Only tickers and public
  security identifiers are sent — never balances or positions.
- **Budget** — auto-categorized spending vs. targets, an all-transactions view,
  automatic recurring-bill detection (**Recurring**), **Quick review** (one click files a shop's
  charges and makes a rule), organised rules under **Categories & rules**, and a
  **Cash flow** tab with a month-by-month trend and a Sankey breakdown of
  income → categories → savings (**Where it goes**).
- **Forecast** — Monte Carlo retirement model seeded from your real tax buckets
  (taxable / pre-tax / Roth / HSA / college) and spending: life events pinned on
  the timeline, named scenarios (switcher by the title) compared on the chart,
  plan-versus-actual tracking against a pinned baseline, a tax picture, and a replay
  through past US markets.
- **AI assistant** — ask questions about your finances in plain English
  (see [below](#how-the-ai-assistant-works)).
- **Encrypted snapshot export** — share a read-only, password-protected copy of
  your dashboard as a single offline HTML file (see [below](#sharing--data-control)).
- **Backups & data control** — download, restore, or wipe your database, and run a
  one-click full sync, all from the in-app **Setup** hub (see [below](#sharing--data-control)).
- **Privacy mode** — one click masks every dollar figure on screen.
- **Works on your phone** — the layout is fully responsive, so the dashboard, budget,
  charts, and Sankey are usable from a phone over your LAN or Tailscale.

## Sharing & data control

Everything operational lives behind the **gear icon (Setup)** in the top bar:
sync status, automation, backups, and the snapshot export. There are two distinct
ways to get your data out — one to *share*, one to *keep*:

### Encrypted snapshot export (to share)
Produces a single **password-protected HTML file** capturing all current data —
net worth, accounts, allocation, performance, and budget — frozen at that moment.

- **Self-contained & offline.** The file embeds its own viewer; the recipient just
  opens it in any browser and types the password. No server, no KevFin install.
- **Encrypted client-side.** The payload is AES-256-GCM encrypted with a key derived
  from your password via PBKDF2 (600k iterations). The password is used once to
  encrypt and is never stored; the data is unreadable without it.
- **Optional expiry.** Set a date after which the viewer refuses to render. This is a
  *courtesy* limit (enforced only by the viewer, not cryptographically) — fine for a
  spouse or advisor, not a defense against a determined adversary.

Great for handing someone a point-in-time read-only view without giving them access
to the live app.

### Backups (to keep)
A backup is the **live SQLite database**, for migration or disaster recovery —
different from the read-only snapshot above.

- **Download backup** — a consistent full copy of `kevfin.db`.
- **Restore from backup** — upload a `.db`; it's validated, and your current database
  is automatically copied aside first as a safety net before the swap.
- **Erase all data** — a full reset that empties every user table (API keys in
  `server/.env` are untouched).

### Sync
The Setup hub shows when your accounts and real estate were last synced and offers a
one-click **Sync now** that pulls fresh balances from every linked institution
(SimpleFIN + Plaid) and refreshes property values (Zillow), then records a net-worth
point. A daily midnight net-worth history point is also recorded automatically (set
`DAILY_SNAPSHOT=false` to turn it off).

## How the AI assistant works

The built-in assistant **does not use a paid API key.** It runs your **locally
installed [Claude Code](https://claude.com/claude-code)** in headless mode, on
whatever Claude login exists on that machine, so it draws on your own Claude
subscription, on your own computer. No credentials are stored in this repo, and
nothing routes to anyone else's account.

Where KevFin looks for the `claude` binary (`server/src/services/assistant.ts`):
1. `CLAUDE_BIN` in the keys file (`server/.env`, or the file set by `KEVFIN_ENV_PATH`)
2. a `claude` on your `PATH`
3. the binary bundled in the macOS Claude desktop app

If none is found, the assistant is simply disabled; the rest of the app works.

Every run is sandboxed: chat and document import may only **read** files inside
their own private temporary folder, the quarterly-report run gets no tools at all,
shell / write / web tools are denied, your own MCP servers are ignored, and runs
are killed on timeout or when you close the request.

**What the model sees.** Claude runs at Anthropic, so using the assistant sends
data off your machine, through your own Claude account. For a chat question that
is: your question and the conversation, a compact summary of balances, holdings
and budget, and the contents of any data file it opens to answer (transactions,
accounts, allocation, net-worth history, forecast inputs). Document import sends
the document you chose. The quarterly report sends summary figures only, no
transactions.

Before any of it is written out, `server/src/util/privacyScrub.ts` trims what the
model has no use for: a property's street address is replaced by its town and
state, and email addresses, phone numbers and runs of nine or more digits in any
text (account names, transaction descriptions, memos) are masked. Provider
tokens, API keys and the database file are never part of what it is given. People's
names in transactions are not removed; there is no reliable way to tell a person
from a shop. What Anthropic retains is governed by the privacy settings of your
Claude account, not by KevFin.

**Turning it off.** Setup → **AI assistant** is a master switch. While it is off
the server refuses chat and document import and builds the quarterly report
without Claude's commentary, so nothing is sent. To ship an installation with it
off, set `KEVFIN_ASSISTANT=off`; once the switch is used in the app, the saved
choice wins.

## For developers

### Architecture

```
client/   React + Vite single-page app (dashboard, charts, budget, forecast)
server/   Express + TypeScript API, SQLite (better-sqlite3), daily cron history points
data/     SQLite database + backups (git-ignored — never committed)
```

- **Server** (port `3001`) exposes a `/api/*` REST surface and, in production,
  serves the built client from the same port.
- **Client** (Vite dev server, port `5173`) proxies `/api` to the server in dev.
- **Storage** is a single SQLite file. Account data is fetched from providers at
  most ~once per day and cached in the DB, so the app is fast and offline-tolerant.

### Getting started (development)

Requires Node 20+.

```bash
# 1. Install dependencies
npm install --prefix server
npm install --prefix client

# 2. Configure the server
cp server/.env.example server/.env   # then fill in keys as needed (all optional to start)

# 3. Run both halves (two terminals)
npm run dev --prefix server          # http://localhost:3001
npm run dev --prefix client          # http://localhost:5173
```

Open http://localhost:5173 and connect an institution, or seed the demo data below
to explore with fictional numbers first.

### Environment variables

All are optional — KevFin runs without any keys; you just won't have live data for
the corresponding feature until they're set. Institutions themselves are linked from
the dashboard (a SimpleFIN setup token or the Plaid Link flow); the Plaid app
credentials below only need to be set if you use Plaid-linked institutions.

| Variable | Purpose |
| --- | --- |
| `PORT` | Server port (default `3001`). |
| `OPENWEBNINJA_KEY` | [OpenWeb Ninja](https://www.openwebninja.com) API key for property values (tried first). |
| `APILLOW_KEY` | [APILLOW](https://apillow.co) API key — fallback for property values when OpenWeb Ninja is unset or over its plan limit. |
| `SEC_CONTACT_EMAIL` | Contact email KevFin declares to SEC EDGAR when fetching fund holdings (country/stock look-through). SEC rejects anonymous tools; without it no SEC requests are made. Also settable in the app (Setup → SEC contact email). |
| `SEC_EDGAR_UA` | Advanced: override the whole SEC User-Agent (`Name email`). |
| `OPENFIGI_API_KEY` | Optional [OpenFIGI](https://www.openfigi.com/api) key. KevFin maps the CUSIPs in SEC fund filings to tickers through OpenFIGI in the background; a key only raises the rate limit. |
| `PLAID_CLIENT_ID` / `PLAID_SECRET` / `PLAID_ENV` | Plaid credentials (only needed for Plaid-linked institutions). |
| `CLAUDE_BIN` | Override path to the Claude Code binary (only if auto-detection fails). |
| `DB_PATH` | Override the SQLite path (e.g. a Docker volume mount). |
| `DAILY_SNAPSHOT` | Set `false` to disable the automatic midnight net-worth history point. |

### Demo data

To explore the app — or retake the README screenshots — without touching any real
data, seed a throwaway database. The seeder **refuses to run unless `DB_PATH` is set**,
so it can never overwrite `data/kevfin.db`:

```bash
cd server
DB_PATH="$PWD/../data/demo.db" npx tsx scripts/seed-demo.ts
DB_PATH="$PWD/../data/demo.db" npm run dev          # server on the demo DB
# in client/, point the proxy at it if your real server is also running:
API_PROXY=http://localhost:3001 npm run dev --prefix ../client
```

Everything it creates — institutions, balances, holdings, transactions, the property,
and ~5 years of history — is fictional.
