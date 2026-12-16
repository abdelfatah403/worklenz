import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mic, Pause, Play } from 'lucide-react';

import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import { formatDuration } from '@/utils/voice-recording';
import './voice-message-player.css';

/** Peaks kept per clip; the waveform shows as many as its width allows. */
const PEAK_COUNT = 240;
const BAR_PITCH_PX = 5;
const DEFAULT_BARS = 36;
const SPEEDS = [1, 1.5, 2];

interface VoiceMessagePlayerProps {
  src: string;
  /** Accessible name, e.g. the file name. */
  label?: string;
  /** Sender shown beside the clip, with a mic badge, as WhatsApp does. */
  avatarUrl?: string | null;
  avatarName?: string | null;
  /** Show the playback-speed toggle. */
  showSpeed?: boolean;
  className?: string;
}

/**
 * Deterministic stand-in waveform for when the audio can't be decoded (e.g. a
 * cross-origin file without CORS). Seeded by the URL so it is stable.
 */
const fallbackPeaks = (seed: string): number[] => {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  const out: number[] = [];
  for (let i = 0; i < PEAK_COUNT; i++) {
    hash = Math.imul(hash ^ (hash >>> 15), 2246822507) >>> 0;
    const n = (hash % 1000) / 1000;
    out.push(0.25 + 0.75 * Math.abs(Math.sin(i * 0.7 + n * 3)) * (0.5 + n * 0.5));
  }
  return out;
};

/** Reduces a decoded clip to PEAK_COUNT peak values in 0..1. */
const peaksFromBuffer = (buffer: AudioBuffer): number[] => {
  const data = buffer.getChannelData(0);
  const block = Math.max(1, Math.floor(data.length / PEAK_COUNT));
  const peaks: number[] = [];
  for (let i = 0; i < PEAK_COUNT; i++) {
    let max = 0;
    const startIndex = i * block;
    for (let j = startIndex; j < startIndex + block && j < data.length; j++) {
      const v = Math.abs(data[j]);
      if (v > max) max = v;
    }
    peaks.push(max);
  }
  const top = Math.max(...peaks, 0.01);
  return peaks.map(p => Math.max(0.08, p / top));
};

/** Squeezes the stored peaks into `count` bars, keeping the loudest of each group. */
const resample = (peaks: number[], count: number): number[] =>
  Array.from({ length: count }, (_, i) => {
    const from = Math.floor((i * peaks.length) / count);
    const to = Math.max(from + 1, Math.floor(((i + 1) * peaks.length) / count));
    return Math.max(...peaks.slice(from, to));
  });

/**
 * Voice-message player in the WhatsApp mould: the sender's avatar with a mic
 * badge (swapped for a speed toggle while playing), a play/pause triangle, a
 * seekable waveform with a knob, and the clip length underneath.
 */
const VoiceMessagePlayer = ({
  src,
  label,
  avatarUrl,
  avatarName,
  showSpeed = true,
  className,
}: VoiceMessagePlayerProps) => {
  const { t } = useTranslation('common');
  const audioRef = useRef<HTMLAudioElement>(null);
  const waveRef = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [peaks, setPeaks] = useState<number[] | null>(null);

  const fallback = useMemo(() => fallbackPeaks(src), [src]);
  const [barCount, setBarCount] = useState(DEFAULT_BARS);
  const bars = useMemo(() => resample(peaks || fallback, barCount), [peaks, fallback, barCount]);

  useEffect(() => {
    const wave = waveRef.current;
    if (!wave || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const fit = Math.floor(entry.contentRect.width / BAR_PITCH_PX);
      setBarCount(Math.min(PEAK_COUNT, Math.max(12, fit)));
    });
    observer.observe(wave);
    return () => observer.disconnect();
  }, []);

  // Real waveform when the clip can be fetched and decoded; otherwise the stand-in.
  useEffect(() => {
    let cancelled = false;
    setPeaks(null);
    if (typeof OfflineAudioContext === 'undefined' || typeof fetch === 'undefined') return;
    (async () => {
      try {
        const response = await fetch(src);
        if (!response.ok) return;
        const bytes = await response.arrayBuffer();
        // Offline: decoding needs no audio output, and live contexts are limited per page.
        const context = new OfflineAudioContext(1, 1, 44100);
        const decoded = await context.decodeAudioData(bytes);
        if (cancelled) return;
        setPeaks(peaksFromBuffer(decoded));
        if (Number.isFinite(decoded.duration)) setDuration(decoded.duration);
      } catch {
        /* keep the fallback */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [src]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    let probing = false;
    const onLoaded = () => {
      if (probing) return;
      if (Number.isFinite(audio.duration)) {
        setDuration(audio.duration);
        return;
      }
      // Chrome reports Infinity for MediaRecorder webm until it has seeked once.
      const fix = () => {
        audio.removeEventListener('timeupdate', fix);
        probing = false;
        audio.currentTime = 0;
        if (Number.isFinite(audio.duration)) setDuration(audio.duration);
      };
      probing = true;
      audio.addEventListener('timeupdate', fix);
      audio.currentTime = 1e101;
    };
    const onTime = () => {
      if (!probing) setCurrent(audio.currentTime);
    };
    const onEnd = () => {
      setPlaying(false);
      setCurrent(0);
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => setPlaying(false);
    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('durationchange', onLoaded);
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('ended', onEnd);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    return () => {
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('durationchange', onLoaded);
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('ended', onEnd);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      if (!audio.paused) audio.pause(); // a detached element would keep playing
    };
  }, []);

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = speed;
  }, [speed]);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) void audio.play().catch(() => setPlaying(false));
    else audio.pause();
  };

  const seekTo = (clientX: number) => {
    const audio = audioRef.current;
    const wave = waveRef.current;
    if (!audio || !wave || !duration) return;
    const rect = wave.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    audio.currentTime = ratio * duration;
    setCurrent(audio.currentTime);
  };

  const onWavePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    seekTo(event.clientX);
  };
  const onWavePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.buttons === 1) seekTo(event.clientX);
  };
  const onWaveKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const audio = audioRef.current;
    if (!audio || !duration) return;
    if (event.key === 'ArrowRight') audio.currentTime = Math.min(duration, audio.currentTime + 5);
    if (event.key === 'ArrowLeft') audio.currentTime = Math.max(0, audio.currentTime - 5);
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      toggle();
    }
  };

  const progress = duration ? Math.min(1, current / duration) : 0;
  const playedBars = Math.round(progress * bars.length);
  const playLabel = playing
    ? t('voicePlayerPause', { defaultValue: 'Pause' })
    : t('voicePlayerPlay', { defaultValue: 'Play' });
  const speedLabel = t('voicePlayerSpeed', { defaultValue: 'Playback speed' });
  const shownTime = playing || current > 0 ? current : duration;
  const hasAvatar = Boolean(avatarName || avatarUrl);

  return (
    <div
      className={`voice-player${hasAvatar ? '' : ' voice-player--compact'} ${className || ''}`}
      role="group"
      aria-label={label}
    >
      <audio ref={audioRef} src={src} preload="metadata" />
      {hasAvatar && (
        <div className="voice-player-side">
          {playing || current > 0 ? (
            <button
              type="button"
              className="voice-player-speed"
              aria-label={speedLabel}
              onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}
            >
              {speed}×
            </button>
          ) : (
            <span className="voice-player-avatar">
              <SingleAvatar
                avatarUrl={avatarUrl || undefined}
                name={avatarName || ''}
                size={44}
                marginRight={0}
              />
              <span className="voice-player-mic" aria-hidden>
                <Mic size="1.1em" />
              </span>
            </span>
          )}
        </div>
      )}
      <button type="button" className="voice-player-toggle" aria-label={playLabel} onClick={toggle}>
        {playing ? (
          <Pause size="1.1em" fill="currentColor" />
        ) : (
          <Play size="1.1em" fill="currentColor" />
        )}
      </button>
      <div className="voice-player-body">
        <div
          ref={waveRef}
          className="voice-player-wave"
          role="slider"
          tabIndex={0}
          aria-label={t('voicePlayerSeek', { defaultValue: 'Seek' })}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(current)}
          onPointerDown={onWavePointerDown}
          onPointerMove={onWavePointerMove}
          onKeyDown={onWaveKeyDown}
        >
          {bars.map((peak, index) => (
            <span
              key={index}
              className={`voice-player-bar${index < playedBars ? ' voice-player-bar--played' : ''}`}
              style={{ height: `${Math.max(3, Math.round(peak * 18))}px` }}
            />
          ))}
          <span className="voice-player-knob" style={{ left: `${progress * 100}%` }} aria-hidden />
        </div>
        <div className="voice-player-meta">
          <span className="voice-player-time">{formatDuration(Math.floor(shownTime))}</span>
          {!hasAvatar && showSpeed && (
            <button
              type="button"
              className="voice-player-speed voice-player-speed--inline"
              aria-label={speedLabel}
              onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}
            >
              {speed}×
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default VoiceMessagePlayer;
