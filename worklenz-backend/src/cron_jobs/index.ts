import {startDailyDigestJob} from "./daily-digest-job";
import {startNotificationsJob} from "./notifications-job";
import {startProjectDigestJob} from "./project-digest-job";
import {startPlanTrialExpirationJob} from "../jobs/plan-trial-expiration-job";
import {startDigestScheduler} from "./digest-scheduler";
import {startClientPurgeJob} from "./client-purge-job";
import {startTrashPurgeJob} from "./trash-purge-job";
import {startTeamLoggerSyncJob} from "./teamlogger-sync-job";
import {startDeadlineNotificationsJob} from "./deadline-notifications-job";
import {startPersonalTodoRemindersJob} from "./personal-todo-reminders-job";
import {startScheduledMeetingsJob} from "./scheduled-meetings-job";

export function startCronJobs() {
  startNotificationsJob();
  startDailyDigestJob();
  startProjectDigestJob();
  startDigestScheduler();

  // Initialize plan trial expiration job
  startPlanTrialExpirationJob();

  // Retention purge of deleted Client Portal clients (report-only unless CLIENT_PURGE_ENABLED=true)
  startClientPurgeJob();

  // Permanently delete trash items older than the retention window (30 days by default)
  startTrashPurgeJob();

  // Two-way task sync with TeamLogger (off unless TEAMLOGGER_SYNC_ENABLED=true and TEAMLOGGER_API_KEY is set)
  startTeamLoggerSyncJob();

  // Task deadline reminders: approaching, due today, passed (off when DEADLINE_NOTIFICATIONS_ENABLED=false)
  startDeadlineNotificationsJob();

  // Reminders people set on their own to-dos (off when TODO_REMINDERS_ENABLED=false)
  startPersonalTodoRemindersJob();

  // Reminders and repeats for scheduled meetings (off when MEETING_REMINDERS_ENABLED=false)
  startScheduledMeetingsJob();
}
