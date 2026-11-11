# Moving Levern's data from Firestore to Supabase

Sign-in stays with Firebase Authentication, so everyone keeps their account and nobody signs in again. Only the
database moves. Firestore is never changed by these steps: it stays as the backup until you delete it yourself.

The app picks its database from `BACKEND` in `app/config.js`. It stays `'firebase'` until step 6.

## 1. Create the Supabase project

Create a project at supabase.com (free plan). Pick the region nearest your users (Mumbai, `ap-south-1`, is
closest to the current Firestore region). Note three values from Project Settings → API:

- the project URL (`https://<ref>.supabase.co`)
- the publishable (anon) key: public, goes in the app
- the service role key: secret, only for the scripts and GitHub

## 2. Trust Firebase sign-in

Authentication → Sign In / Providers → Third-Party Auth → add **Firebase**, project ID `taskflow-dailytracker`.

Supabase's guide also asks for a `role` claim on every Firebase user. Levern does not need it: the database
rules read the account id from the token itself (`fb_uid()` in the migration), so skip that step.

## 3. Create the tables

SQL Editor → paste all of `supabase/migrations/0001_levern.sql` → Run. It can be run again safely.

## 4. Copy the data

```bash
cd scripts/reminders
npm ci
```

Set `FIREBASE_SERVICE_ACCOUNT` (the service account JSON, on one line), `SUPABASE_URL` and
`SUPABASE_SERVICE_KEY` in your shell, then:

```bash
node migrate-to-supabase.mjs --dry
```

```bash
node migrate-to-supabase.mjs
```

```bash
node migrate-to-supabase.mjs --verify
```

The dry run only counts. The copy skips anyone already copied, so it is safe to repeat. `--verify` exits with
an error if anyone is missing or behind. The copy reads every Firestore document once, so on the free plan run
it at a quiet time: it counts against the day's 50,000 reads.

## 5. Check it with your own account

In `app/config.js` set `SUPABASE.url` and `SUPABASE.key` (the publishable key) and `BACKEND = 'supabase'`, then
run the app locally:

```bash
npm start
```

Sign in and check: your quests load, a change shows up in the `user_data` table (its `rev` goes up), the
leaderboard loads, and Settings shows no sync error. If the sync error mentions account storage or rules, the
Firebase token is not being accepted: recheck step 2 before going further.

## 6. Switch everyone over

1. Run the copy once more (step 4), to pick up anyone who signed up since.
2. Deploy the app with `BACKEND = 'supabase'`.
3. In GitHub → Settings → Secrets and variables → Actions, add the variable `SUPABASE_URL` and the secret
   `SUPABASE_SERVICE_KEY`. The reminder job then reads Supabase, and the leaderboard snapshot step skips itself.

Nothing is lost at the switch. Each device keeps its own full copy and merges it into the account when it next
syncs, so a phone still on the old version simply catches up once it updates.

## Going back

Set `BACKEND = 'firebase'` and redeploy, and remove the two GitHub values. Firestore still holds everything as
it was at the switch, and each device merges its own newer changes back in.

## What still uses Firebase afterwards

- Sign-in (Firebase Authentication) and hosting.
- The list of open quests Solodesk reads (`taskflowUsers/{uid}/share/open`): Levern keeps writing it to
  Firestore so Solodesk keeps working. That is one small write per change and no reads.
- `functions/` (the optional paid-plan server for calendar feeds) is untouched and still uses Firestore.

## After the switch

- Update `app/privacy.html` and `app/cookies.html`, which name Firestore as where data is kept.
- Once you are sure, delete the `taskflowUsers` chunks, `taskflowBoard`, `taskflowProfiles` and `levernUsage`
  collections from Firestore. Keep `taskflowUsers/{uid}/share` for Solodesk.
