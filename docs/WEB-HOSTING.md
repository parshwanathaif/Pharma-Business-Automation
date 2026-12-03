# Put PLS Smart Commercial Control on the web (free)

Result: a web address such as `https://pls-smart-commercial-control.onrender.com` that you and your team open in
any browser, from anywhere. Everything is prepared in this repository; you only sign in to two free services
with your GitHub account (about 10 minutes, no coding).

| Service | What it does | Cost |
|---|---|---|
| **Neon** | The database (transactions, documents, users) | Free plan |
| **Render** | Runs the web app and gives it an HTTPS address | Free plan |

> The free plans were chosen from what these services offered when this guide was written; check their pricing
> pages when you sign up. On Render's free plan the app goes to sleep after a period without visitors; the first
> visit after that takes about a minute to wake it.

## Step 1 — Create the free database (Neon)

1. Open **https://neon.com** → **Sign up** → **Continue with GitHub**.
2. Create a project: name `pls`, Postgres version 16 or newer, region **AWS Asia Pacific (Singapore)** (closest
   to India).
3. On the project dashboard click **Connect**. Turn **Connection pooling OFF** and copy the connection string.
   It looks like `postgresql://neondb_owner:...@ep-....ap-southeast-1.aws.neon.tech/neondb?sslmode=require`.
   Keep it private — it is the key to your data.

## Step 2 — Start the web app (Render)

1. Open **https://render.com/deploy?repo=https://github.com/parshwanathaif/Pharma-Business-Automation**
2. **Sign in with GitHub** when asked (allow Render to read the repository).
3. Render shows the blueprint "pls-smart-commercial-control" and asks for three values:
   - `DATABASE_URL` — paste the Neon connection string from Step 1.
   - `SEED_ADMIN_EMAIL` — the email you will sign in with.
   - `SEED_ADMIN_PASSWORD` — your password: at least 10 characters with upper-case, lower-case and a digit.
4. Click **Deploy Blueprint** (or **Apply**). The first build takes 5–10 minutes; watch the log until it says
   *Your service is live*.

## Step 3 — Use it

Open the address shown at the top of the Render service page (e.g.
`https://pls-smart-commercial-control.onrender.com`) and sign in with the email and password from Step 2.

- Add your team under **More → Users** (each person gets their own sign-in) and assign the three verifiers there.
- Upload RFQs, quotations, POs and sales orders (PDF / Excel / Word) inside a transaction.
- Updates: every push to the repository's default branch makes Render rebuild automatically.

## Optional

- **AI document reading:** Render → your service → **Environment** → add `ANTHROPIC_API_KEY` → Save
  (the service restarts). Pay-per-use from Anthropic.
- **Your own address** (e.g. `app.yourcompany.com`): Render → service → **Settings → Custom Domains**.
- **Backups:** Neon keeps a short history on its free plan; for long-term copies, download a dump regularly
  (DEPLOYMENT.md §7).

## If something goes wrong

Render → your service → **Logs**: copy the last 30 lines and share them. Common causes:
- *Authentication failed / could not connect to database* — the `DATABASE_URL` is incomplete; copy it again from
  Neon (with connection pooling off) and update it under **Environment**.
- *Password must be at least 10 characters…* — choose a stronger `SEED_ADMIN_PASSWORD` under **Environment**.
