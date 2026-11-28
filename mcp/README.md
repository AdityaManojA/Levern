# Levern MCP server

Lets Claude (the Claude apps, claude.ai and Claude Code) read and change your Levern quests. Each person connects with a personal API token made in the app, and no browser is involved.

It's a Cloudflare Worker. The Firebase project is on the free Spark plan, so there are no Cloud Functions. The Worker reads and writes Firestore over REST, signed in as the project's service account.

## Tools

| Tool | What it does |
|---|---|
| `get_brief` | Progress vs the daily target, streak, and open quests grouped as overdue, today, weekly goals, next 7 days, no date and later |
| `list_quests` | Filter by open, overdue, today, upcoming, undated, goals, done or all, plus an optional title search |
| `get_quest` | One quest with its notes and numbered steps |
| `add_quest` | Plain English (`"Call bank tomorrow 5pm p2 for 30 min"`, using the app's own `parseQuest`) or fields: priority, due, time, repeat, steps, times per week |
| `update_quest` | Changes only the fields given; `"none"` clears a date, time or repeat |
| `complete_quest` | Tick done: a repeating quest moves to its next date and a weekly goal logs one more time. `undo` reopens it |
| `delete_quest` | Deletes the quest and leaves a tombstone so other devices don't bring it back |
| `edit_steps` | Add, toggle or remove a sub-step |
| `apply_changes` | Up to 50 changes in one save |

Answers are short text lines. A whole brief is about 100 tokens.

## How it stays in step with the app

- It reads and writes the same document the app syncs: `taskflowUsers/{uid}` plus its deflate-raw `chunks/{i}`.
- It stamps changes the way `store.commit()` does (`updatedAt`, tombstones, `historyUpdatedAt`, settings stamps), then bumps `rev`. Open apps see the new `rev` and pull the change within a second or two.
- Writes carry a precondition on the meta document's `updateTime`. If another device saved in between, the server reads again and retries.
- Quest logic imports the app's own modules (`recur`, `dates`, `alerts`, `goals`, `multi`, `parse`, `stats`, `syncmerge`), so repeats, reminders and parsing match the app exactly. Wrangler bundles them in.
- Time zones: a Worker runs in UTC, so each call uses the `tz` the app saved on the account. Due dates, "today", lateness and reminder times are all worked out in that zone.

## Tokens

- Made in **Levern › Settings › Connect to Claude**. That card only shows when `MCP_URL` is set in `app/config.js`.
- A token looks like `lvn.<uid>.<secret>`. Only `sha256(secret)` is stored, at `taskflowUsers/{uid}/apiTokens/{hash}` with `{ name, scope: 'read'|'write', createdAt, lastUsedAt }`.
- The existing rules already let each person write under `taskflowUsers/{uid}/**`, so the rules need no change.
- Revoking deletes the document, and the token stops working on the next call. Deleting the account deletes the tokens too.
- A read-only token only sees `get_brief`, `list_quests` and `get_quest`.

## Deploy

```
cd mcp
npm install
npx wrangler login
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT    # paste the service account JSON (the same secret the reminders job uses)
npx wrangler deploy                                 # prints https://levern-mcp.<subdomain>.workers.dev
```

Then put that address in `app/config.js` as `MCP_URL` and deploy the app (`firebase deploy --only hosting:getlevern`).

## Connect

- **Claude app or claude.ai:** Settings › Connectors › Add custom connector, and paste `https://…workers.dev/mcp/<token>`. The token sits in the path because custom connectors take only a URL.
- **Claude Code:**
  ```
  claude mcp add --transport http levern https://…workers.dev/mcp --header "Authorization: Bearer <token>"
  ```

## Test

```
npm test               # the whole server against an in-memory Firestore, clock in UTC
node test/live.mjs     # against the real database as yourself (needs ~/.levern/token.json); cleans up after itself
```

## Possible next steps

- Full OAuth, so claude.ai can sign in with Google instead of using a token in the URL.
- A rate limit per token (Cloudflare's rate-limiting binding).
