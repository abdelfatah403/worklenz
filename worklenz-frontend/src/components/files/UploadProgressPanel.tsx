import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckCircleFilled,
  CloseCircleFilled,
  CloseOutlined,
  DownOutlined,
  ReloadOutlined,
  UpOutlined,
} from '@ant-design/icons';
import { Button, Flex, Progress, Tooltip, Typography, message, theme } from '@/shared/antd-imports';
import {
  projectFileUploadManager,
  UploadJob,
} from '@/services/project-file-upload-manager';
import { useMixpanelTracking } from '@/hooks/useMixpanelTracking';
import { evt_file_uploaded } from '@/shared/worklenz-analytics-events';
import { getFileType } from '@/types/mixpanel-events.types';

const PANEL_WIDTH = 360;

const formatBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
};

const isActive = (job: UploadJob) => job.status === 'queued' || job.status === 'uploading';

/**
 * Floating, minimizable upload progress panel. Mounted once in MainLayout so it
 * survives route changes and uploads keep going while the user works elsewhere.
 */
export const UploadProgressPanel = memo(() => {
  const { t } = useTranslation('project-view-files');
  const { token } = theme.useToken();
  const { trackMixpanelEvent } = useMixpanelTracking();
  const [isMinimized, setIsMinimized] = useState(false);

  const jobs = useSyncExternalStore(
    projectFileUploadManager.subscribe,
    projectFileUploadManager.getSnapshot
  );

  const activeJobs = useMemo(() => jobs.filter(isActive), [jobs]);
  const hasActive = activeJobs.length > 0;
  const doneCount = jobs.filter(job => job.status === 'done').length;
  const errorCount = jobs.filter(job => job.status === 'error').length;

  // Size-weighted progress across everything that is still expected to finish.
  const overallPercent = useMemo(() => {
    const relevant = jobs.filter(job => job.status !== 'error' && job.status !== 'cancelled');
    const total = relevant.reduce((sum, job) => sum + job.size, 0);
    if (!total) return 0;
    const uploaded = relevant.reduce((sum, job) => sum + (job.size * job.percent) / 100, 0);
    return Math.min(100, Math.floor((uploaded / total) * 100));
  }, [jobs]);

  useEffect(
    () =>
      projectFileUploadManager.onJobCompleted(({ job }) => {
        trackMixpanelEvent(evt_file_uploaded, { file_type: getFileType(job.fileName) });
      }),
    [trackMixpanelEvent]
  );

  // Warn before closing the tab while bytes are still in flight.
  useEffect(() => {
    if (!hasActive) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasActive]);

  // New uploads should be visible again even if the previous batch was minimized.
  const prevActiveCount = useRef(0);
  useEffect(() => {
    if (activeJobs.length > prevActiveCount.current && prevActiveCount.current === 0) {
      setIsMinimized(false);
    }
    prevActiveCount.current = activeJobs.length;
  }, [activeJobs.length]);

  // One toast when a batch finishes, so a minimized panel still gets noticed.
  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !hasActive) {
      if (errorCount > 0) {
        message.error(t('uploadFailed', { defaultValue: 'Upload failed. Please try again.' }));
      } else if (doneCount > 0) {
        message.success(t('uploadSuccess', { defaultValue: 'Files uploaded successfully.' }));
      }
    }
    wasActive.current = hasActive;
  }, [hasActive, doneCount, errorCount, t]);

  if (jobs.length === 0) return null;

  const title = hasActive
    ? t('uploadingFiles', {
        defaultValue: 'Uploading {{count}} file(s)',
        count: activeJobs.length,
      })
    : errorCount > 0
      ? t('uploadsFinishedWithErrors', { defaultValue: 'Some uploads failed' })
      : t('uploadsComplete', { defaultValue: 'Uploads complete' });

  const getErrorLabel = (job: UploadJob) => {
    if (job.errorKind === 'tooLarge') return t('fileTooLargeLabel', { defaultValue: 'File too large' });
    if (job.errorKind === 'expired') {
      return t('uploadExpired', { defaultValue: 'Upload session expired. Please try again.' });
    }
    return job.errorMessage || t('uploadFailedShort', { defaultValue: 'Upload failed' });
  };

  const renderJob = (job: UploadJob) => {
    const canCancel = isActive(job);
    const canRetry = job.status === 'error' || job.status === 'cancelled';

    return (
      <Flex
        key={job.id}
        gap={8}
        align="center"
        style={{ padding: '8px 12px', borderTop: `1px solid ${token.colorBorderSecondary}` }}
      >
        <Flex vertical style={{ flex: 1, minWidth: 0 }} gap={2}>
          <Typography.Text style={{ fontSize: 13 }} ellipsis={{ tooltip: job.fileName }}>
            {job.fileName}
          </Typography.Text>
          {job.status === 'uploading' || job.status === 'queued' ? (
            <>
              <Progress
                percent={job.percent}
                size="small"
                showInfo={false}
                status="active"
                aria-label={job.fileName}
              />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {job.status === 'queued'
                  ? t('uploadQueued', { defaultValue: 'Waiting…' })
                  : `${job.percent}% · ${formatBytes(job.size)}`}
              </Typography.Text>
            </>
          ) : (
            <Typography.Text
              type={job.status === 'error' ? 'danger' : 'secondary'}
              style={{ fontSize: 12 }}
            >
              {job.status === 'done'
                ? `${t('uploadedLabel', { defaultValue: 'Uploaded' })} · ${formatBytes(job.size)}`
                : job.status === 'cancelled'
                  ? t('uploadCancelled', { defaultValue: 'Cancelled' })
                  : getErrorLabel(job)}
            </Typography.Text>
          )}
        </Flex>

        {job.status === 'done' && <CheckCircleFilled style={{ color: token.colorSuccess }} />}
        {job.status === 'error' && <CloseCircleFilled style={{ color: token.colorError }} />}
        {canRetry && (
          <Tooltip title={t('retryUpload', { defaultValue: 'Retry' })}>
            <Button
              type="text"
              size="small"
              icon={<ReloadOutlined />}
              aria-label={t('retryUpload', { defaultValue: 'Retry' })}
              onClick={() => projectFileUploadManager.retry(job.id)}
            />
          </Tooltip>
        )}
        {canCancel && (
          <Tooltip title={t('cancelUpload', { defaultValue: 'Cancel upload' })}>
            <Button
              type="text"
              size="small"
              icon={<CloseOutlined />}
              aria-label={t('cancelUpload', { defaultValue: 'Cancel upload' })}
              onClick={() => projectFileUploadManager.cancel(job.id)}
            />
          </Tooltip>
        )}
      </Flex>
    );
  };

  return (
    <div
      role="region"
      aria-label={t('uploadsPanelLabel', { defaultValue: 'File uploads' })}
      style={{
        position: 'fixed',
        right: 16,
        bottom: 'calc(16px + var(--mobile-nav-height, 0px))',
        zIndex: 1050,
        width: `min(${PANEL_WIDTH}px, calc(100vw - 32px))`,
        background: token.colorBgElevated,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: 8,
        boxShadow: token.boxShadowSecondary,
        overflow: 'hidden',
      }}
    >
      <Flex align="center" gap={8} style={{ padding: '10px 12px' }}>
        <Flex vertical style={{ flex: 1, minWidth: 0 }} gap={4}>
          <Typography.Text strong style={{ fontSize: 14 }} ellipsis>
            {title}
          </Typography.Text>
          {/* Visible even when minimized so progress is never hidden. */}
          {hasActive && isMinimized && (
            <Progress percent={overallPercent} size="small" status="active" />
          )}
        </Flex>
        <Tooltip
          title={
            isMinimized
              ? t('expandUploads', { defaultValue: 'Expand' })
              : t('minimizeUploads', { defaultValue: 'Minimize' })
          }
        >
          <Button
            type="text"
            size="small"
            aria-expanded={!isMinimized}
            aria-label={
              isMinimized
                ? t('expandUploads', { defaultValue: 'Expand' })
                : t('minimizeUploads', { defaultValue: 'Minimize' })
            }
            icon={isMinimized ? <UpOutlined /> : <DownOutlined />}
            onClick={() => setIsMinimized(prev => !prev)}
          />
        </Tooltip>
        {!hasActive && (
          <Tooltip title={t('dismissUploads', { defaultValue: 'Dismiss' })}>
            <Button
              type="text"
              size="small"
              icon={<CloseOutlined />}
              aria-label={t('dismissUploads', { defaultValue: 'Dismiss' })}
              onClick={() => projectFileUploadManager.clearFinished()}
            />
          </Tooltip>
        )}
      </Flex>

      {!isMinimized && (
        <div style={{ maxHeight: 280, overflowY: 'auto' }}>{jobs.map(renderJob)}</div>
      )}
    </div>
  );
});

UploadProgressPanel.displayName = 'UploadProgressPanel';
