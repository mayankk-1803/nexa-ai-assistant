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

## Writes and errors

A write such as {"text":"Create a task to buy milk"} returns 202 with id, payload and expires. Review the payload before POST /api/v1/actions/{id}/confirm with {"confirm":true} within five minutes under the same session. Success returns 200. Used or expired proposals return 409.

| HTTP | Meaning |
|---|---|
| 400 | Invalid input |
| 401 | Missing or expired NEXA login |
| 422 | Ambiguous or unsupported request, or unrecognized model output. Specify one resource and filter. |
| 429 | Gemini quota or request limit reached. Wait before retrying. |
| 502 | Provider rejected the request |
| 503 | Missing configuration, rejected provider credentials, unavailable model, network timeout or provider outage. Check the sanitized error message. |
