# Creekview Inventory

Web app for counting inventory and tracking orders at Creekview Veterinary Hospital.
It replaces the Google Sheets workbook and keeps the same rules:

- **ORDER** when On Hand is at or below the Reorder Point
- **Order Qty** = Par Level − On Hand
- Counts older than 30 days are flagged as needing a recount

## What it does

| Who | Can do |
|---|---|
| **Staff** (own login) | Count items, mark items as ordered, receive deliveries, flag/clear backorders, view order + count history, print/export |
| **Admin** (own login) | Everything staff can, plus cancel orders, add/edit/archive items, set reorder/par levels, vendors, areas, manage users, view the audit log |

Everything is stamped with the user name and time: counts, orders, deliveries,
backorder flags, item/level edits, user changes, sign-ins and exports.

## Run it locally

```bash
npm install
npm start
```

Open http://localhost:3000. On first run the console prints a one-time admin
password (or set `ADMIN_PASSWORD` yourself). You are forced to change it at first login.
The 639 items from the 2026 spreadsheet are imported automatically from `seed/items.json`.

## Deploy (AWS Lightsail / EC2 with Docker)

1. Create a small Linux instance (1 GB RAM is plenty), open ports 80 and 443, install Docker.
2. Point a DNS name (e.g. `inventory.example.com`) at the instance's static IP.
3. Clone this repo on the instance, create `.env` containing `DOMAIN=inventory.example.com`, then:

```bash
docker compose up -d --build
```

```bash
docker compose logs app
```

The second command shows the one-time admin password. Caddy obtains and renews the HTTPS certificate automatically.

**Backups:** all data is one SQLite file in the `inventory-data` volume (`/data/inventory.db`).
Snapshot the instance disk daily (Lightsail has automatic snapshots) or copy that file off the box.

## Settings (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `DATA_DIR` | `./data` | Where the database lives |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | `admin` / random | First admin account (first run only) |
| `SESSION_HOURS` | `12` | How long a login lasts without activity |
| `NODE_ENV=production` | – | Requires HTTPS for login cookies (set in the Docker image) |

## Security notes

- Passwords are hashed with bcrypt; temporary passwords must be changed at first login.
- Sign-in is locked for 15 minutes after 8 wrong attempts.
- Sessions are HTTP-only, same-site cookies; deactivating a user signs them out immediately.
- Admin-only actions are enforced on the server, not just hidden in the UI.
- Nothing is hard-deleted: items are archived, orders are cancelled, history is kept.

## Project layout

```
src/server.js   API + auth          public/     front end (no build step)
src/db.js       schema + first run  seed/       items imported from the spreadsheet
```
