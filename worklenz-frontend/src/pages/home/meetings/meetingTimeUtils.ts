import { useEffect, useState } from 'react';

export interface IRemainingTimeInfo {
  remainingSeconds: number;
  isExpired: boolean;
  isEndingSoon: boolean;
  formatted: string;
}

export const computeRemainingTime = (expiresAtIso: string, nowMs = Date.now()): IRemainingTimeInfo => {
  const targetMs = new Date(expiresAtIso).getTime();
  const diffSeconds = Math.max(0, Math.floor((targetMs - nowMs) / 1000));

  const hours = Math.floor(diffSeconds / 3600);
  const minutes = Math.floor((diffSeconds % 3600) / 60);
  const seconds = diffSeconds % 60;

  const pad = (val: number) => String(val).padStart(2, '0');
  const formatted =
    hours > 0
      ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
      : `${pad(minutes)}:${pad(seconds)}`;

  return {
    remainingSeconds: diffSeconds,
    isExpired: diffSeconds <= 0,
    isEndingSoon: diffSeconds > 0 && diffSeconds <= 300,
    formatted,
  };
};

export const useMeetingCountdown = (expiresAtIso: string | null | undefined): IRemainingTimeInfo => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!expiresAtIso) return;
    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [expiresAtIso]);

  if (!expiresAtIso) {
    return {
      remainingSeconds: 0,
      isExpired: true,
      isEndingSoon: false,
      formatted: '00:00',
    };
  }

  return computeRemainingTime(expiresAtIso, nowMs);
};

export interface IMeetingMinutes {
  minutesLeft: number;
  isExpired: boolean;
  isEndingSoon: boolean;
}

/**
 * The coarse view of the countdown (whole minutes, ending soon, expired). It checks every second
 * but only changes when one of those does, so a whole room doesn't redraw every second; use
 * useMeetingCountdown inside the small clock that shows seconds.
 */
export const useMeetingMinutes = (expiresAtIso: string | null | undefined): IMeetingMinutes => {
  const read = (): string => {
    if (!expiresAtIso) return '0|1|0';
    const info = computeRemainingTime(expiresAtIso, Date.now());
    return `${Math.ceil(info.remainingSeconds / 60)}|${info.isExpired ? 1 : 0}|${info.isEndingSoon ? 1 : 0}`;
  };
  const [key, setKey] = useState(read);

  useEffect(() => {
    if (!expiresAtIso) return;
    const tick = () => {
      const info = computeRemainingTime(expiresAtIso, Date.now());
      // Same string → React skips the re-render.
      setKey(`${Math.ceil(info.remainingSeconds / 60)}|${info.isExpired ? 1 : 0}|${info.isEndingSoon ? 1 : 0}`);
    };
    tick();
    const intervalId = window.setInterval(tick, 1000);
    return () => window.clearInterval(intervalId);
  }, [expiresAtIso]);

  const [minutes, expired, soon] = key.split('|');
  return {
    minutesLeft: Math.max(0, Number(minutes)),
    isExpired: expired === '1',
    isEndingSoon: soon === '1',
  };
};
