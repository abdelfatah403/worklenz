import webpush from "web-push";

import db from "../../config/db";
import { log_error } from "../../shared/utils";

/**
 * Web Push delivery.
 *
 * The in-app bell already works over Socket.IO, but sockets only reach a tab that
 * is open. These subscriptions let the browser's push service wake the service
 * worker while Worklenz is closed (including Android Chrome, where `new
 * Notification` is not allowed at all).
 *
 * Push is optional: when the VAPID keys are missing the service reports itself as
 * disabled and every call becomes a no-op, so an installation that has not
 * configured keys keeps working exactly as before.
 */

export interface IPushSubscriptionKeys {
  p256dh: string;
  auth: string;
}

export interface IPushSubscriptionPayload {
  endpoint: string;
  keys: IPushSubscriptionKeys;
}

export interface IWebPushMessage {
  title: string;
  body: string;
  url?: string | null;
  /** Collapses repeated pushes for the same object (e.g. one task) in the OS tray. */
  tag?: string;
}

interface IStoredSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

const DEFAULT_VAPID_SUBJECT = "mailto:no-reply@worklenz.com";
const PUSH_TTL_SECONDS = 60 * 60 * 24;

export class WebPushService {
  private static configured: boolean | null = null;

  /** The key the browser needs to create a subscription. Safe to expose publicly. */
  public static getPublicKey(): string | null {
    return process.env.VAPID_PUBLIC_KEY?.trim() || null;
  }

  /** True only when both VAPID keys are present and web-push accepted them. */
  public static isEnabled(): boolean {
    if (this.configured !== null) return this.configured;

    const publicKey = this.getPublicKey();
    const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();

    if (!publicKey || !privateKey) {
      this.configured = false;
      console.warn(
        "Web push disabled: set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to enable background notifications."
      );
      return false;
    }

    try {
      webpush.setVapidDetails(
        process.env.VAPID_SUBJECT?.trim() || DEFAULT_VAPID_SUBJECT,
        publicKey,
        privateKey
      );
      this.configured = true;
    } catch (error) {
      this.configured = false;
      log_error(error);
    }

    return this.configured;
  }

  /** Validates and normalises the shape posted by the browser's PushSubscription.toJSON(). */
  public static parseSubscription(input: unknown): IPushSubscriptionPayload | null {
    if (!input || typeof input !== "object") return null;

    const candidate = input as {
      endpoint?: unknown;
      keys?: { p256dh?: unknown; auth?: unknown };
    };

    const endpoint = typeof candidate.endpoint === "string" ? candidate.endpoint.trim() : "";
    const p256dh = typeof candidate.keys?.p256dh === "string" ? candidate.keys.p256dh.trim() : "";
    const auth = typeof candidate.keys?.auth === "string" ? candidate.keys.auth.trim() : "";

    if (!endpoint || !p256dh || !auth) return null;
    if (!/^https:\/\//i.test(endpoint)) return null;

    return { endpoint, keys: { p256dh, auth } };
  }

  /**
   * Stores a subscription. The endpoint is unique, so signing in as another user
   * on the same browser moves the subscription to that user instead of leaving a
   * stale row that would push somebody else's notifications.
   */
  public static async saveSubscription(
    userId: string,
    subscription: IPushSubscriptionPayload,
    userAgent?: string | null
  ): Promise<void> {
    await db.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE
         SET user_id    = EXCLUDED.user_id,
             p256dh     = EXCLUDED.p256dh,
             auth       = EXCLUDED.auth,
             user_agent = COALESCE(EXCLUDED.user_agent, push_subscriptions.user_agent),
             updated_at = NOW();`,
      [userId, subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth, userAgent ?? null]
    );
  }

  public static async removeSubscription(userId: string, endpoint: string): Promise<void> {
    await db.query(
      `DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2;`,
      [endpoint, userId]
    );
  }

  /**
   * The popup/browser toggle in Settings gates foreground popups; background push
   * follows the same switch so turning it off actually silences the device.
   * A missing settings row is treated as enabled: the DB default and the
   * team_members trigger both create it as TRUE.
   */
  private static async isEnabledForUser(userId: string, teamId: string | null | undefined): Promise<boolean> {
    if (!teamId) return true;

    const result = await db.query(
      `SELECT popup_notifications_enabled FROM notification_settings WHERE user_id = $1 AND team_id = $2;`,
      [userId, teamId]
    );

    const [settings] = result.rows;
    if (!settings) return true;
    return !!settings.popup_notifications_enabled;
  }

  /**
   * Pushes a message to every device the user registered. Never throws: a push
   * failure must not affect the action that produced the notification.
   */
  public static async sendToUser(
    userId: string,
    teamId: string | null | undefined,
    message: IWebPushMessage
  ): Promise<void> {
    if (!userId) return;

    try {
      if (!this.isEnabled()) return;
      if (!(await this.isEnabledForUser(userId, teamId))) return;

      const result = await db.query(
        `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = $1;`,
        [userId]
      );
      const subscriptions = result.rows as IStoredSubscription[];
      if (subscriptions.length === 0) return;

      const payload = JSON.stringify({
        title: message.title,
        body: message.body,
        url: message.url || "/",
        tag: message.tag,
      });

      const outcomes = await Promise.allSettled(
        subscriptions.map(subscription =>
          webpush.sendNotification(
            {
              endpoint: subscription.endpoint,
              keys: { p256dh: subscription.p256dh, auth: subscription.auth },
            },
            payload,
            { TTL: PUSH_TTL_SECONDS, urgency: "high" }
          )
        )
      );

      // 404/410 mean the browser dropped the subscription (uninstalled, cleared
      // data, permission revoked): remove it so we stop pushing into the void.
      const deadEndpoints: string[] = [];
      outcomes.forEach((outcome, index) => {
        if (outcome.status === "fulfilled") return;

        const statusCode = (outcome.reason as { statusCode?: number } | undefined)?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          deadEndpoints.push(subscriptions[index].endpoint);
        } else {
          log_error(outcome.reason);
        }
      });

      if (deadEndpoints.length > 0) {
        await db.query(`DELETE FROM push_subscriptions WHERE endpoint = ANY($1::text[]);`, [deadEndpoints]);
      }
    } catch (error) {
      log_error(error);
    }
  }
}
