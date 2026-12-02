# Free hosting guide

Goal: a working public link at no cost, with the app exactly as built (database, private document storage,
long AI reads, email checking every 5 minutes).

The app needs a small always-on computer. Everything runs from one command with Docker
(`docker-compose.yml`): database, web app, email worker and, optionally, free HTTPS.

> What is *not* free: Claude API usage (pay per document read; without a key the app still works with manual
> entry) and a custom domain name. Gmail API, Yahoo access, Oracle's free server, DuckDNS and Let's Encrypt
> are free.

## Option A (recommended): Oracle Cloud "Always Free" server + free HTTPS link

Result: a stable link such as `https://pls-yourname.duckdns.org`.

1. **Server.** Create an Oracle Cloud account and an *Always Free* VM (Ubuntu 22.04, shape
   `VM.Standard.A1.Flex` with 2 OCPU / 12 GB is plenty). Oracle asks for a card to verify identity and does not
   charge Always Free resources. If the ARM shape shows "out of capacity", retry later or pick
   `VM.Standard.E2.1.Micro` (works, slower builds). Always Free servers that stay almost idle for a week can be
   reclaimed by Oracle; the 5-minute email checks keep it active, and you should keep backups anyway.
2. **Open the web ports.** In the VM's subnet security list add ingress for TCP 80 and 443 from `0.0.0.0/0`, and
   on the VM run:
   ```bash
   sudo iptables -I INPUT -p tcp --dport 80 -j ACCEPT && sudo iptables -I INPUT -p tcp --dport 443 -j ACCEPT
   sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2 git
   ```
3. **Free name.** At duckdns.org sign in, create a name (e.g. `pls-yourname`) and point it to the VM's public IP.
4. **Get the app.**
   ```bash
   git clone https://github.com/parshwanathaif/Pharma-Business-Automation.git && cd Pharma-Business-Automation
   cp deploy/.env.docker.example .env && nano .env     # fill in every line (see comments)
   sudo docker compose --profile https up -d --build
   sudo docker compose exec app npm run db:seed        # first time only: roles, document types, first admin
   ```
5. Open `https://<your-name>.duckdns.org` and sign in with `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`
   (you will be asked to change it).
6. **Connect mail** (also free): follow DEPLOYMENT.md §4 (Gmail) and §5 (Yahoo), using
   `https://<your-name>.duckdns.org/api/email/oauth/gmail/callback` (and `/yahoo/`) as the redirect addresses.
7. **Backups:** `sudo docker compose exec db pg_dump -U pls -Fc pls > pls-$(date +%F).dump`
   and copy the file, plus the `documents` volume, somewhere else regularly (e.g. to Google Drive).

Updating later: `git pull && sudo docker compose --profile https up -d --build`.

## Option B: an always-on office PC or laptop

1. Install Docker Desktop. Clone the repository, `cp deploy/.env.docker.example .env`, fill it in
   (`APP_BASE_URL=http://localhost:3000`), then `docker compose up -d --build` and
   `docker compose exec app npm run db:seed`.
2. Staff on the office network open `http://<pc-address>:3000` (change `127.0.0.1:3000:3000` to `3000:3000`
   in `docker-compose.yml`).
3. For a public link, a free Cloudflare quick tunnel works for demos:
   `cloudflared tunnel --url http://localhost:3000`. The link changes every restart, so it cannot be used as the
   Gmail / Yahoo redirect address. Connect the mailboxes while signed in at `http://localhost:3000` on that PC.
4. The PC must stay on. Mail is read from the last 7 days when the PC comes back, so short breaks lose nothing.

## Option C: Vercel + Supabase free plans (not recommended)

Vercel's free plan is limited to personal, non-commercial use, so it cannot legitimately host a company's
business system. It also limits uploads to about 4.5 MB, has no permanent disk (documents would need a Supabase
Storage driver, which is not built), and limits how long one request may run. Use it only for a trial.

## Not recommended: Render / Railway / Fly free tiers

The free plans sleep, have no permanent disk or delete the database after 30 days, which is unsafe for commercial
records.
