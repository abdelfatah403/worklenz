import { act, render, waitFor } from '@testing-library/react';
import { AxiosError, AxiosHeaders, AxiosResponse } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BoardItemView } from './BoardItemView';
import api from '@/api/projects/project-reference-board.api.service';
import { IReferenceItem } from '@/types/project/reference-board.types';

vi.mock('@/api/projects/project-reference-board.api.service', () => ({
  default: {
    getImage: vi.fn(),
    getVideoUrl: (projectId: string, videoId: string) => `/videos/${projectId}/${videoId}`,
  },
}));

/** An IntersectionObserver the test drives: it reports what the test says is in view. */
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  readonly targets = new Set<Element>();
  readonly root: Element | Document | null;
  readonly rootMargin: string;
  readonly thresholds: ReadonlyArray<number> = [0];

  constructor(
    private readonly callback: IntersectionObserverCallback,
    options: IntersectionObserverInit = {}
  ) {
    this.root = options.root ?? null;
    this.rootMargin = options.rootMargin ?? '';
    FakeIntersectionObserver.instances.push(this);
  }

  observe = (target: Element) => {
    this.targets.add(target);
  };
  unobserve = (target: Element) => {
    this.targets.delete(target);
  };
  disconnect = () => {
    this.targets.clear();
  };
  takeRecords = (): IntersectionObserverEntry[] => [];

  /** Reports every watched element as in (or out of) view. */
  report(isIntersecting: boolean) {
    const entries = [...this.targets].map(
      target =>
        ({
          target,
          isIntersecting,
          intersectionRatio: isIntersecting ? 1 : 0,
        }) as IntersectionObserverEntry
    );
    if (entries.length) this.callback(entries, this as unknown as IntersectionObserver);
  }

  static reportFor(element: Element, isIntersecting: boolean) {
    FakeIntersectionObserver.instances
      .filter(observer => [...observer.targets].some(target => element.contains(target)))
      .forEach(observer => observer.report(isIntersecting));
  }
}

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

let nextId = 0;
const imageItem = (imageId: string): IReferenceItem =>
  ({
    id: `item-${(nextId += 1)}`,
    type: 'image',
    x: 0,
    y: 0,
    width: 100,
    height: 80,
    z_index: 1,
    data: { image_id: imageId },
  }) as IReferenceItem;

const renderImage = (imageId: string) =>
  render(
    <BoardItemView
      item={imageItem(imageId)}
      projectId="p1"
      isEditing={false}
      imageAlt="Reference image"
      defaultColor="#000"
      onCommitText={() => undefined}
    />
  );

describe('BoardItemView images', () => {
  const originalObserver = globalThis.IntersectionObserver;
  const originalCreateUrl = URL.createObjectURL;

  beforeEach(() => {
    vi.clearAllMocks();
    FakeIntersectionObserver.instances = [];
    globalThis.IntersectionObserver =
      FakeIntersectionObserver as unknown as typeof IntersectionObserver;
    URL.createObjectURL = vi.fn(() => 'blob:image');
  });

  afterEach(() => {
    globalThis.IntersectionObserver = originalObserver;
    URL.createObjectURL = originalCreateUrl;
  });

  it('does not fetch an image off screen until it comes into view', async () => {
    vi.mocked(api.getImage).mockResolvedValue(new Blob(['x'], { type: 'image/png' }));
    const { container } = renderImage('offscreen-1');

    await act(async () => undefined);
    expect(api.getImage).not.toHaveBeenCalled();
    expect(container.querySelector('img')).toBeNull();

    // Still out of view: nothing is fetched.
    act(() => FakeIntersectionObserver.reportFor(container, false));
    expect(api.getImage).not.toHaveBeenCalled();

    act(() => FakeIntersectionObserver.reportFor(container, true));
    await waitFor(() =>
      expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:image')
    );
    expect(api.getImage).toHaveBeenCalledTimes(1);
    expect(api.getImage).toHaveBeenCalledWith('p1', 'offscreen-1');
    // The observer is told to load a little ahead of the visible area.
    expect(FakeIntersectionObserver.instances[0].rootMargin).toBe('100%');
  });

  it('loads at once where the browser has no IntersectionObserver', async () => {
    vi.mocked(api.getImage).mockResolvedValue(new Blob(['x'], { type: 'image/png' }));
    // @ts-expect-error -- removing the API, as in an environment without it.
    delete globalThis.IntersectionObserver;

    const { container } = renderImage('no-observer-1');

    await waitFor(() => expect(container.querySelector('img')).not.toBeNull());
    expect(api.getImage).toHaveBeenCalledWith('p1', 'no-observer-1');
  });

  it('keeps the error look for a missing image, and asks again when it comes back into view', async () => {
    vi.mocked(api.getImage).mockRejectedValue(httpError(404));
    const { container } = renderImage('missing-1');

    act(() => FakeIntersectionObserver.reportFor(container, true));
    await waitFor(() =>
      expect(
        (container.querySelector('[data-item-id] > div') as HTMLElement).style.background
      ).toBe('rgba(229, 57, 53, 0.15)')
    );
    // A 404 is not retried.
    expect(api.getImage).toHaveBeenCalledTimes(1);

    // Panned away and back: the board tries the image again, and this time it is there.
    vi.mocked(api.getImage).mockResolvedValue(new Blob(['x'], { type: 'image/png' }));
    act(() => FakeIntersectionObserver.reportFor(container, false));
    act(() => FakeIntersectionObserver.reportFor(container, true));
    await waitFor(() => expect(container.querySelector('img')).not.toBeNull());
    expect(api.getImage).toHaveBeenCalledTimes(2);
  });
});
