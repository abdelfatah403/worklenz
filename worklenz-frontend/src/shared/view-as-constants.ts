/** "View as" server error codes (backend shared/view-as.ts) and the window events the API client fires for them. */
export const VIEW_AS_ERROR_CODES = {
  READ_ONLY: 'VIEW_AS_READ_ONLY',
  ENDED: 'VIEW_AS_ENDED',
} as const;

export const VIEW_AS_EVENTS = {
  READ_ONLY: 'worklenz:view-as-read-only',
  ENDED: 'worklenz:view-as-ended',
} as const;

/** The View as error code of a failed response body, if any. */
export const getViewAsErrorCode = (data: unknown): string | null => {
  if (!data || typeof data !== 'object') return null;
  const code = (data as { code?: unknown }).code;
  return code === VIEW_AS_ERROR_CODES.READ_ONLY || code === VIEW_AS_ERROR_CODES.ENDED ? code : null;
};
