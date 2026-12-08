/**
 * Web Push subscription helpers.
 *
 * The socket connection drives the bell only while a tab is open. Subscribing the
 * browser lets the service worker (public/sw.js) show notifications when Worklenz
 * is closed, including on Android where `new Notification()` is not allowed.
 *
 * Everything here is best-effort: unsupported browsers, a denied permission or a
 * missing VAPID key on the server simply disable background push and leave the
 * in-app flow untouched.
 */

import { notificationsApiService } from '@/api/notifications/notifications.api.service';
import type { IPushSubscriptionJSON } from '@/types/notifications/notifications.types';
import logger from '@/utils/errorLogger';

let cachedPublicKey: string | null = null;
let pushSubscriptionActive = false;

export const isPushSupported = (): boolean =>
  typeof window !== 'undefined' &&
  'Notification' in window &&
  'serviceWorker' in navigator &&
  'PushManager' in window;

/** True once this tab has an active subscription registered with the backend. */
export const hasActivePushSubscription = (): boolean => pushSubscriptionActive;

/** VAPID keys are base64url; PushManager wants raw bytes. */
const base64UrlToUint8Array = (base64Url: string): Uint8Array => {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index++) {
    output[index] = raw.charCodeAt(index);
  }
  return output;
};

const isSameApplicationServerKey = (
  current: ArrayBuffer | null | undefined,
  expected: Uint8Array
): boolean => {
  if (!current) return false;
  const currentBytes = new Uint8Array(current);
  if (currentBytes.length !== expected.length) return false;
  return currentBytes.every((value, index) => value === expected[index]);
};

const getActiveRegistration = async (): Promise<ServiceWorkerRegistration | null> => {
  if (!('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return registration?.active ? registration : null;
};

const getVapidPublicKey = async (): Promise<string | null> => {
  if (cachedPublicKey) return cachedPublicKey;

  try {
    const response = await notificationsApiService.getPushPublicKey();
    const key = response.done && response.body?.enabled ? response.body.public_key : null;
    cachedPublicKey = key ?? null;
    return cachedPublicKey;
  } catch (error) {
    logger.error('Failed to load the push notification key', error);
    return null;
  }
};

const toSubscriptionJSON = (
  subscription: PushSubscription
): IPushSubscriptionJSON | null => {
  const json = subscription.toJSON();
  const endpoint = json.endpoint;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;

  if (!endpoint || !p256dh || !auth) return null;

  return {
    endpoint,
    expirationTime: json.expirationTime ?? null,
    keys: { p256dh, auth },
  };
};

/**
 * Makes the browser subscription match the server: creates it when missing,
 * replaces it when the VAPID key rotated, and re-registers it with the backend.
 * Only runs when the user already granted the notification permission.
 */
export const syncPushSubscription = async (): Promise<boolean> => {
  if (!isPushSupported() || Notification.permission !== 'granted') {
    pushSubscriptionActive = false;
    return false;
  }

  try {
    const registration = await getActiveRegistration();
    if (!registration) return false;

    const publicKey = await getVapidPublicKey();
    if (!publicKey) return false;

    const applicationServerKey = base64UrlToUint8Array(publicKey);
    let subscription = await registration.pushManager.getSubscription();

    const currentKey = subscription?.options?.applicationServerKey ?? null;
    if (subscription && currentKey && !isSameApplicationServerKey(currentKey, applicationServerKey)) {
      // The server's VAPID key changed: the old subscription can never be delivered to.
      await subscription.unsubscribe();
      subscription = null;
    }

    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
    }

    const payload = toSubscriptionJSON(subscription);
    if (!payload) return false;

    const response = await notificationsApiService.subscribePush(payload);
    pushSubscriptionActive = !!response.done;
    return pushSubscriptionActive;
  } catch (error) {
    logger.error('Failed to register the push subscription', error);
    return false;
  }
};

/**
 * Asks for the notification permission (must be triggered by a user gesture) and
 * subscribes. Returns false when the browser is unsupported or the user declined.
 */
export const enablePushNotifications = async (): Promise<boolean> => {
  if (!isPushSupported()) return false;

  const permission =
    Notification.permission === 'granted'
      ? Notification.permission
      : await Notification.requestPermission();

  if (permission !== 'granted') return false;

  return syncPushSubscription();
};

/** Removes the subscription locally and on the server. */
export const disablePushNotifications = async (): Promise<void> => {
  pushSubscriptionActive = false;

  try {
    const registration = await getActiveRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;

    try {
      await notificationsApiService.unsubscribePush(subscription.endpoint);
    } catch (error) {
      logger.error('Failed to remove the push subscription on the server', error);
    }

    await subscription.unsubscribe();
  } catch (error) {
    logger.error('Failed to remove the push subscription', error);
  }
};

// The worker asks open tabs to repair a rotated/dropped subscription.
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', event => {
    if (event.data?.type === 'PUSH_SUBSCRIPTION_CHANGED') {
      void syncPushSubscription();
    }
  });
}
