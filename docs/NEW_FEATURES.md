# The eight additions: what each is, how to try it locally, what it still needs

Nothing here is deployed. Everything is off or inert until you turn it on, and the app behaves as before on
the Firestore backend.

Run all the checks first:

```bash
npm run check
```

```bash
npm run test:flows
```

`check` type-checks the code and runs the unit tests. `test:flows` drives the real app in a headless Edge or
Chrome: first visit, adding a quest, subtasks, finishing one, reload, import, every screen.

To look at the app yourself:

```bash
npm start
```

Then open http://localhost:5190.

## What works on your machine today, with no accounts

| Feature | Try it |
|---|---|
| Importers | Settings → Import from another app. Pick a Todoist export, a Notion CSV, any spreadsheet CSV, or a text file with one task per line. |
| Two-way calendar | Needs your Google sign-in on localhost. Settings → Google Calendar → Two-way sync. Move or rename a quest in the "Levern" calendar, tap Sync now. |
| Type checking | `npm run typecheck` |
| End-to-end tests | `npm run test:flows` |
| New screens | `#/friends`, `#/plus`, `#/admin` open and say they are not available yet. |

## What needs the Supabase project (docs/SUPABASE_MIGRATION.md)

Run `supabase/migrations/0003_levern_features.sql` after `0001`. Then, with `BACKEND = 'supabase'`:

- **Friends and guilds** (`#/friends`, and a link on the Leaderboard). Add someone from their profile or with
  your invite link. Create a guild, share its 8-character code. Test with two Google accounts.
- **Admin** (`#/admin`, not linked). Only the owner emails in the SQL file get in. Counts, board moderation
  (ban, rename, reset EXP), Plus gifts, the board-mode switch, and deletion feedback.

## What also needs the server functions deployed

`supabase/functions/` holds four functions. Before deploying, copy the shared code in:

```bash
npm run functions:prepare
```

- **Server-side EXP** (`board-sync`). Set `BOARD_SERVER_EXP = true` in `app/config.js`, deploy the function,
  then switch the board mode to "server" on the admin screen. From then on the database ignores EXP sent by
  the app; the function works it out from each person's synced data with the app's own maths. Limits: it
  trusts the synced data, so someone could still forge their history, but the daily caps in the EXP maths
  bound what that earns. Do the three steps together, or scores stop moving.
- **Levern Plus** (`billing-checkout`, `billing-portal`, `stripe-webhook`). Needs a Stripe account:
  1. Create a product with a recurring price. Note the price id.
  2. Set the function secrets `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET`, `SITE_URL`.
  3. In Stripe, add a webhook to `https://<ref>.supabase.co/functions/v1/stripe-webhook` for
     `checkout.session.completed` and `customer.subscription.*`.
  4. In `app/config.js` set `PLUS.enabled`, `PLUS.price`, `PLUS.perks`, and list in `PLUS.features` what is
     locked without Plus. **Nothing is locked yet**: no feature calls `locked('name')`, because what Plus
     should include is your decision. Until you choose, Plus is a way to support the app and nothing more.
  Use Stripe's test mode and its test card numbers first. You can also give Plus for free from the admin screen.

## Native apps (android/, ios/)

Capacitor wraps the same `app/` folder. After any change to the app:

```bash
npm run native:sync
```

Open the Android project (needs Android Studio):

```bash
npm run native:android
```

The iOS project needs a Mac with Xcode (`npm run native:ios` there).

Before these can ship:

- **Google sign-in does not work inside the shell yet.** Google blocks its sign-in page in an app's web view.
  The shell needs a native sign-in plugin (for example `@capacitor-firebase/authentication`) wired into
  `app/js/account.js`. Without it the native app works signed-out only.
- **The app id is `app.web.getlevern`** (capacitor.config.json). Change it now if you want another: it cannot
  be changed after the first store release.
- Push notifications in the shell need Firebase Cloud Messaging (Android) and an Apple push key (iOS); the
  web push used today does not reach a native app.
- Store listings, icons at store sizes, and signing keys.

## Not built

- **Shared quests** between friends. Quests live in each person's own synced data, and sharing one means
  changing how that data merges. Friends and guilds are boards and invitations only.
- **A full move to TypeScript files.** The app ships as plain `.js` with no build step, and renaming to `.ts`
  would add one to every deploy. Instead TypeScript checks the JavaScript as it is, with the data model
  written down in `app/js/types.d.ts`.
