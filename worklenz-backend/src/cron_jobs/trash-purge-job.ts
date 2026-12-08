import { CronJob } from "cron";
import { PoolClient } from "pg";

import db from "../config/db";
import { log_error } from "../shared/utils";
import { ITrashSweepSummary, purgeAll, TRASH_RETENTION_DAYS } from "../services/trash-service";

/**
 * Trash retention: deletes for good whatever has been in the trash longer than TRASH_RETENTION_DAYS (30 by
 * default). Set TRASH_PURGE_ENABLED=false to keep trashed items until someone deletes them by hand.
 * Advisory-locked so only one server instance runs a sweep per tick.
 */
const TIME = process.env.TRASH_PURGE_INTERVAL || "45 3 * * *";
const ADVISORY_LOCK_ID = 900214;

const log = (value: string) => console.log("trash-purge-job:", value);

const isEnabled = (): boolean => process.env.TRASH_PURGE_ENABLED !== "false";

/** Runs one sweep. Returns null when another instance holds the lock, the job is off, or the sweep failed. */
export async function runTrashPurgeSweep(): Promise<ITrashSweepSummary | null> {
  if (!isEnabled()) return null;

  let lockClient: PoolClient | null = null;
  let locked = false;
  try {
    lockClient = await db.pool.connect();
    const lock = await lockClient.query("SELECT pg_try_advisory_lock($1) AS acquired;", [ADVISORY_LOCK_ID]);
    locked = lock.rows[0]?.acquired === true;
    if (!locked) return null;

    const summary = await purgeAll(null, TRASH_RETENTION_DAYS);
    if (summary.deleted || summary.skipped || summary.failed) {
      log(`Deleted ${summary.deleted}, skipped ${summary.skipped}, failed ${summary.failed} expired trash item(s).`);
    }
    return summary;
  } catch (error) {
    log_error(error);
    return null;
  } finally {
    if (locked && lockClient) {
      try {
        await lockClient.query("SELECT pg_advisory_unlock($1);", [ADVISORY_LOCK_ID]);
      } catch (error) {
        log_error(error);
      }
    }
    lockClient?.release();
  }
}

export function startTrashPurgeJob() {
  log(`(cron) Trash purge job ready (${isEnabled() ? `after ${TRASH_RETENTION_DAYS} days` : "disabled"}).`);
  const job = new CronJob(TIME, () => void runTrashPurgeSweep(), null, true);
  job.start();
}
