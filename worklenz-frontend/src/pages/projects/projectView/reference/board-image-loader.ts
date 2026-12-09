import { useEffect, useState, RefObject } from 'react';
import axios from 'axios';

import projectReferenceBoardApiService from '@/api/projects/project-reference-board.api.service';

/**
 * Loading of board images (and video first frames).
 *
 * A board can hold dozens of large pictures. The server limits how many
 * requests one address may have open (it answers 503 or 429 past that), so
 * every image goes through one shared queue with a few requests in flight, and
 * a request turned away for load is tried again a little later. Each picture is
 * fetched once and kept for the board and for the PNG export; a picture that
 * still fails is not kept, so the board can ask for it again later.
 */

/** Requests in flight at once, well under the server's per-address limit. */
export const MAX_IMAGE_REQUESTS = 6;

/** Waits before each new try of a request turned away for load. */
export const IMAGE_RETRY_DELAYS_MS: readonly number[] = [1000, 2000, 4000, 8000];

/** Statuses the server sends when it is busy, not when the picture is wrong. */
const RETRYABLE_STATUSES = new Set([429, 503]);

export interface IRequestQueue {
  /** Runs the task once a slot is free; the promise settles with the task. */
  run: <T>(task: () => Promise<T>) => Promise<T>;
  /** Tasks running now. */
  readonly active: number;
  /** Tasks waiting for a slot. */
  readonly pending: number;
}

/** A first-in, first-out queue that runs at most `limit` tasks at a time. */
export const createRequestQueue = (limit: number): IRequestQueue => {
  const maxActive = Math.max(1, Math.floor(limit));
  const waiting: Array<() => void> = [];
  let active = 0;

  const next = () => {
    while (active < maxActive && waiting.length) {
      active += 1;
      const start = waiting.shift();
      start?.();
    }
  };

  const run = <T>(task: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      waiting.push(() => {
        let result: Promise<T>;
        try {
          result = task();
        } catch (error) {
          result = Promise.reject(error);
        }
        result.then(resolve, reject).finally(() => {
          active -= 1;
          next();
        });
      });
      next();
    });

  return {
    run,
    get active() {
      return active;
    },
    get pending() {
      return waiting.length;
    },
  };
};

/** True for a failure worth trying again: the server was busy, or the network failed. */
export const isRetryableLoadError = (error: unknown): boolean => {
  if (!axios.isAxiosError(error) || axios.isCancel(error)) return false;
  const status = error.response?.status;
  // No response at all: the connection failed or timed out.
  if (status === undefined) return true;
  return RETRYABLE_STATUSES.has(status);
};

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export interface IRetryOptions {
  delays?: readonly number[];
  shouldRetry?: (error: unknown) => boolean;
  wait?: (ms: number) => Promise<void>;
}

/** Runs the task, trying again after each delay while the failure is worth retrying. */
export const retryWithBackoff = async <T>(
  task: () => Promise<T>,
  {
    delays = IMAGE_RETRY_DELAYS_MS,
    shouldRetry = isRetryableLoadError,
    wait = sleep,
  }: IRetryOptions = {}
): Promise<T> => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      if (attempt >= delays.length || !shouldRetry(error)) throw error;
      await wait(delays[attempt]);
    }
  }
};

export interface ILoadedBoardImage {
  blob: Blob;
  /** Object URL of the blob, for `<img src>`. */
  url: string;
}

export interface IBoardImageLoaderOptions extends IRetryOptions {
  fetchImage: (projectId: string, imageId: string) => Promise<Blob>;
  limit?: number;
  createUrl?: (blob: Blob) => string;
}

export interface IBoardImageLoader {
  load: (projectId: string, imageId: string) => Promise<ILoadedBoardImage>;
  queue: IRequestQueue;
}

/**
 * Loads images through a shared queue with retries, and keeps each one once
 * loaded. A failed image is dropped from the cache so a later call fetches it again.
 */
export const createBoardImageLoader = ({
  fetchImage,
  limit = MAX_IMAGE_REQUESTS,
  createUrl = blob => URL.createObjectURL(blob),
  ...retry
}: IBoardImageLoaderOptions): IBoardImageLoader => {
  const queue = createRequestQueue(limit);
  const cache = new Map<string, Promise<ILoadedBoardImage>>();

  const load = (projectId: string, imageId: string): Promise<ILoadedBoardImage> => {
    const key = `${projectId}/${imageId}`;
    const cached = cache.get(key);
    if (cached) return cached;
    // Each try takes its own place in the queue, so a waiting retry holds no slot.
    const loading = retryWithBackoff(
      () => queue.run(() => fetchImage(projectId, imageId)),
      retry
    ).then(blob => ({ blob, url: createUrl(blob) }));
    cache.set(key, loading);
    loading.catch(() => {
      if (cache.get(key) === loading) cache.delete(key);
    });
    return loading;
  };

  return { load, queue };
};

// Images are fetched with the session (not public URLs) and shared between renders and the export.
const boardImageLoader = createBoardImageLoader({
  fetchImage: (projectId, imageId) => projectReferenceBoardApiService.getImage(projectId, imageId),
});

export const loadBoardImage = (projectId: string, imageId: string): Promise<ILoadedBoardImage> =>
  boardImageLoader.load(projectId, imageId);

/** The image's file, from the board's cache when it is already loaded (used by the PNG export). */
export const loadBoardImageBlob = async (projectId: string, imageId: string): Promise<Blob> =>
  (await loadBoardImage(projectId, imageId)).blob;

/** How far beyond the board's visible area an image starts loading, as a share of the area. */
const NEAR_VIEW_MARGIN = '100%';

/** The nearest ancestor that clips its content: the board's visible area. */
const findClippingAncestor = (element: HTMLElement): HTMLElement | null => {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(node);
    if (overflowX !== 'visible' || overflowY !== 'visible') return node;
  }
  return null;
};

/**
 * True while the element is on, or near, the visible part of the board. It
 * keeps watching, so an element that leaves and comes back reports it again.
 * Where the browser has no IntersectionObserver it is always true. While
 * `isWatching` is false it stops watching and keeps its last answer.
 */
export const useIsNearView = (ref: RefObject<HTMLElement | null>, isWatching = true): boolean => {
  const hasObserver = typeof IntersectionObserver !== 'undefined';
  const [isNear, setIsNear] = useState(!hasObserver);

  useEffect(() => {
    const element = ref.current;
    if (!element || !hasObserver || !isWatching) return;
    const observer = new IntersectionObserver(
      entries => {
        const entry = entries[entries.length - 1];
        if (entry) setIsNear(entry.isIntersecting);
      },
      { root: findClippingAncestor(element), rootMargin: NEAR_VIEW_MARGIN }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, hasObserver, isWatching]);

  return isNear;
};
