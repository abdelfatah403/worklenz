import db from "../../config/db";
import { log_error } from "../../shared/utils";

/** "app": the bell, pop-ups and browser notifications. */
export type NotificationChannel = "app" | "email";

/**
 * What people can switch off, and on which channels it is sent at all. Which notification belongs to
 * which kind is decided by the database function notification_kind(), since many are made there.
 */
export const NOTIFICATION_KINDS = {
  chatMentions: ["app"],
  chatDirect: ["app"],
  chatGroup: ["app"],
  chatProject: ["app"],
  taskAssigned: ["app", "email"],
  taskComments: ["app", "email"],
  taskMentions: ["app", "email"],
  taskStatus: ["app", "email"],
  taskReporter: ["app", "email"],
  taskDeadlines: ["app", "email"],
  projectMembership: ["app"],
  documentMentions: ["app", "email"],
  clientActivity: ["app"],
  meetings: ["app", "email"],
  todoReminders: ["app", "email"],
  nudges: ["app"],
} as const satisfies Record<string, readonly NotificationChannel[]>;

export type NotificationKind = keyof typeof NOTIFICATION_KINDS;
export type NotificationPreferences = Partial<Record<NotificationKind, Partial<Record<NotificationChannel, boolean>>>>;

export const isNotificationChoice = (kind: unknown, channel: unknown): kind is NotificationKind =>
  typeof kind === "string" &&
  Object.prototype.hasOwnProperty.call(NOTIFICATION_KINDS, kind) &&
  (NOTIFICATION_KINDS[kind as NotificationKind] as readonly unknown[]).includes(channel);

/** Those of `userIds` who want this kind. If it can't be read, everyone: better one too many than one missed. */
export async function getUsersWanting(
  kind: NotificationKind,
  channel: NotificationChannel,
  teamId: string | null | undefined,
  userIds: Array<string | null | undefined>
): Promise<Set<string>> {
  const ids = [...new Set(userIds.filter((id): id is string => !!id))];
  if (!ids.length || !teamId) return new Set(ids);
  try {
    const result = await db.query(
      `SELECT user_id FROM notification_settings
       WHERE team_id = $1 AND user_id = ANY($2::UUID[]) AND (preferences -> $3 ->> $4)::BOOLEAN IS FALSE`,
      [teamId, ids, kind, channel]
    );
    const unwanted = new Set(result.rows.map(row => row.user_id));
    return new Set(ids.filter(id => !unwanted.has(id)));
  } catch (error) {
    log_error(error);
    return new Set(ids);
  }
}

/** Whether to show someone a notification of this type (or of `kind`, for one without a type of its own). */
export async function isWantedInApp(
  userId: string,
  teamId: string,
  typeKey: string | null | undefined,
  kind?: NotificationKind
): Promise<boolean> {
  try {
    const result = await db.query(
      "SELECT notification_allowed($1, $2, COALESCE($3, notification_kind($4)), 'app') AS allowed",
      [userId, teamId, kind ?? null, typeKey ?? null]
    );
    return result.rows[0]?.allowed !== false;
  } catch (error) {
    log_error(error);
    return true;
  }
}

/** Changes one choice, and returns them all. */
export async function setNotificationPreference(
  userId: string,
  teamId: string,
  kind: NotificationKind,
  channel: NotificationChannel,
  isEnabled: boolean
): Promise<NotificationPreferences> {
  const result = await db.query(
    `INSERT INTO notification_settings (user_id, team_id, preferences)
     VALUES ($1, $2, JSONB_BUILD_OBJECT($3::TEXT, JSONB_BUILD_OBJECT($4::TEXT, $5::BOOLEAN)))
     ON CONFLICT (user_id, team_id) DO UPDATE
       SET preferences = notification_settings.preferences || JSONB_BUILD_OBJECT(
             $3::TEXT,
             COALESCE(notification_settings.preferences -> $3, '{}'::JSONB) || JSONB_BUILD_OBJECT($4::TEXT, $5::BOOLEAN))
     RETURNING preferences`,
    [userId, teamId, kind, channel, isEnabled]
  );
  return result.rows[0].preferences;
}
