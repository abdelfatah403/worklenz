/**
 * A user-entered link that is safe to render as a clickable `href`: an absolute http(s) URL, or null
 * (empty, malformed or another scheme such as `javascript:`).
 */
export const toSafeExternalUrl = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  if (!trimmed) return null;

  try {
    const url = new URL(trimmed);
    return url.protocol === 'http:' || url.protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
};

/** Form validator for an optional http(s) link field (empty passes). */
export const isValidOptionalExternalUrl = (value: string | null | undefined): boolean =>
  !value?.trim() || toSafeExternalUrl(value) !== null;
