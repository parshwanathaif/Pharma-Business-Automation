/** Long-running email poller for self-hosted deployments: npm run worker:email */
import { syncAll } from "../src/lib/server/email/sync";

const INTERVAL = Number(process.env.EMAIL_SYNC_INTERVAL_SECONDS ?? 300) * 1000;

async function loop() {
  for (;;) {
    const started = new Date();
    try {
      console.log(started.toISOString(), JSON.stringify(await syncAll()));
    } catch (e) {
      console.error(started.toISOString(), "sync failed", e);
    }
    await new Promise((r) => setTimeout(r, INTERVAL));
  }
}
loop();
