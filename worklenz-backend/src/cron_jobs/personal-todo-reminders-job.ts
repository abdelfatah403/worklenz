import { CronJob } from "cron";

import { runTodoRemindersJob } from "../services/personal-todos/personal-todo-reminders.service";

/** Reminders on personal to-dos, checked every minute; off when TODO_REMINDERS_ENABLED=false. */
export function startPersonalTodoRemindersJob() {
  const enabled = process.env.TODO_REMINDERS_ENABLED !== "false";
  console.log("personal-todo-reminders-job:", `(cron) To-do reminders ${enabled ? "on (every minute)" : "off"}.`);
  if (!enabled) return;

  const job = new CronJob("0 * * * * *", () => void runTodoRemindersJob(), null, true);
  job.start();
}
