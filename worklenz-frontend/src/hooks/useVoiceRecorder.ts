import { useCallback, useEffect, useRef, useState } from 'react';

import {
  MAX_VOICE_SECONDS,
  baseMimeType,
  buildVoiceFileName,
  pickRecordingMimeType,
} from '@/utils/voice-recording';

export type VoiceRecorderStatus = 'idle' | 'requesting' | 'recording';
export type VoiceRecorderError = 'unsupported' | 'denied' | 'no-device' | 'failed';

interface UseVoiceRecorderOptions {
  maxSeconds?: number;
  onRecorded: (file: File) => void;
  onError: (error: VoiceRecorderError) => void;
  /** Called when the recording was stopped because it reached `maxSeconds`. */
  onMaxReached?: () => void;
}

const errorFromException = (error: unknown): VoiceRecorderError => {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'no-device';
  return 'failed';
};

/**
 * Records a voice message from the microphone with the browser's MediaRecorder
 * and hands it back as a File, ready to go through the normal chat attachment
 * upload. The microphone is released as soon as recording ends.
 */
export const useVoiceRecorder = ({
  maxSeconds = MAX_VOICE_SECONDS,
  onRecorded,
  onError,
  onMaxReached,
}: UseVoiceRecorderOptions) => {
  const [status, setStatus] = useState<VoiceRecorderStatus>('idle');
  const [seconds, setSeconds] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const shouldKeepRef = useRef(false);
  const isMountedRef = useRef(true);
  const callbacksRef = useRef({ onRecorded, onError, onMaxReached });
  useEffect(() => {
    callbacksRef.current = { onRecorded, onError, onMaxReached };
  });

  const release = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
  }, []);

  const finish = useCallback((shouldKeep: boolean) => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    shouldKeepRef.current = shouldKeep;
    recorder.stop(); // `onstop` below builds the file (or discards it)
  }, []);

  const start = useCallback(async () => {
    if (status !== 'idle') return;
    if (
      typeof MediaRecorder === 'undefined' ||
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      callbacksRef.current.onError('unsupported');
      return;
    }

    setStatus('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!isMountedRef.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      streamRef.current = stream;

      const mimeType = pickRecordingMimeType();
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;
      chunksRef.current = [];

      recorder.ondataavailable = event => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        release();
        if (!isMountedRef.current) return;
        setStatus('idle');
        callbacksRef.current.onError('failed');
      };
      recorder.onstop = () => {
        const type = baseMimeType(recorder.mimeType || mimeType) || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        const shouldKeep = shouldKeepRef.current;
        release();
        if (!isMountedRef.current) return;
        setStatus('idle');
        setSeconds(0);
        if (!shouldKeep) return;
        if (blob.size === 0) {
          callbacksRef.current.onError('failed');
          return;
        }
        callbacksRef.current.onRecorded(new File([blob], buildVoiceFileName(type), { type }));
      };

      recorder.start(1000);
      setSeconds(0);
      setStatus('recording');

      const startedAt = Date.now();
      timerRef.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - startedAt) / 1000);
        setSeconds(elapsed);
        if (elapsed >= maxSeconds) {
          callbacksRef.current.onMaxReached?.();
          finish(true);
        }
      }, 250);
    } catch (error) {
      release();
      if (!isMountedRef.current) return;
      setStatus('idle');
      callbacksRef.current.onError(errorFromException(error));
    }
  }, [finish, maxSeconds, release, status]);

  // Leaving the chat mid-recording: stop and release the microphone.
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      const recorder = recorderRef.current;
      shouldKeepRef.current = false;
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      release();
    };
  }, [release]);

  return {
    status,
    seconds,
    start,
    /** Ends the recording and delivers it through `onRecorded`. */
    stop: useCallback(() => finish(true), [finish]),
    /** Ends the recording and throws it away. */
    cancel: useCallback(() => finish(false), [finish]),
  };
};
