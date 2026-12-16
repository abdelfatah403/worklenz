import React, { useEffect, useState } from 'react';

/** "1:24:08" since the given time. */
export const formatElapsed = (startTime: string, now: number): string => {
  const seconds = Math.max(0, Math.floor((now - new Date(startTime).getTime()) / 1000)) || 0;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${Math.floor(seconds / 3600)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
};

interface RunningClockProps {
  startTime: string;
  /** How many other timers are running. */
  others: number;
}

/** A running timer's time, ticking on its own so the header doesn't render every second. */
const RunningClock: React.FC<RunningClockProps> = ({ startTime, others }) => {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <>
      <span className="header-timer__dot" />
      {formatElapsed(startTime, now)}
      {others > 0 && ` +${others}`}
    </>
  );
};

export default RunningClock;
