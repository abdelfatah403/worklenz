import { useEffect, useState } from 'react';
import apiClient from '@api/api-client';
import { API_BASE_URL } from '@/shared/constants';
import type { IServerResponse } from '@/types/common.types';
import type { ILinkPreview } from '@/types/link-preview.types';

const LINK = /https?:\/\/[^\s<>"']+/i;

/** The first link in a message (text or HTML), which is the one that gets a preview. */
export const getFirstLink = (content: string | null | undefined): string | null => {
  const link = LINK.exec(content ?? '')?.[0]
    .replace(/&amp;/gi, '&')
    .replace(/[.,;:!?)]+$/, '');
  if (!link) return null;
  try {
    const url = new URL(link);
    // An address still being typed, such as "https://exam".
    return /\.[^.\s]{2,}$/.test(url.hostname) ? link : null;
  } catch {
    return null;
  }
};

/** Links already asked for, so typing, sending and reading a message ask only once. */
const answers = new Map<string, ILinkPreview | null>();
const asking = new Map<string, Promise<ILinkPreview | null>>();

// A chat full of links asks for a few at a time.
const MAX_AT_ONCE = 4;
let active = 0;
const waiting: (() => void)[] = [];
const takeTurn = async () => {
  if (active >= MAX_AT_ONCE) await new Promise<void>(resolve => waiting.push(resolve));
  active += 1;
};
const giveTurn = () => {
  active -= 1;
  waiting.shift()?.();
};

const load = async (url: string): Promise<ILinkPreview | null> => {
  await takeTurn();
  try {
    const response = await apiClient.get<IServerResponse<ILinkPreview | null>>(`${API_BASE_URL}/link-previews`, {
      params: { url },
      // A link without a preview is not worth an error message.
      headers: { 'X-Silent-Request': '1' },
    });
    const preview = response.data.body ?? null;
    answers.set(url, preview);
    return preview;
  } catch {
    return null;
  } finally {
    asking.delete(url);
    giveTurn();
  }
};

/** The preview of a link: undefined while it loads, null when it has none. */
export const useLinkPreview = (url: string | null, known?: ILinkPreview | null): ILinkPreview | null | undefined => {
  const [loaded, setLoaded] = useState<{ url: string; preview: ILinkPreview | null }>();
  const answer = !url ? null : known !== undefined ? known : answers.get(url);
  const isUnknown = answer === undefined;

  useEffect(() => {
    if (!url || !isUnknown) return;
    let isCurrent = true;
    const request = asking.get(url) ?? load(url);
    asking.set(url, request);
    void request.then(preview => isCurrent && setLoaded({ url, preview }));
    return () => {
      isCurrent = false;
    };
  }, [url, isUnknown]);

  if (!isUnknown) return answer;
  return loaded?.url === url ? loaded?.preview : undefined;
};
