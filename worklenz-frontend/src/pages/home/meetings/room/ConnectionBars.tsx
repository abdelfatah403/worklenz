import React from 'react';
import { useTranslation } from 'react-i18next';
import { useConnectionQualityIndicator } from '@livekit/components-react';
import { ConnectionQuality, type Participant } from 'livekit-client';

const LEVEL: Record<string, number> = {
  [ConnectionQuality.Excellent]: 3,
  [ConnectionQuality.Good]: 2,
  [ConnectionQuality.Poor]: 1,
  [ConnectionQuality.Lost]: 0,
};

/** Three small bars: green when good, amber when poor, red when the connection is lost. */
export const ConnectionBars: React.FC<{ participant: Participant }> = ({ participant }) => {
  const { t } = useTranslation('meetings');
  const { quality } = useConnectionQualityIndicator({ participant });
  if (quality === ConnectionQuality.Unknown) return null;
  const level = LEVEL[quality] ?? 0;
  const tone = level >= 2 ? 'is-good' : level === 1 ? 'is-poor' : 'is-lost';
  const label = t(`connection_${quality}`);
  return (
    <span className={`room-bars ${tone}`} role="img" aria-label={label} title={label}>
      {[1, 2, 3].map(i => (
        <i key={i} className={i <= level ? 'is-on' : ''} style={{ height: 3 + i * 3 }} />
      ))}
    </span>
  );
};
