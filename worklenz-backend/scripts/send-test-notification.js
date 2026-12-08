#!/usr/bin/env node
/* eslint-disable no-console */

/**
 * Fires ONE real notification event for a user: it inserts the same row the app
 * inserts in `user_notifications` (so the bell shows it) and then delivers the
 * Web Push to every device the user registered, using the server VAPID keys.
 *
 * This is a manual smoke test: it does NOT modify the application and it is not
 * loaded by the server. Run it inside the backend container so it shares the
 * app configuration and the VAPID keys:
 *
 *   docker compose cp worklenz-backend/scripts/send-test-notification.js backend:/tmp/send-test-notification.js
 *   docker compose exec -T backend node /tmp/send-test-notification.js mahmoud.elshony43@gmail.com
 *
 * Optional arguments:
 *   node ... <email> "<custom message>" [projectId]
 */

"use strict";

const path = require("path");

const APP_ROOT = process.env.WORKLENZ_APP_ROOT || "/app";

const DEFAULT_EMAIL = "mahmoud.elshony43@gmail.com";
const DEFAULT_MESSAGE =
  "<b>Test notification</b> — Worklenz notifications reach this device even when the app is closed.";
const DEFAULT_URL = "/worklenz/settings/notifications";
const NOTIFICATION_TYPE_KEY = "TEST_NOTIFICATION";
const PUSH_TTL_SECONDS = 60 * 60 * 24;

const colors = {
  reset: "\u001b[0m",
  bold: "\u001b[1m",
  dim: "\u001b[2m",
  red: "\u001b[31m",
  green: "\u001b[32m",
  yellow: "\u001b[33m",
  cyan: "\u001b[36m",
};

const bold = text => `${colors.bold}${text}${colors.reset}`;
const dim = text => `${colors.dim}${text}${colors.reset}`;
const green = text => `${colors.green}${text}${colors.reset}`;
const red = text => `${colors.red}${text}${colors.reset}`;
const yellow = text => `${colors.yellow}${text}${colors.reset}`;
const cyan = text => `${colors.cyan}${text}${colors.reset}`;

const stripHtml = html => String(html).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

/** Loads a module from the built backend output, with a readable error. */
function requireBuilt(relativePath) {
  const absolutePath = path.join(APP_ROOT, "build", relativePath);
  try {
    return require(absolutePath);
  } catch (error) {
    console.error(red(`Could not load ${absolutePath}`));
    console.error(dim(String(error?.message ?? error)));
    console.error(
      dim(
        "Run this script inside the backend container, e.g.:\n" +
          "  docker compose exec -T backend node /tmp/send-test-notification.js <email>"
      )
    );
    process.exit(1);
  }
}

async function main() {
  const email = (process.argv[2] || process.env.TEST_NOTIFICATION_EMAIL || DEFAULT_EMAIL).trim();
  const message = (process.argv[3] || DEFAULT_MESSAGE).trim();
  const projectIdArg = process.argv[4];

  const db = requireBuilt("config/db").default;
  const { WebPushService } = requireBuilt("services/notifications/web-push.service");

  const userResult = await db.query(
    "SELECT id, name, email, active_team FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1;",
    [email]
  );
  const user = userResult.rows[0];
  if (!user) {
    console.error(red(`No user found with email ${email}`));
    process.exit(1);
  }

  let teamId = user.active_team;
  if (!teamId) {
    const memberResult = await db.query(
      "SELECT team_id FROM team_members WHERE user_id = $1 LIMIT 1;",
      [user.id]
    );
    teamId = memberResult.rows[0]?.team_id;
  }
  if (!teamId) {
    console.error(red(`User ${email} does not belong to any team, cannot create a notification.`));
    process.exit(1);
  }

  const teamResult = await db.query("SELECT name FROM teams WHERE id = $1;", [teamId]);
  const teamName = teamResult.rows[0]?.name || "Worklenz";

  // Deep link: an explicit project wins, otherwise the first project of the team.
  let projectId = projectIdArg || null;
  if (!projectId) {
    const projectResult = await db.query(
      "SELECT id FROM projects WHERE team_id = $1 ORDER BY created_at DESC LIMIT 1;",
      [teamId]
    );
    projectId = projectResult.rows[0]?.id || null;
  }
  const url = projectId ? `/worklenz/projects/${projectId}` : DEFAULT_URL;

  const insertResult = await db.query(
    `INSERT INTO user_notifications (
       message, user_id, team_id, project_id, notification_type_key, url
     )
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, created_at;`,
    [message, user.id, teamId, projectId, NOTIFICATION_TYPE_KEY, url]
  );
  const notification = insertResult.rows[0];

  console.log("");
  console.log(bold("Worklenz notification smoke test"));
  console.log(`  user     ${bold(user.name || "")} <${user.email}> ${dim(user.id)}`);
  console.log(`  team     ${teamName} ${dim(teamId)}`);
  console.log(`  bell row ${green(notification.id)} ${dim(notification.created_at.toISOString())}`);
  console.log(`  link     ${url}`);

  const pushEnabled = WebPushService.isEnabled();
  const subResult = await db.query(
    "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1;",
    [user.id]
  );
  const subscriptions = subResult.rows;

  console.log("");
  console.log(`  VAPID    ${pushEnabled ? green("configured") : red("missing VAPID keys")}`);
  console.log(`  devices  ${subscriptions.length === 0 ? yellow("none registered") : `${subscriptions.length} subscription(s)`}`);

  if (!pushEnabled) {
    console.log("");
    console.log(yellow("Push is disabled on the server: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are missing."));
    process.exit(2);
  }

  if (subscriptions.length === 0) {
    console.log("");
    console.log(yellow("No device is subscribed yet, so only the in-app bell row was created."));
    console.log(
      dim(
        "Open Settings → Notifications → \"Send test notification\" once on the target browser/device,\n" +
          "then run this script again to test with the app closed."
      )
    );
    process.exit(2);
  }

  // Resolve from the app's node_modules: the script itself lives in /tmp.
  const webpush = require(path.join(APP_ROOT, "node_modules", "web-push"));
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT?.trim() || "mailto:no-reply@worklenz.com",
    process.env.VAPID_PUBLIC_KEY.trim(),
    process.env.VAPID_PRIVATE_KEY.trim()
  );

  const payload = JSON.stringify({
    title: `${teamName} | Worklenz`,
    body: stripHtml(message).slice(0, 300),
    url,
    tag: "test-notification",
  });

  const outcomes = await Promise.allSettled(
    subscriptions.map(subscription =>
      webpush.sendNotification(
        { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
        payload,
        { TTL: PUSH_TTL_SECONDS, urgency: "high" }
      )
    )
  );

  const deadEndpoints = [];
  let delivered = 0;

  outcomes.forEach((outcome, index) => {
    const endpoint = subscriptions[index].endpoint;
    const host = (() => {
      try {
        return new URL(endpoint).host;
      } catch {
        return endpoint.slice(0, 40);
      }
    })();

    if (outcome.status === "fulfilled") {
      delivered += 1;
      console.log(`  ${green("sent")}     ${host} ${dim(`HTTP ${outcome.value.statusCode}`)}`);
      return;
    }

    const statusCode = outcome.reason?.statusCode;
    if (statusCode === 404 || statusCode === 410) {
      deadEndpoints.push(endpoint);
      console.log(`  ${yellow("stale")}    ${host} ${dim(`HTTP ${statusCode} — subscription removed`)}`);
    } else {
      console.log(`  ${red("failed")}   ${host} ${dim(outcome.reason?.message || String(outcome.reason))}`);
    }
  });

  if (deadEndpoints.length > 0) {
    await db.query("DELETE FROM push_subscriptions WHERE endpoint = ANY($1::text[]);", [deadEndpoints]);
  }

  console.log("");
  if (delivered > 0) {
    console.log(green(bold(`Push accepted by the push service for ${delivered} device(s).`)));
    console.log(dim("Windows: check the notification area / Action Center. Android: check the notification shade."));
  } else {
    console.log(red(bold("No push was delivered.")));
  }

  process.exit(delivered > 0 ? 0 : 1);
}

main().catch(error => {
  console.error(red("Unexpected failure:"));
  console.error(error);
  process.exit(1);
});
