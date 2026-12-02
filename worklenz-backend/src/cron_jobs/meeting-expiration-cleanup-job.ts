import { CronJob } from "cron";
import { PoolClient } from "pg";

import db from "../config/db";
import MeetingsService from "../services/meetings/meetings.service";
import { log_error } from "../shared/utils";

const TIME = process.env.MEETING_CLEANUP_INTERVAL || "* * * * *";
const ADVISORY_LOCK_ID = 900225;

const log = (value: string) => console.log("meeting-expiration-cleanup-job:", value);

async function acquireAdvisoryLock(client: PoolClient): Promise<boolean> {
  const result = await client.query(
    "SELECT pg_try_advisory_lock($1) AS acquired;",
    [ADVISORY_LOCK_ID]
  );
  return result.rows[0]?.acquired === true;
}

async function releaseAdvisoryLock(client: PoolClient): Promise<void> {
  await client.query("SELECT pg_advisory_unlock($1);", [ADVISORY_LOCK_ID]);
}

async function onCleanupTick(): Promise<void> {
  let locked = false;
  let lockClient: PoolClient | null = null;

  try {
    lockClient = await db.pool.connect();
    locked = await acquireAdvisoryLock(lockClient);
    if (!locked) return;

    const deletedCount = await MeetingsService.cleanupExpiredMeetings(lockClient);
    if (deletedCount > 0) {
      log(`Deleted ${deletedCount} expired meeting room(s).`);
    }
  } catch (error) {
    log_error(error);
  } finally {
    if (locked && lockClient) {
      try {
        await releaseAdvisoryLock(lockClient);
      } catch (error) {
        log_error(error);
      }
    }
    lockClient?.release();
  }
}

export function startMeetingExpirationCleanupJob(): void {
  log("(cron) Meeting expiration cleanup job ready.");
  const job = new CronJob(TIME, () => void onCleanupTick(), null, true);
  job.start();
}
