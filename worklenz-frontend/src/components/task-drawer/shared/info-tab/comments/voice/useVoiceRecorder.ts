import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_VOICE_SECONDS, pickRecordingFormat, voiceNoteFileName } from './voice-note';

export type VoiceRecording = { blob: Blob; fileName: string; seconds: number };
type RecorderError = 'unsupported' | 'denied' | 'failed';

/** Bars in the live meter; it always shows this many, filling the line. */
export const METER_BARS = 72;

/**
 * Records one voice note from the microphone. start() asks for the microphone; finish() stops and hands
 * the recording to onDone; cancel() throws it away. Stops by itself at MAX_VOICE_SECONDS.
 * levels holds the last few loudness readings (0–1) for a live meter.
 */
export const useVoiceRecorder = (onDone: (recording: VoiceRecording) => void) => {
  const [isRecording, setIsRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [error, setError] = useState<RecorderError | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const keepRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const release = useCallback(() => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    void audioContextRef.current?.close().catch(() => undefined);
    audioContextRef.current = null;
    recorderRef.current = null;
    setIsRecording(false);
    setLevels([]);
  }, []);

  const stop = useCallback((keep: boolean) => {
    keepRef.current = keep;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    else release();
  }, [release]);

  const start = useCallback(async () => {
    if (recorderRef.current) return;
    setError(null);
    const format = pickRecordingFormat();
    if (!format || !navigator.mediaDevices?.getUserMedia) {
      setError('unsupported');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (cause) {
      setError((cause as DOMException)?.name === 'NotAllowedError' ? 'denied' : 'failed');
      return;
    }

    try {
      const recorder = new MediaRecorder(stream, { mimeType: format.mimeType });
      streamRef.current = stream;
      recorderRef.current = recorder;
      chunksRef.current = [];
      keepRef.current = false;

      recorder.ondataavailable = event => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const length = (Date.now() - startedAtRef.current) / 1000;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || format.mimeType });
        release();
        if (keepRef.current && blob.size && length >= 0.5) {
          onDoneRef.current({ blob, fileName: voiceNoteFileName(length, format.extension), seconds: length });
        }
      };

      // A small meter: loudness sampled from the microphone a few times a second.
      const AudioContextClass =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      let readLevel: (() => number) | null = null;
      if (AudioContextClass) {
        const context = new AudioContextClass();
        const analyser = context.createAnalyser();
        analyser.fftSize = 256;
        context.createMediaStreamSource(stream).connect(analyser);
        const samples = new Uint8Array(analyser.fftSize);
        audioContextRef.current = context;
        readLevel = () => {
          analyser.getByteTimeDomainData(samples);
          let peak = 0;
          for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128));
          return Math.min(1, peak / 64);
        };
      }

      recorder.start(250);
      startedAtRef.current = Date.now();
      setSeconds(0);
      setIsRecording(true);
      timerRef.current = window.setInterval(() => {
        const elapsed = (Date.now() - startedAtRef.current) / 1000;
        setSeconds(elapsed);
        if (readLevel) {
          const level = readLevel();
          setLevels(previous => [...previous.slice(-(METER_BARS - 1)), level]);
        }
        if (elapsed >= MAX_VOICE_SECONDS) stop(true);
      }, 120);
    } catch {
      stream.getTracks().forEach(track => track.stop());
      release();
      setError('failed');
    }
  }, [release, stop]);

  // Leaving the task (or the page) mid-recording drops it and frees the microphone.
  useEffect(() => () => stop(false), [stop]);

  return {
    isRecording,
    seconds,
    levels,
    error,
    start,
    finish: () => stop(true),
    cancel: () => stop(false),
  };
};
