# NEXA command API

Use the same owner session for questions and writes. In Postman import postman.json, set ownerKey in a private environment and run the AI Queries folder in order. To send individual requests, POST /api/v1/login with {"key":"{{ownerKey}}"} and use the returned token as a Bearer token.

```http
POST http://127.0.0.1:3100/api/v1/commands
Authorization: Bearer {{token}}
Content-Type: application/json

{"text":"How much did I spend today?"}
```

Submit one question or instruction (1–4000 characters). Gemini classifies the input. The server validates the result against strict schemas. Only the local Prisma repository chooses fields, filters and aggregations. Retrieved data stays on the server until returned to the authenticated owner. Avoid including secrets in the question.

## Questions

HTTP 200 returns the interpreted filters and a response in English, Hindi or Hinglish. Example with no matching records on June 10, 2091:

```json
{
  "type": "query",
  "query": {"kind":"query","resource":"expenses","language":"en","period":"today"},
  "timeZone": "Asia/Kolkata",
  "range": {"gte":"2091-06-09T18:30:00.000Z","lt":"2091-06-10T18:30:00.000Z"},
  "message": "No matching records found.",
  "currency": "INR",
  "totalMinor": 0,
  "count": 0,
  "categories": [],
  "items": [],
  "hasMore": false
}
```

| Question | Operation |
|---|---|
| Show my pending tasks | Filter done=false |
| मेरे पूरे हो चुके काम दिखाओ | Filter done=true |
| Mere notes mein budget khojo | Literal case-insensitive phrase in title or body |
| Show my upcoming reminders | Due at or after current time, nearest first |
| Show overdue reminders | Due before now, including delivered reminders |
| Aaj maine kitna kharch kiya? | Current IST day |
| इस हफ्ते खाने पर कितना खर्च किया? | Current week, named category |
| Show spending by category this month | Current calendar month, grouped by category |
| Show expenses from 1 June 2026 through 10 June 2026 | Inclusive local dates |

Weeks start Monday. Periods include today, yesterday, tomorrow, week, lastWeek, month, lastMonth, all and explicit from/to dates. An unrestricted range is null. Dates filter task and reminder deadlines or note and expense creation timestamps. Undated tasks are excluded when date-filtered. There is no separate transaction date or reminder completion flag. Category filters match a stored label case-insensitively. Synonyms and translations may differ.

Expense totals use all matching INR rows, without currency conversion. Divide totalMinor and category amountMinor by 100 for rupees. Items contain at most 50 records. When hasMore is true, narrow the date range. List answers mention up to five titles. Empty searches return 200 with an empty list. Questions create no proposal.

## Follow-ups and comparisons

Send each row as a separate POST /api/v1/commands request with the same Bearer token. No conversation ID or history is accepted from the client.

| JSON body | Effect |
|---|---|
| `{"text":"Show my expenses for June 10, 2091"}` | Sets the topic and IST date |
| `{"text":"Usme se Food par kitna kharch hua?"}` | Keeps that date and selects Food |
| `{"text":"इसकी तुलना 9 जून 2091 से करो।"}` | Compares the same category on the two dates |

Example response excerpt using the integration fixtures

```json
{
  "type":"query",
  "query":{"kind":"query","resource":"expenses","language":"hi","category":"Food",
    "period":{"from":"2091-06-10","to":"2091-06-10"},
    "compareTo":{"from":"2091-06-09","to":"2091-06-09"}},
  "currency":"INR",
  "totalMinor":10250,
  "comparison":{
    "range":{"gte":"2091-06-08T18:30:00.000Z","lt":"2091-06-09T18:30:00.000Z"},
    "totalMinor":999,
    "differenceMinor":9251
  }
}
```

The signed difference is the selected total minus the comparison total in paise. Both use one repeatable-read PostgreSQL transaction with identical category and INR filters. Items and category details refer to the selected period. Both periods must be bounded and distinct. Relative periods are evaluated at each turn in India time.

A standalone question replaces the active topic. Follow-ups can change a period, category, task or reminder status, or note keyword. A period change drops the old comparison unless a new comparison is supplied. A new category can retain both periods. Memory holds one query, without chat transcripts, result lists or monetary totals. Only short word-like search filters are eligible. Unsupported filters that cannot be retained clear the frame. Write proposals and approvals never enter conversational memory.

Use **DELETE /api/v1/memory** with your Bearer token and no body. Success returns 204 even if already empty. This leaves entries, pending approvals and the login intact. POST /api/v1/logout revokes the login and clears its memory. The idle timeout defaults to 30 minutes and cannot exceed the session lifetime. A missing or incompatible topic returns 422 for a dependent question. Restate the complete question. An expired login returns 401. Concurrent changes can return 409. Send turns sequentially. If Redis is unavailable, memory operations can return 503. Logout revokes the database session before attempting Redis cleanup.

Chat messages cannot approve a proposed write. Use only the confirmation endpoint below.

## Record management

Use the existing authenticated POST /api/v1/commands endpoint. Examples below are separate text values. Each modification targets one record.

| Instruction | Result after confirmation |
|---|---|
| Complete the second task from that list | Sets done=true on the displayed record |
| Task ID {uuid} ko reopen karo | Sets done=false |
| Change expense titled Taxi to ₹125.50, category Travel and description Airport ride | Stores 12550 paise, category and title |
| Append “Call supplier” to the note titled Orders | Adds a newline and the text |
| Replace the content of note Orders with “All received” | Replaces body |
| रिमाइंडर दवा का समय 12 जनवरी 2030 सुबह 9 बजे कर दो। | Reschedules in India time |
| Cancel the recurring reminder with ID {uuid} | Removes the entire series |
| Delete task titled Buy milk | Deletes one matching task |

Use actual UUIDs in place of placeholders. Personal records are shared by this installation's single owner. Selection memory and proposals are scoped to one login. No client-supplied owner or session selector is accepted.

POST /api/v1/actions also supports structured previews without Gemini. For example

```json
{"kind":"modify","resource":"tasks","selector":{"position":2},"operation":"update","changes":{"done":true}}
```

Selectors accept an exact id alone, a one-based position alone, or a combination of title, keyword, period, done (tasks only) and category (expenses only). Title and category use case-insensitive equality. Keywords search titles and note bodies literally. Dates filter deadlines for tasks and reminders, creation dates otherwise. Positions refer to the last AI query response in that session, including its original order. A normal GET does not set this context.

Changes accept title, done, dueAt, amountMinor, category, body, append or recurrence where appropriate. Expense amount edits require INR. Use operation delete and omit changes to remove a record. No match returns 404. Several matches return 422 with type clarification and up to five candidates. Submit a new instruction with an exact ID. NEXA creates no approval for an ambiguous match.

Example 202 response, abbreviated

```json
{
  "id":"<proposal UUID>",
  "expires":"2030-01-01T09:05:00.000Z",
  "payload":{
    "kind":"modify","operation":"update","recordId":"<task UUID>","version":1,
    "before":{"kind":"tasks","title":"Buy milk","done":false},
    "after":{"kind":"tasks","title":"Buy milk","done":true}
  }
}
```

Deletion previews have after=null. Confirm the proposal ID, not the record ID. A concurrent edit, delivery or deletion invalidates the version. Refresh the list after a change. GET /api/v1/audit/{recordId} returns the latest 100 audit events, newest first. The PostgreSQL trigger logs record ID, resource, timestamp, version and action (create, update, complete, reopen, reschedule, deliver, cancel or delete). No contents are retained in the audit. History starts at migration and remains available after deletion.

### Recurrence

Example POST /api/v1/actions body for a Monday, Wednesday and Friday series

```json
{"kind":"reminders","title":"Exercise","dueAt":"2030-01-07T07:00:00+05:30","recurrence":{"weekdays":[1,3,5]}}
```

Omit recurrence for one-time reminders. Other values are "daily", "weekly" and "monthly". Weekdays use Monday=1 through Sunday=7. The first custom occurrence is on or after dueAt. A monthly reminder for the 31st uses the last day of shorter months and returns to the 31st when possible. All schedules use Asia/Kolkata wall time.

Duplicate active series with the same normalized title, schedule and IST time return 409. To reschedule, update dueAt and optionally recurrence. A direct PUT replaces the entire record, so include recurrence to retain it. A worker scan every 15 seconds marks delivery in notifiedAt and advances dueAt. Missed occurrences during downtime produce one catch-up delivery. Cancellation removes the row and prevents further deliveries. No external notification is sent.

## Writes and errors

A write such as {"text":"Create a task to buy milk"} returns 202 with id, payload and expires. Review the payload before POST /api/v1/actions/{id}/confirm with {"confirm":true} within five minutes under the same session. Success returns 200. Used or expired proposals return 409.

| HTTP | Meaning |
|---|---|
| 400 | Invalid input |
| 401 | Missing or expired NEXA login |
| 404 | No matching record |
| 409 | Stale target, unavailable confirmation, conflicting memory or duplicate series |
| 422 | Ambiguous or unsupported request, or unrecognized model output. Specify one resource and filter. |
| 429 | Gemini quota or request limit reached. Wait before retrying. |
| 502 | Provider rejected the request |
| 503 | Missing configuration, rejected provider credentials, unavailable model, network timeout or provider outage. Check the sanitized error message. |

## Google Workspace previews

The local base URL is `http://127.0.0.1:3100/api/v1`. A NEXA session authorizes requests to the local server. The server alone uses Google tokens. Use Postman's private local variables. Never share the login response, access tokens, resolved email address or approval URLs.

### Preview-only collection run

1. Import postman.json. Set the private environment variable `ownerKey` from OWNER_KEY in .env. Keep the collection base at `http://127.0.0.1:3100`.
2. Run the **Google Workspace** folder in order or use `npm.cmd run postman -- --workspace`. It checks unauthenticated access, logs in, refreshes Google access, checks scopes, previews each operation twice (structured and Gemini), then logs out. It has no external confirmation requests. It uses four live Gemini calls. Running the folder never sends mail or creates Google records.
3. Inspect the 202 responses. These are temporary local PostgreSQL proposals. Logging out prevents confirming them. If quota is limited, use the individual structured previews instead.

### Manual testing and separate approval

1. POST `http://127.0.0.1:3100/api/v1/login` with `Content-Type: application/json` and `{"key":"{{ownerKey}}"}`. Save the returned NEXA token privately as `workspaceToken` for individual requests. Do not enter the Google key, client secret or refresh token.
2. For every request below set `Authorization: Bearer {{workspaceToken}}` and for JSON set `Content-Type: application/json`. In Postman's Bearer Token field use only `{{workspaceToken}}`.
3. GET `http://127.0.0.1:3100/api/v1/google/status` with no body. The API obtains fresh access from the stored refresh token. A 200 includes connected, expiresInSeconds and scopes. This verifies authorization only. Individual API enablement, account restrictions and write permissions can still affect a live operation.
4. Pick one request below. Use POST `http://127.0.0.1:3100/api/v1/actions` for structured requests or POST `http://127.0.0.1:3100/api/v1/commands` for Gemini. Each request creates a distinct preview, even if the action is identical. Do not approve both copies.
5. Review the returned id, expires and payload. Stop here for a dry run. Only if you explicitly want to perform that specific write, send POST `http://127.0.0.1:3100/api/v1/actions/{{proposalId}}/confirm` with the selected proposal ID, same login and `{"confirm":true}` within five minutes. This immediately performs the real Google operation. A successful response includes accepted and the provider ID when available. A consumed, expired or wrong-session proposal returns 409. Check Google before retrying any provider failure. Proposals are single use.
6. POST `http://127.0.0.1:3100/api/v1/logout` with the same token and no body to end the session.

### Request bodies

The first body under each operation is for /actions. The second is the equivalent /commands input. The event is a sample 30-minute slot on the primary calendar at 10 AM IST on 7 January 2030 with no guests. The folder and blank spreadsheet are independent and both are created in My Drive's root. The spreadsheet does not populate or export expenses. Gmail's me alias looks up the connected account via Drive about.user.emailAddress at preview time. Check the resolved address before approving. There is no Gmail draft creation.

#### Gmail self-test

```json
{
  "kind": "email",
  "to": "me",
  "subject": "NEXA Integration Test",
  "body": "This is a test email from NEXA to my connected Google account."
}
```

```json
{
  "text": "Send an email to myself with subject \"NEXA Integration Test\" and body \"This is a test email from NEXA to my connected Google account.\""
}
```

#### Calendar event

```json
{
  "kind": "event",
  "title": "NEXA Integration Test",
  "start": "2030-01-07T10:00:00+05:30",
  "end": "2030-01-07T10:30:00+05:30"
}
```

```json
{
  "text": "Create a Google Calendar event titled \"NEXA Integration Test\" on 7 January 2030 from 10:00 AM to 10:30 AM India time."
}
```

#### Drive folder

```json
{
  "kind": "folder",
  "title": "NEXA"
}
```

```json
{
  "text": "Create a Google Drive folder named \"NEXA\"."
}
```

#### Google spreadsheet

```json
{
  "kind": "spreadsheet",
  "title": "NEXA Expense Tracker"
}
```

```json
{
  "text": "Create a new blank Google spreadsheet titled \"NEXA Expense Tracker\"."
}
```

### Scopes and existing adapters

All Google writes use the shared confirmation route. There are no separate Gmail, Calendar, Drive or Sheets write routes. Existing `{"kind":"drive","title":"Example.txt","body":"Sample"}` uploads a text file. Existing `{"kind":"sheet","spreadsheetId":"<id>","values":["Sample","100"]}` appends a RAW row to an existing spreadsheet. The folder and spreadsheet operations above create new resources.

| Scope | Access and NEXA limitations |
|---|---|
| [gmail.send](https://developers.google.com/workspace/gmail/api/auth/scopes) | Send only. No inbox reading, message verification or draft management. |
| [calendar.events](https://developers.google.com/workspace/calendar/api/auth) | View and edit events on accessible calendars. NEXA creates events on the primary calendar. |
| [drive.file](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) | Create files and work with app-authorized files. No general Drive inventory. |
| [spreadsheets](https://developers.google.com/workspace/sheets/api/scopes) | Broad spreadsheet access subject to the account's permissions. There is no file discovery through the Sheets API. |

The refresh grant is AES-256-GCM encrypted in .google-oauth.local when using the browser flow. Protect .env and the encrypted file together. Google access is refreshed before each provider request, without storing access tokens in Postman. A revoked or expired grant needs reconnection.
