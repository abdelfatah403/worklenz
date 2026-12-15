import React from 'react';
import { useTranslation } from 'react-i18next';
import { useLocalParticipant } from '@livekit/components-react';
import { DesktopOutlined } from '@ant-design/icons';
import { Button, Tooltip, message } from '@/shared/antd-imports';

/** Same check LiveKit's own control bar uses to decide whether to render its share button. */
const canShareScreenNatively = (): boolean =>
  typeof navigator !== 'undefined' &&
  !!navigator.mediaDevices &&
  typeof navigator.mediaDevices.getDisplayMedia === 'function';

/**
 * LiveKit's control bar hides "Share screen" on browsers without `getDisplayMedia`
 * (most phone and tablet browsers). This keeps the action visible there: it works where the
 * browser allows it, and otherwise explains why it can't instead of silently disappearing.
 * Renders nothing when the built-in button is already available.
 * Must be rendered inside <LiveKitRoom>.
 */
export const ScreenShareFallbackButton: React.FC = () => {
  const { t } = useTranslation('meetings');
  const { localParticipant, isScreenShareEnabled } = useLocalParticipant();

  if (canShareScreenNatively()) return null;

  const label = isScreenShareEnabled
    ? t('stopScreenShareButton', { defaultValue: 'Stop sharing' })
    : t('shareScreenButton', { defaultValue: 'Share screen' });

  const handleClick = async () => {
    if (!canShareScreenNatively()) {
      message.warning(
        t('screenShareUnsupportedToast', {
          defaultValue:
            "Your browser or device doesn't allow screen sharing. Join from a desktop browser to share your screen.",
        })
      );
      return;
    }

    try {
      await localParticipant.setScreenShareEnabled(!isScreenShareEnabled);
    } catch (error) {
      // The user dismissing the browser's picker is not an error worth reporting.
      if (error instanceof DOMException && error.name === 'NotAllowedError') return;
      message.error(t('screenShareFailedToast', { defaultValue: 'Could not start screen sharing' }));
    }
  };

  return (
    <div style={{ position: 'absolute', top: 12, right: 12, zIndex: 10 }}>
      <Tooltip title={label}>
        <Button
          type={isScreenShareEnabled ? 'primary' : 'default'}
          icon={<DesktopOutlined />}
          onClick={handleClick}
          aria-label={label}
          aria-pressed={isScreenShareEnabled}
        >
          <span className="hidden sm:inline">{label}</span>
        </Button>
      </Tooltip>
    </div>
  );
};
