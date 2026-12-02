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
