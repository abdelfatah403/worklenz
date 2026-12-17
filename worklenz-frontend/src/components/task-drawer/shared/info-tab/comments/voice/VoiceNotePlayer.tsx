import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatClock, voiceNoteSeconds } from './voice-note';
import './voice-note.css';

const BAR_COUNT = 36;

/** Bar heights that look like a waveform; fixed per file so a note always looks the same. */
const barsFor = (seed: string) => {
  let hash = 2166136261;
  for (const char of seed) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return Array.from({ length: BAR_COUNT }, (_, index) => {
    hash = Math.imul(hash ^ index, 16777619);
    const wave = Math.sin((index / BAR_COUNT) * Math.PI);
    return 0.25 + 0.75 * (((hash >>> 0) % 1000) / 1000) * (0.45 + 0.55 * wave);
  });
};

/** A voice note in a comment: play/pause, a waveform you can click to jump, and the time. */
export const VoiceNotePlayer: React.FC<{ url: string; name?: string; id?: string }> = ({ url, name, id }) => {
  const { t } = useTranslation('task-drawer/task-drawer');
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [length, setLength] = useState(voiceNoteSeconds(name));
  const bars = useMemo(() => barsFor(id || url), [id, url]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onTime = () => setCurrent(audio.currentTime);
    const onMeta = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) setLength(audio.duration);
    };
    const onEnd = () => {
      setIsPlaying(false);
      setCurrent(0);
    };
    const onPause = () => setIsPlaying(false);
    const onPlay = () => setIsPlaying(true);
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('loadedmetadata', onMeta);
    audio.addEventListener('durationchange', onMeta);
    audio.addEventListener('ended', onEnd);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('play', onPlay);
    return () => {
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('loadedmetadata', onMeta);
      audio.removeEventListener('durationchange', onMeta);
      audio.removeEventListener('ended', onEnd);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('play', onPlay);
    };
  }, []);

  // Only one voice note plays at a time.
  useEffect(() => {
    const onOtherPlay = (event: Event) => {
      if (event.target !== audioRef.current && event.target instanceof HTMLAudioElement) audioRef.current?.pause();
    };
    document.addEventListener('play', onOtherPlay, true);
    return () => document.removeEventListener('play', onOtherPlay, true);
  }, []);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) void audio.play().catch(() => setIsPlaying(false));
    else audio.pause();
  };

  const seek = (event: React.MouseEvent<HTMLDivElement>) => {
    const audio = audioRef.current;
    if (!audio || !length) return;
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    audio.currentTime = ratio * length;
    setCurrent(audio.currentTime);
  };

  const progress = length ? Math.min(1, current / length) : 0;
  const playLabel = t('taskInfoTab.comments.playVoiceNote', { defaultValue: 'Play voice note' });
  const pauseLabel = t('taskInfoTab.comments.pauseVoiceNote', { defaultValue: 'Pause voice note' });

  return (
    <div className={`voice-note${isPlaying ? ' is-playing' : ''}`}>
      <audio ref={audioRef} src={url} preload="metadata" />
      <button type="button" className="voice-note__play" onClick={toggle} aria-label={isPlaying ? pauseLabel : playLabel}>
        {isPlaying ? <Pause size={15} fill="currentColor" aria-hidden /> : <Play size={15} fill="currentColor" aria-hidden />}
      </button>
      <div
        className="voice-note__wave"
        onClick={seek}
        role="slider"
        tabIndex={0}
        aria-label={t('taskInfoTab.comments.voiceNote', { defaultValue: 'Voice note' })}
        aria-valuemin={0}
        aria-valuemax={Math.round(length)}
        aria-valuenow={Math.round(current)}
        onKeyDown={event => {
          const audio = audioRef.current;
          if (!audio) return;
          if (event.key === 'ArrowRight') audio.currentTime = Math.min(length, audio.currentTime + 5);
          if (event.key === 'ArrowLeft') audio.currentTime = Math.max(0, audio.currentTime - 5);
          if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault();
            toggle();
          }
        }}
      >
        {bars.map((height, index) => (
          <i
            key={index}
            className={index / BAR_COUNT < progress ? 'is-played' : undefined}
            style={{ height: `${Math.round(height * 100)}%` }}
          />
        ))}
      </div>
      <span className="voice-note__time">{formatClock(isPlaying || current ? current : length)}</span>
    </div>
  );
};
