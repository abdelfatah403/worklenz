import { CronJob } from "cron";

import { isTeamLoggerSyncEnabled, runTeamLoggerSync } from "../services/teamlogger/teamlogger-sync.service";

/**
 * Worklenz <-> TeamLogger task sync (see services/teamlogger/teamlogger-sync.service.ts).
 * Off unless TEAMLOGGER_SYNC_ENABLED=true and TEAMLOGGER_API_KEY is set. Every 30 seconds by default.
 */
const TIME = process.env.TEAMLOGGER_SYNC_INTERVAL || "*/30 * * * * *";
let running = false;

export function startTeamLoggerSyncJob() {
  const enabled = isTeamLoggerSyncEnabled();
  console.log("teamlogger-sync-job:", `(cron) TeamLogger task sync ${enabled ? `on (${TIME})` : "off"}.`);
  if (!enabled) return;
  const job = new CronJob(TIME, () => {
    if (running) return;
    running = true;
    void runTeamLoggerSync().finally(() => {
      running = false;
    });
  }, null, true);
  job.start();
}
