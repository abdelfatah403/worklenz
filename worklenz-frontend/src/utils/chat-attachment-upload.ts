import taskAttachmentsApiService from '@/api/tasks/task-attachments.api.service';

/** Per-file ceiling for inbox chat attachments (matches the backend, Business plan). */
export const CHAT_MAX_UPLOAD_BYTES = 6 * 1024 * 1024 * 1024;

/** Files up to these sizes can still use the legacy base64 upload as a fallback. */
const LEGACY_MAX_BYTES = 10 * 1024 * 1024;
const LEGACY_MAX_VIDEO_BYTES = 35 * 1024 * 1024;

export const readFileAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });

export const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`;
};

interface DirectUploadOptions<TResult> {
  file: File;
  /** Step 1 — ask the backend for a presigned PUT URL. */
  presign: () => Promise<{ upload_url: string; key: string }>;
  /** Step 3 — have the backend verify the object landed in storage. */
  confirm: (key: string) => Promise<TResult>;
  /** Used only when direct upload fails and the file is small enough for base64. */
  legacyUpload?: () => Promise<TResult>;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

/**
 * Uploads a chat attachment straight to object storage (presign → PUT → confirm)
 * so the file never travels through the API as base64. That is what lifts the
 * old 10 MB / 35 MB caps. If the direct path is unavailable (e.g. local storage
 * without presigned URLs) small files fall back to the legacy base64 endpoint;
 * large files surface the original error.
 */
export const uploadChatAttachment = async <TResult>({
  file,
  presign,
  confirm,
  legacyUpload,
  onProgress,
  signal,
}: DirectUploadOptions<TResult>): Promise<TResult> => {
  try {
    const { upload_url, key } = await presign();
    await taskAttachmentsApiService.uploadDirect(upload_url, file, onProgress, signal);
    return await confirm(key);
  } catch (error) {
    const legacyLimit = file.type.startsWith('video/') ? LEGACY_MAX_VIDEO_BYTES : LEGACY_MAX_BYTES;
    const wasCancelled = signal?.aborted === true;
    if (legacyUpload && !wasCancelled && file.size <= legacyLimit) {
      return legacyUpload();
    }
    throw error;
  }
};
