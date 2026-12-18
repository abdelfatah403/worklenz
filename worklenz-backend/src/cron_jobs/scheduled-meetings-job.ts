import { CronJob } from "cron";
import { PoolClient } from "pg";

import db from "../config/db";
import ScheduledMeetingsService from "../services/meetings/scheduled-meetings.service";
import { log_error } from "../shared/utils";

const LOCK_NAME = "worklenz-scheduled-meetings";
let running = false;

/** One run at a time per process and, through an advisory lock, per database. */
export async function runScheduledMeetingsJob(now: Date = new Date()) {
  if (running) return null;
  running = true;
  let lockClient: PoolClient | null = null;
  let hasLock = false;
  try {
    lockClient = await db.pool.connect();
    const lock = await lockClient.query("SELECT pg_try_advisory_lock(hashtext($1)) AS locked;", [LOCK_NAME]);
    hasLock = !!lock.rows[0]?.locked;
    if (!hasLock) return null;
    return await ScheduledMeetingsService.runDueWork(now);
  } catch (error) {
    log_error(error);
    return null;
  } finally {
    if (hasLock && lockClient) {
      try {
        await lockClient.query("SELECT pg_advisory_unlock(hashtext($1));", [LOCK_NAME]);
      } catch (error) {
        log_error(error);
      }
    }
    lockClient?.release();
    running = false;
  }
}

/** Meeting reminders and repeats, checked every minute; off when MEETING_REMINDERS_ENABLED=false. */
export function startScheduledMeetingsJob() {
  const enabled = process.env.MEETING_REMINDERS_ENABLED !== "false";
  console.log("scheduled-meetings-job:", `(cron) Meeting reminders ${enabled ? "on (every minute)" : "off"}.`);
  if (!enabled) return;
  const job = new CronJob("30 * * * * *", () => void runScheduledMeetingsJob(), null, true);
  job.start();
}
