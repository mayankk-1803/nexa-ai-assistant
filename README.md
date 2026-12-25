# NEXA • single-owner local backend

Node 24, TypeScript, Express 5, Prisma, PostgreSQL 17, Redis 7 and BullMQ. Docker Desktop runs infrastructure. The host runs the API and reminder worker together. No frontend or Telegram.

## Start

From PowerShell in this directory, on a fresh checkout only, run `node setup.mjs`. It refuses to overwrite .env. It generates independent database and owner secrets. This workspace already has them. Then run

```powershell
npm.cmd ci
docker compose up -d --wait postgres redis
npm.cmd run migrate
npm.cmd run build
npm.cmd start
```

Check http://127.0.0.1:3100/health. Use `npm.cmd run dev` for watch mode. Stop the API with Ctrl+C. `docker compose down` preserves volumes. Rotating POSTGRES_PASSWORD requires changing the database role too. Back up the nexa database before upgrades. Keep .env private and out of version control.

In pgAdmin refresh Servers → NEXA Local → Databases → nexa → Schemas → public → Tables. On a password prompt use POSTGRES_PASSWORD from .env. Host 127.0.0.1, port 5433, user and maintenance database nexa. pgadmin.json is for importing on a new machine only.

## Postman and testing

Run `npm.cmd test` for isolated validation and mocked adapter tests. With NEXA running, use `npm.cmd run postman` and `node test/inbox.mjs`. These create and remove real temporary records on the local instance. The runner injects the owner secret from .env. To run interactively, import postman.json and define ownerKey in a private local environment. Run the whole collection in order. Do not sync secrets. If changing PORT also update the collection base variable.

## REST API

Prefix http://127.0.0.1:3100/api/v1. JSON requests up to 64 KB. POST /login with {"key":"<OWNER_KEY from .env>"} returns token and expires. For every other operation use Authorization: Bearer <token>. Sessions expire after one hour. POST /logout revokes the current session. Only one owner is supported. All their sessions share data.

| Collection | POST and PUT fields |
|---|---|
| /tasks | title, optional done (defaults false), optional dueAt |
| /notes | title, body |
| /reminders | title, dueAt, optional recurrence |
| /expenses | title, amountMinor (positive integer), category, optional currency (three uppercase letters, INR by default) |

POST creates (201). GET lists newest first, 50 per page with ?skip=50 for the second page. GET /tasks/{id} reads one. PUT /tasks/{id} replaces all editable fields. DELETE /tasks/{id} requires X-Confirm equal to that UUID and returns 204. The same routes work on all collections. Use timestamps with offsets, e.g. 2027-01-05T09:00:00+05:30. ₹125.50 is 12550 paise. GET /inbox returns the last 100 triggered reminders. The worker scans PostgreSQL every 15 seconds and catches overdue reminders after restart. Replacing a reminder re-arms it. Task deadlines alone do not trigger reminders.

### Commands and integrations

POST /commands with {"text":"Kal subah 9 baje dentist ki yaad dilana"} or POST /voice with raw audio/wav, audio/mpeg or audio/ogg up to 8 MB. Gemini receives that input. Default interpretation zone is Asia/Kolkata. No transcript is stored separately. Set GEMINI_API_KEY and an available GEMINI_MODEL in .env and restart. Check your provider's free quota and data handling before using sensitive input. No paid plan is required for local CRUD.

Questions sent to /commands or /voice return 200 with a local answer. See the [query API and Postman examples](API.md). Gemini receives the current instruction and schema. NEXA uses Prisma to retrieve records and formats the answer locally.

#### Conversational memory

Reuse the same Bearer token across turns. Try “How much did I spend this month?”, “Usme se Food par kitna kharch hua?” and “इसकी तुलना पिछले महीने से करो।” The last question compares this month's Food spending with last month's. Redis stores one validated query per session. The API sends no past turns, database results or calculated totals to Gemini. The current text or audio still goes to the provider, so keep credentials out of prompts.

Set MEMORY_TTL_SECONDS in .env and restart to change the default 1800 seconds (allowed 1–86400). Each successful read refreshes the timer, capped by the session's remaining lifetime. Authentication still lasts one hour. DELETE /api/v1/memory clears just this login's context. Logout also clears it. Redis uses the same local host and port as BullMQ with its own client and key prefix. Redis persistence may retain historical bytes in append-only files or backups after logical expiry. Protect the local volume.

Run `npm.cmd run postman -- --memory` or run **Conversational Memory** in Postman with a private ownerKey. This uses two test sessions. Simple English and Hindi pronoun comparisons are resolved locally so a missing topic cannot become an unrelated query. Other requests use Gemini. With the API running, `node_modules\.bin\tsx.cmd test/session-memory.ts` verifies the configured Redis TTL, clearing, logout and expired sessions without provider calls. The database test below also checks contextual expense comparisons, actual key expiration and unchanged PostgreSQL snapshots.

POST /actions accepts a structured write without Gemini. For example {"kind":"notes","title":"Shopping","body":"Buy rice"}. Write proposals return 202 with id, expires and payload. Review the exact payload, including destinations and times. To approve, POST /actions/{id}/confirm with {"confirm":true} using the same session within five minutes. To reject, let it expire. Local record changes and their approval are committed together. External actions consume approval before execution. If execution fails, check the target before creating another proposal. Direct CRUD writes are immediate.

#### Record management and recurring reminders

On upgrade stop the API before running `npm.cmd run migrate` and `npm.cmd run build` so Windows can replace the Prisma DLL. Migration 002_management adds record versions, schedule fields and an audit trigger without deleting previous records. Existing reminders remain one-time. No new environment variables are required.

Ask “Show my pending tasks”, then “Complete the second task from that list”. Redis holds up to 50 ordered ID and version pairs alongside the active filters. Check the returned before and after values. A changed target requires a fresh preview. Use GET /audit/{recordId} for local history. See [record editing and recurrence](API.md#record-management).

The BullMQ due scanner advances one PostgreSQL row per recurring series. The local inbox shows the latest delivery per active series. The audit log records individual deliveries. Cancelling a series deletes its row. There are no separate future jobs to clean up.

Run `npm.cmd run postman -- --records` or select **Intelligent Record Management** in Postman. Use a private ownerKey and run the folder in order. It calls Gemini five times and creates and removes temporary fixtures. Run `node_modules\.bin\tsx.cmd test/management-db.ts` on a quiet local test instance for concurrent approval, expiration, record identity, edit and worker checks. Reserve January 12, 2093 and April 3, 2094 for test task deadlines. Keep the worker running for the delivery and cancellation checks. The tests remove temporary entries, but audit metadata remains.

Run `npm.cmd run postman -- --queries` for live reads and `npm.cmd run postman -- --gemini` for live write tests. Each suite uses four Gemini calls. The default Postman run excludes both. On a quiet local test database run `node_modules\.bin\tsx.cmd test/query-db.ts` to verify fixed INR totals and read-only behavior with stubbed Gemini responses. This inserts temporary records dated June 2091 and removes them in a finally block. Avoid concurrent changes during the snapshot check.

| Additional kind | Fields | Operation |
|---|---|---|
| email | to, subject, body | Send plain text via Gmail |
| folder | title | Create a Drive folder |
| spreadsheet | title | Create a blank Google spreadsheet |
| event | title, start, end | Insert primary calendar event |
| drive | title, body | Upload text file |
| sheet | spreadsheetId, values (array of strings) | Append RAW cells to first sheet |
| workflow | body | POST id and body to configured n8n webhook |

For a Google OAuth Web application client register exactly `http://127.0.0.1:3100/api/v1/oauth/google/callback`. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env. GOOGLE_REDIRECT_URI defaults to that callback on PORT. Leave GOOGLE_REFRESH_TOKEN empty for browser authorization. Restart NEXA and send an authenticated POST /api/v1/oauth/google/start with `{"scopes":["drive.file"]}`. Allowed scopes are gmail.send, calendar.events, drive.file and spreadsheets. Request only what you use. Open the private, single-use URL in the same computer's browser and approve within ten minutes. The callback uses PKCE and verifies the original session and browser. The refresh token is encrypted in .google-oauth.local using the existing OWNER_KEY and Google client ID. Protect this file and .env. To reconnect, revoke the old grant and securely archive the token file first. A manually configured GOOGLE_REFRESH_TOKEN remains supported instead.

Optional local n8n setup uses `docker compose --profile automation up -d n8n`. Open http://127.0.0.1:5678, initialize the owner, and create a POST Webhook with path nexa, Header Auth using X-Nexa-Token and a random secret matching N8N_TOKEN. Connect the desired nodes, publish, and set N8N_WEBHOOK_URL=http://127.0.0.1:5678/webhook/nexa. Treat request body.body as untrusted text and deduplicate by body.id. Restart NEXA after .env changes. No external actions run on installation.

See [Workspace testing](API.md#google-workspace-previews) for the preview-only Postman folder, self-addressed email, token status and explicit confirmation procedure. Run `npm.cmd run postman -- --workspace` to test previews without executing Google writes.

### Errors and operations

400 invalid input, 401 unauthorized, 404 missing entry, 409 unavailable approval, 413 oversized request, 422 unclear command, 428 missing delete confirmation, 429 rate limit, 502 provider failure, 503 missing configuration or queue unavailable. Logs contain routes and statuses. Routes call controllers, Zod validates inputs, services isolate providers, repositories handle persistence and middleware manages sessions and errors.

Keep ports loopback-only on a trusted computer. Redis has no password and the initial Docker database role has administrative privileges. Before deploying beyond local use, separate migration and runtime roles, isolate Redis, configure TLS and secret storage, verify backup restoration, monitor queue health and test provider credentials. Development-only Newman dependencies have audit findings. Use only this trusted collection. Pin reviewed container digests before deployment.
