import React from 'react';
import { useTranslation } from 'react-i18next';
import { AudioOutlined, CheckOutlined, CloseOutlined } from '@ant-design/icons';

import { Button, Flex, Tooltip, Typography, message, theme } from '@/shared/antd-imports';
import { VoiceRecorderError, useVoiceRecorder } from '@/hooks/useVoiceRecorder';
import { MAX_VOICE_SECONDS, formatDuration } from '@/utils/voice-recording';

interface VoiceRecorderButtonProps {
  /** Receives the finished recording as an audio file. */
  onRecorded: (file: File) => void;
  disabled?: boolean;
  maxSeconds?: number;
}

/**
 * Microphone button for chat composers. Click to start recording a voice
 * message; while recording it shows the elapsed time with "discard" and
 * "done" buttons. The finished recording is handed to `onRecorded` as a file
 * so it is sent like any other attachment.
 */
export const VoiceRecorderButton: React.FC<VoiceRecorderButtonProps> = ({
  onRecorded,
  disabled = false,
  maxSeconds = MAX_VOICE_SECONDS,
}) => {
  const { t } = useTranslation('common');
  const { token } = theme.useToken();

  const errorMessages: Record<VoiceRecorderError, string> = {
    unsupported: t('voiceUnsupported', {
      defaultValue: 'Voice recording is not supported in this browser.',
    }),
    denied: t('voiceDenied', {
      defaultValue: 'Microphone access was blocked. Allow the microphone for this site and try again.',
    }),
    'no-device': t('voiceNoDevice', { defaultValue: 'No microphone was found.' }),
    failed: t('voiceFailed', { defaultValue: 'Could not record the voice message.' }),
  };

  const { status, seconds, start, stop, cancel } = useVoiceRecorder({
    maxSeconds,
    onRecorded,
    onError: error => void message.error(errorMessages[error]),
    onMaxReached: () =>
      void message.info(
        t('voiceMaxReached', {
          defaultValue: 'Maximum length reached ({{minutes}} min). The recording was stopped.',
          minutes: Math.round(maxSeconds / 60),
        })
      ),
  });

  if (status === 'recording') {
    const discardLabel = t('voiceCancel', { defaultValue: 'Discard recording' });
    const doneLabel = t('voiceStop', { defaultValue: 'Finish recording' });
    return (
      <Flex
        align="center"
        gap={6}
        role="group"
        aria-label={t('voiceRecording', { defaultValue: 'Recording a voice message' })}
        style={{
          flexShrink: 0,
          height: 36,
          padding: '0 6px 0 12px',
          borderRadius: 18,
          border: `1px solid ${token.colorErrorBorder}`,
          background: token.colorErrorBg,
        }}
      >
        <span
          aria-hidden
          className="voice-recorder-dot"
          style={{ width: 8, height: 8, borderRadius: '50%', background: token.colorError }}
        />
        <Typography.Text
          role="timer"
          style={{ fontVariantNumeric: 'tabular-nums', minWidth: 34, fontSize: 13 }}
        >
          {formatDuration(seconds)}
        </Typography.Text>
        <Tooltip title={discardLabel}>
          <Button
            type="text"
            size="small"
            shape="circle"
            icon={<CloseOutlined />}
            aria-label={discardLabel}
            onClick={cancel}
          />
        </Tooltip>
        <Tooltip title={doneLabel}>
          <Button
            type="primary"
            size="small"
            shape="circle"
            icon={<CheckOutlined />}
            aria-label={doneLabel}
            onClick={stop}
          />
        </Tooltip>
      </Flex>
    );
  }

  const recordLabel = t('voiceRecord', { defaultValue: 'Record a voice message' });
  return (
    <Tooltip title={recordLabel}>
      <button
        type="button"
        className="chat-attach-btn"
        onClick={() => void start()}
        disabled={disabled || status === 'requesting'}
        aria-label={recordLabel}
        style={{ flexShrink: 0 }}
      >
        <AudioOutlined style={{ fontSize: 18 }} />
      </button>
    </Tooltip>
  );
};
