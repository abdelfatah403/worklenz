import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AudioOutlined,
  DeleteOutlined,
  PauseOutlined,
  SendOutlined,
  CheckOutlined,
} from '@ant-design/icons';

import { Tooltip, message } from '@/shared/antd-imports';
import {
  VoiceRecorderError,
  VOICE_LEVEL_SAMPLES,
  useVoiceRecorder,
} from '@/hooks/useVoiceRecorder';
import { MAX_VOICE_SECONDS, formatDuration } from '@/utils/voice-recording';
import VoiceMessagePlayer from '@/components/common/voice-message-player/VoiceMessagePlayer';
import './voice-recorder.css';

interface VoiceRecorderButtonProps {
  /** Receives the finished recording as an audio file (queued, not yet sent). */
  onRecorded: (file: File) => void;
  /**
   * When given, the bar's send button hands the clip here instead of
   * `onRecorded`, so the parent can send it straight away.
   */
  onSend?: (file: File) => void;
  disabled?: boolean;
  maxSeconds?: number;
  /** Fires when recording starts (true) and ends or is discarded (false). */
  onRecordingChange?: (recording: boolean) => void;
  /** Extra class on the recording bar, e.g. to stretch it across the composer. */
  recordingClassName?: string;
}

/**
 * Microphone button for chat composers. Click to start recording a voice
 * message; while recording it becomes a WhatsApp-style bar with the elapsed
 * time, a live waveform, pause/resume, discard and send. The finished
 * recording is handed to `onSend` (direct send) or `onRecorded` (queued) as a
 * file so it goes out like any other attachment.
 */
export const VoiceRecorderButton: React.FC<VoiceRecorderButtonProps> = ({
  onRecorded,
  onSend,
  disabled = false,
  maxSeconds = MAX_VOICE_SECONDS,
  onRecordingChange,
  recordingClassName,
}) => {
  const { t } = useTranslation('common');
  // Which callback the next finished clip goes to: set right before stopping.
  const deliverRef = useRef<'queue' | 'send'>('queue');

  const errorMessages: Record<VoiceRecorderError, string> = {
    unsupported: t('voiceUnsupported', {
      defaultValue: 'Voice recording is not supported in this browser.',
    }),
    denied: t('voiceDenied', {
      defaultValue:
        'Microphone access was blocked. Allow the microphone for this site and try again.',
    }),
    'no-device': t('voiceNoDevice', { defaultValue: 'No microphone was found.' }),
    failed: t('voiceFailed', { defaultValue: 'Could not record the voice message.' }),
  };

  const { status, paused, seconds, levels, previewUrl, start, pause, resume, stop, cancel } =
    useVoiceRecorder({
      maxSeconds,
      onRecorded: file => {
        if (deliverRef.current === 'send' && onSend) onSend(file);
        else onRecorded(file);
        deliverRef.current = 'queue';
      },
      onError: error => void message.error(errorMessages[error]),
      onMaxReached: () =>
        void message.info(
          t('voiceMaxReached', {
            defaultValue: 'Maximum length reached ({{minutes}} min). The recording was stopped.',
            minutes: Math.round(maxSeconds / 60),
          })
        ),
    });

  const isRecording = status === 'recording';
  useEffect(() => {
    onRecordingChange?.(isRecording);
    // Unmounting mid-recording (e.g. the parent swaps this button out once the
    // clip is queued) must still report "stopped", or the parent stays locked.
    return () => {
      if (isRecording) onRecordingChange?.(false);
    };
  }, [isRecording, onRecordingChange]);

  if (isRecording) {
    const discardLabel = t('voiceCancel', { defaultValue: 'Discard recording' });
    const pauseLabel = paused
      ? t('voiceResume', { defaultValue: 'Resume recording' })
      : t('voicePause', { defaultValue: 'Pause recording' });
    const doneLabel = onSend
      ? t('voiceSend', { defaultValue: 'Send voice message' })
      : t('voiceStop', { defaultValue: 'Finish recording' });
    const finish = () => {
      deliverRef.current = onSend ? 'send' : 'queue';
      stop();
    };
    // Pad on the left so the wave fills the bar from the start.
    const bars = [...Array(Math.max(0, VOICE_LEVEL_SAMPLES - levels.length)).fill(0), ...levels];

    return (
      <div
        className={`voice-recorder-bar ${recordingClassName || ''}`}
        role="group"
        aria-label={t('voiceRecording', { defaultValue: 'Recording a voice message' })}
      >
        <Tooltip title={discardLabel}>
          <button
            type="button"
            className="voice-recorder-icon-btn"
            aria-label={discardLabel}
            onClick={cancel}
          >
            <DeleteOutlined />
          </button>
        </Tooltip>
        {paused && previewUrl ? (
          <VoiceMessagePlayer
            src={previewUrl}
            label={t('voicePreview', { defaultValue: 'Recording preview' })}
            showSpeed={false}
            className="voice-recorder-preview"
          />
        ) : (
          <>
            <span
              aria-hidden
              className={`voice-recorder-dot${paused ? ' voice-recorder-dot--paused' : ''}`}
            />
            <span role="timer" className="voice-recorder-timer">
              {formatDuration(seconds)}
            </span>
            <div
              aria-hidden
              className={`voice-recorder-wave${paused ? ' voice-recorder-wave--paused' : ''}`}
            >
              {bars.map((level, index) => (
                <span
                  key={index}
                  className="voice-recorder-wave-bar"
                  style={{ height: `${Math.max(3, Math.round(level * 26))}px` }}
                />
              ))}
            </div>
          </>
        )}
        <Tooltip title={pauseLabel}>
          <button
            type="button"
            className={`voice-recorder-icon-btn ${paused ? 'voice-recorder-resume' : 'voice-recorder-pause'}`}
            aria-label={pauseLabel}
            onClick={paused ? resume : pause}
          >
            {paused ? <AudioOutlined /> : <PauseOutlined />}
          </button>
        </Tooltip>
        <Tooltip title={doneLabel}>
          <button
            type="button"
            className="voice-recorder-icon-btn voice-recorder-send"
            aria-label={doneLabel}
            onClick={finish}
          >
            {onSend ? <SendOutlined /> : <CheckOutlined />}
          </button>
        </Tooltip>
      </div>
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
