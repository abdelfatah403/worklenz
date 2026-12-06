import projectFilesApiService from '@/api/projects/project-files.api.service';
import logger from '@/utils/errorLogger';

/**
 * App-wide manager for project file uploads.
 *
 * Uploads live here (not in the Files page component) so they keep running —
 * and keep reporting progress — while the user navigates elsewhere in Worklenz.
 * It is a plain module-level store because `File` handles and `AbortController`s
 * are not serializable and so don't belong in Redux.
 */

export type UploadJobStatus = 'queued' | 'uploading' | 'done' | 'error' | 'cancelled';
export type UploadErrorKind = 'tooLarge' | 'expired' | 'other';

export interface UploadJob {
  id: string;
  projectId: string;
  projectName?: string;
  fileName: string;
  size: number;
  status: UploadJobStatus;
  percent: number;
  errorKind?: UploadErrorKind;
  errorMessage?: string;
}

export interface UploadCompletedEvent {
  job: UploadJob;
}

interface JobRuntime {
  file: File;
  controller: AbortController | null;
}

const MAX_CONCURRENT_UPLOADS = 2;

let jobs: UploadJob[] = [];
const runtimes = new Map<string, JobRuntime>();
const storeListeners = new Set<() => void>();
const completedListeners = new Set<(event: UploadCompletedEvent) => void>();

const emitChange = () => storeListeners.forEach(listener => listener());

const patchJob = (id: string, patch: Partial<UploadJob>) => {
  jobs = jobs.map(job => (job.id === id ? { ...job, ...patch } : job));
  emitChange();
};

const getJob = (id: string) => jobs.find(job => job.id === id);

const classifyError = (error: unknown): { kind: UploadErrorKind; message?: string } => {
  const axiosMessage = (error as { response?: { data?: { message?: string } } })?.response?.data
    ?.message;
  const message = axiosMessage || (error instanceof Error ? error.message : undefined);
  const lower = message?.toLowerCase() ?? '';
  if (lower.includes('max file size')) return { kind: 'tooLarge', message };
  if (lower.includes('expired')) return { kind: 'expired', message };
  return { kind: 'other', message };
};

const runJob = async (id: string) => {
  const runtime = runtimes.get(id);
  const job = getJob(id);
  if (!runtime || !job) return;

  const controller = new AbortController();
  runtime.controller = controller;
  patchJob(id, { status: 'uploading', percent: 0, errorKind: undefined, errorMessage: undefined });

  try {
    // Step 1 — presigned URL (metadata only, no file bytes)
    const presign = await projectFilesApiService.presign(
      job.projectId,
      runtime.file.name,
      runtime.file.size,
      runtime.file.type || 'application/octet-stream'
    );
    if (!presign.done || !presign.body) {
      throw new Error(presign.message || 'Failed to initiate upload');
    }

    // Step 2 — PUT straight to storage with real progress
    await projectFilesApiService.uploadDirect(
      presign.body.upload_url,
      runtime.file,
      percent => patchJob(id, { percent }),
      controller.signal
    );

    // Step 3 — let the backend verify and activate the record
    const confirm = await projectFilesApiService.confirm(job.projectId, presign.body.file_id);
    if (!confirm.done) throw new Error(confirm.message || 'Upload confirmation failed');

    patchJob(id, { status: 'done', percent: 100 });
    const finished = getJob(id);
    if (finished) completedListeners.forEach(listener => listener({ job: finished }));
  } catch (error) {
    if (controller.signal.aborted) {
      patchJob(id, { status: 'cancelled' });
    } else {
      const { kind, message } = classifyError(error);
      logger.error('Error uploading project file', error);
      patchJob(id, { status: 'error', errorKind: kind, errorMessage: message });
    }
  } finally {
    runtime.controller = null;
    pump();
  }
};

/** Start queued jobs until the concurrency limit is reached. */
const pump = () => {
  let active = jobs.filter(job => job.status === 'uploading').length;
  for (const job of jobs) {
    if (active >= MAX_CONCURRENT_UPLOADS) break;
    if (job.status === 'queued') {
      active += 1;
      void runJob(job.id);
    }
  }
};

export const projectFileUploadManager = {
  enqueue(projectId: string, projectName: string | undefined, files: File[]) {
    const created: UploadJob[] = files.map(file => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      runtimes.set(id, { file, controller: null });
      return {
        id,
        projectId,
        projectName,
        fileName: file.name,
        size: file.size,
        status: 'queued',
        percent: 0,
      };
    });
    jobs = [...jobs, ...created];
    emitChange();
    pump();
  },

  /** Cancels a running upload, or drops a queued one. */
  cancel(id: string) {
    const job = getJob(id);
    if (!job) return;
    if (job.status === 'uploading') {
      runtimes.get(id)?.controller?.abort();
    } else if (job.status === 'queued') {
      patchJob(id, { status: 'cancelled' });
    }
  },

  retry(id: string) {
    const job = getJob(id);
    if (!job || (job.status !== 'error' && job.status !== 'cancelled')) return;
    patchJob(id, { status: 'queued', percent: 0, errorKind: undefined, errorMessage: undefined });
    pump();
  },

  /** Removes finished/failed/cancelled entries from the panel. */
  clearFinished() {
    const keep = jobs.filter(job => job.status === 'queued' || job.status === 'uploading');
    [...runtimes.keys()].forEach(id => {
      if (!keep.some(job => job.id === id)) runtimes.delete(id);
    });
    jobs = keep;
    emitChange();
  },

  subscribe(listener: () => void) {
    storeListeners.add(listener);
    return () => {
      storeListeners.delete(listener);
    };
  },

  getSnapshot(): UploadJob[] {
    return jobs;
  },

  /** Fires once per file after the backend has confirmed it. */
  onJobCompleted(listener: (event: UploadCompletedEvent) => void) {
    completedListeners.add(listener);
    return () => {
      completedListeners.delete(listener);
    };
  },
};
