import { AxiosError, AxiosHeaders, AxiosResponse } from 'axios';
import { describe, expect, it, vi } from 'vitest';

import {
  IMAGE_RETRY_DELAYS_MS,
  createBoardImageLoader,
  createRequestQueue,
  isRetryableLoadError,
} from './board-image-loader';

const httpError = (status: number) =>
  new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_RESPONSE',
    undefined,
    undefined,
    {
      status,
      statusText: '',
      headers: {},
      config: { headers: new AxiosHeaders() },
      data: null,
    } as AxiosResponse
  );

const networkError = () => new AxiosError('Network Error', AxiosError.ERR_NETWORK);

/** A promise with its settle functions, so a test decides when a request ends. */
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));

const blobOf = (text: string) => new Blob([text], { type: 'image/png' });

describe('createRequestQueue', () => {
  it('never runs more than its limit at once, and starts the rest in order as slots free up', async () => {
    const queue = createRequestQueue(6);
    const requests = Array.from({ length: 20 }, () => deferred<number>());
    let running = 0;
    let mostRunning = 0;
    const started: number[] = [];
    const results = requests.map((request, i) =>
      queue.run(async () => {
        running += 1;
        mostRunning = Math.max(mostRunning, running);
        started.push(i);
        try {
          return await request.promise;
        } finally {
          running -= 1;
        }
      })
    );
    const allSettled = Promise.allSettled(results);

    await flush();
    expect(queue.active).toBe(6);
    expect(queue.pending).toBe(14);
    expect(started).toEqual([0, 1, 2, 3, 4, 5]);

    // Finish them one by one, some failing: a failure frees its slot too.
    for (let i = 0; i < requests.length; i += 1) {
      if (i % 4 === 0) requests[i].reject(new Error('boom'));
      else requests[i].resolve(i);
      await flush();
      expect(queue.active).toBeLessThanOrEqual(6);
    }

    const settled = await allSettled;
    expect(mostRunning).toBe(6);
    expect(started).toEqual(Array.from({ length: 20 }, (_, i) => i));
    expect(settled.filter(r => r.status === 'rejected')).toHaveLength(5);
    expect(queue.active).toBe(0);
    expect(queue.pending).toBe(0);
  });
});

describe('isRetryableLoadError', () => {
  it('retries a busy server and a failed connection, not a missing or forbidden image', () => {
    expect(isRetryableLoadError(httpError(503))).toBe(true);
    expect(isRetryableLoadError(httpError(429))).toBe(true);
    expect(isRetryableLoadError(networkError())).toBe(true);
    expect(isRetryableLoadError(httpError(404))).toBe(false);
    expect(isRetryableLoadError(httpError(403))).toBe(false);
    expect(isRetryableLoadError(httpError(500))).toBe(false);
    expect(isRetryableLoadError(new Error('not a request'))).toBe(false);
  });
});

describe('createBoardImageLoader', () => {
  const makeLoader = (
    fetchImage: (projectId: string, imageId: string) => Promise<Blob>,
    limit = 6
  ) => {
    const waits: number[] = [];
    let urls = 0;
    const loader = createBoardImageLoader({
      fetchImage,
      limit,
      wait: async ms => {
        waits.push(ms);
      },
      createUrl: () => `blob:${(urls += 1)}`,
    });
    return { loader, waits };
  };

  it('tries again after a 503 and a 429 with growing waits, then succeeds', async () => {
    const blob = blobOf('a');
    const fetchImage = vi
      .fn<(projectId: string, imageId: string) => Promise<Blob>>()
      .mockRejectedValueOnce(httpError(503))
      .mockRejectedValueOnce(httpError(429))
      .mockResolvedValueOnce(blob);
    const { loader, waits } = makeLoader(fetchImage);

    const image = await loader.load('p1', 'a');

    expect(fetchImage).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([1000, 2000]);
    expect(image.url).toBe('blob:1');
    expect(image.blob).toBe(blob);
  });

  it('does not try a 404 again', async () => {
    const fetchImage = vi.fn(async () => {
      throw httpError(404);
    });
    const { loader, waits } = makeLoader(fetchImage);

    await expect(loader.load('p1', 'gone')).rejects.toMatchObject({ response: { status: 404 } });
    expect(fetchImage).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
  });

  it('gives up after the last wait, and fetches the image again when asked later', async () => {
    const fetchImage = vi.fn(async (): Promise<Blob> => {
      throw httpError(503);
    });
    const { loader, waits } = makeLoader(fetchImage);

    await expect(loader.load('p1', 'busy')).rejects.toBeInstanceOf(AxiosError);
    expect(fetchImage).toHaveBeenCalledTimes(IMAGE_RETRY_DELAYS_MS.length + 1);
    expect(waits).toEqual([...IMAGE_RETRY_DELAYS_MS]);

    // The failure is not kept: a later call asks the server again.
    const late = blobOf('late');
    fetchImage.mockResolvedValueOnce(late);
    const image = await loader.load('p1', 'busy');
    expect(image.blob).toBe(late);
  });

  it('fetches each image once, for the board and the export alike', async () => {
    const fetchImage = vi.fn(async (_projectId: string, imageId: string) => blobOf(imageId));
    const { loader } = makeLoader(fetchImage);

    const [first, second] = await Promise.all([loader.load('p1', 'a'), loader.load('p1', 'a')]);
    const third = await loader.load('p1', 'a');

    expect(fetchImage).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    expect(third).toBe(first);
  });

  it('keeps no more than six requests in flight for a big board, retries included', async () => {
    let running = 0;
    let mostRunning = 0;
    const attempts = new Map<string, number>();
    const fetchImage = vi.fn(async (_projectId: string, imageId: string) => {
      running += 1;
      mostRunning = Math.max(mostRunning, running);
      await flush();
      running -= 1;
      const attempt = (attempts.get(imageId) ?? 0) + 1;
      attempts.set(imageId, attempt);
      // Every image is turned away once, as the server does under load.
      if (attempt === 1) throw httpError(503);
      return blobOf(imageId);
    });
    const { loader } = makeLoader(fetchImage);

    const ids = Array.from({ length: 84 }, (_, i) => `img-${i}`);
    const images = await Promise.all(ids.map(id => loader.load('p1', id)));

    expect(images).toHaveLength(84);
    expect(fetchImage).toHaveBeenCalledTimes(168);
    expect(mostRunning).toBe(6);
    expect(loader.queue.active).toBe(0);
  });
});
