import { CronJob } from "cron";

import { getDeadlineConfig } from "../services/deadline-notifications/deadline-rules";
import { runDeadlineNotificationsJob } from "../services/deadline-notifications/deadline-notifications.service";

/**
 * Task deadline reminders (services/deadline-notifications). Every 15 minutes by default; off when
 * DEADLINE_NOTIFICATIONS_ENABLED=false.
 */
export function startDeadlineNotificationsJob() {
  const config = getDeadlineConfig();
  console.log(
    "deadline-notifications-job:",
    `(cron) Task deadline reminders ${config.enabled ? `on (${config.cron})` : "off"}.`
  );
  if (!config.enabled) return;

  const job = new CronJob(config.cron, () => void runDeadlineNotificationsJob(), null, true);
  job.start();
}
