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

/** Waveform samples kept: enough 3px bars to fill the widest composer. */
export const VOICE_LEVEL_SAMPLES = 240;
const LEVEL_INTERVAL_MS = 100;

const errorFromException = (error: unknown): VoiceRecorderError => {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'no-device';
  return 'failed';
};

/**
 * Records a voice message from the microphone with the browser's MediaRecorder
 * and hands it back as a File, ready to go through the normal chat attachment
 * upload. Recording can be paused and resumed; while it runs, `levels` holds
 * the recent input volume (0..1) for a live waveform. The microphone is
 * released as soon as recording ends.
 */
export const useVoiceRecorder = ({
  maxSeconds = MAX_VOICE_SECONDS,
  onRecorded,
  onError,
  onMaxReached,
}: UseVoiceRecorderOptions) => {
  const [status, setStatus] = useState<VoiceRecorderStatus>('idle');
  const [paused, setPaused] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const pausedRef = useRef(false);
  // Elapsed time survives pauses: completed segments plus the running one.
  const accumulatedMsRef = useRef(0);
  const segmentStartRef = useRef(0);
  const shouldKeepRef = useRef(false);
  const isMountedRef = useRef(true);
  const callbacksRef = useRef({ onRecorded, onError, onMaxReached });
  useEffect(() => {
    callbacksRef.current = { onRecorded, onError, onMaxReached };
  });

  /** Swaps the paused-recording preview, freeing the previous object URL. */
  const replacePreview = useCallback((blob: Blob | null) => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = blob ? URL.createObjectURL(blob) : null;
    setPreviewUrl(previewUrlRef.current);
  }, []);

  const release = useCallback(() => {
    replacePreview(null);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
    analyserRef.current = null;
    void audioContextRef.current?.close().catch(() => undefined);
    audioContextRef.current = null;
    pausedRef.current = false;
    accumulatedMsRef.current = 0;
  }, [replacePreview]);

  const finish = useCallback((shouldKeep: boolean) => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    shouldKeepRef.current = shouldKeep;
    recorder.stop(); // `onstop` below builds the file (or discards it)
  }, []);

  /** Current input volume, 0..1, from the analyser (0 when unavailable). */
  const sampleLevel = (): number => {
    const analyser = analyserRef.current;
    if (!analyser) return 0;
    const data = new Uint8Array(analyser.fftSize);
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const centred = (data[i] - 128) / 128;
      sum += centred * centred;
    }
    const rms = Math.sqrt(sum / data.length);
    return Math.min(1, rms * 4); // speech RMS is small; scale so bars read well
  };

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

      // Waveform tap; optional, so a browser without Web Audio still records.
      if (typeof AudioContext !== 'undefined') {
        try {
          const context = new AudioContext();
          const analyser = context.createAnalyser();
          analyser.fftSize = 256;
          context.createMediaStreamSource(stream).connect(analyser);
          audioContextRef.current = context;
          analyserRef.current = analyser;
        } catch {
          analyserRef.current = null;
        }
      }

      recorder.ondataavailable = event => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
        // Paused: everything recorded so far is already a playable clip.
        if (pausedRef.current && recorder.state === 'paused' && chunksRef.current.length > 0) {
          const type = baseMimeType(recorder.mimeType || mimeType) || 'audio/webm';
          replacePreview(new Blob(chunksRef.current, { type }));
        }
      };
      recorder.onerror = () => {
        release();
        if (!isMountedRef.current) return;
        setStatus('idle');
        setPaused(false);
        callbacksRef.current.onError('failed');
      };
      recorder.onstop = () => {
        const type = baseMimeType(recorder.mimeType || mimeType) || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        const shouldKeep = shouldKeepRef.current;
        release();
        if (!isMountedRef.current) return;
        setStatus('idle');
        setPaused(false);
        setSeconds(0);
        setLevels([]);
        if (!shouldKeep) return;
        if (blob.size === 0) {
          callbacksRef.current.onError('failed');
          return;
        }
        callbacksRef.current.onRecorded(new File([blob], buildVoiceFileName(type), { type }));
      };

      recorder.start(1000);
      setSeconds(0);
      setLevels([]);
      setPaused(false);
      pausedRef.current = false;
      accumulatedMsRef.current = 0;
      segmentStartRef.current = Date.now();
      setStatus('recording');

      timerRef.current = setInterval(() => {
        if (pausedRef.current) return;
        const elapsedMs = accumulatedMsRef.current + (Date.now() - segmentStartRef.current);
        const elapsed = Math.floor(elapsedMs / 1000);
        setSeconds(elapsed);
        const level = sampleLevel();
        setLevels(prev => [...prev.slice(-(VOICE_LEVEL_SAMPLES - 1)), level]);
        if (elapsed >= maxSeconds) {
          callbacksRef.current.onMaxReached?.();
          finish(true);
        }
      }, LEVEL_INTERVAL_MS);
    } catch (error) {
      release();
      if (!isMountedRef.current) return;
      setStatus('idle');
      setPaused(false);
      callbacksRef.current.onError(errorFromException(error));
    }
  }, [finish, maxSeconds, release, replacePreview, status]);

  const pause = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== 'recording') return;
    recorder.pause();
    accumulatedMsRef.current += Date.now() - segmentStartRef.current;
    pausedRef.current = true;
    setPaused(true);
    recorder.requestData(); // flushes the tail; `ondataavailable` builds the preview
  }, []);

  const resume = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== 'paused') return;
    replacePreview(null);
    recorder.resume();
    segmentStartRef.current = Date.now();
    pausedRef.current = false;
    setPaused(false);
  }, [replacePreview]);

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
    paused,
    seconds,
    levels,
    /** Object URL of the recording so far, while paused. */
    previewUrl,
    start,
    pause,
    resume,
    /** Ends the recording and delivers it through `onRecorded`. */
    stop: useCallback(() => finish(true), [finish]),
    /** Ends the recording and throws it away. */
    cancel: useCallback(() => finish(false), [finish]),
  };
};
