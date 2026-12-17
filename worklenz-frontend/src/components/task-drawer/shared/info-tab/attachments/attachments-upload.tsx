import { LoadingOutlined, PlusOutlined } from '@/shared/antd-imports';
import React, { useRef } from 'react';
import { Loader2, Plus, UploadCloud } from 'lucide-react';
import { TFunction } from 'i18next';
import './attachments-upload.css';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useMixpanelTracking } from '@/hooks/useMixpanelTracking';
import { evt_file_uploaded } from '@/shared/worklenz-analytics-events';
import { getFileType } from '@/types/mixpanel-events.types';

interface AttachmentsUploadProps {
  t: TFunction;
  loadingTask: boolean;
  uploading: boolean;
  onFilesSelected: (files: File[]) => void;
  onUpgradeRequested?: () => void;
  maxFileSizeMb?: number;
  showUpgradeLink?: boolean;
  /** Task view: 'row' is a slim drop row (no files yet); 'link' a quiet "+ Add" beside the heading. */
  variant?: 'row' | 'tile' | 'link';
}

const AttachmentsUpload = ({
  t,
  loadingTask,
  uploading,
  onFilesSelected,
  onUpgradeRequested,
  maxFileSizeMb = 25,
  showUpgradeLink = true,
  variant,
}: AttachmentsUploadProps) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const { trackMixpanelEvent } = useMixpanelTracking();

  const busy = loadingTask || uploading;

  const emitFiles = (files: File[]) => {
    if (files.length === 0) return;
    files.forEach(file => {
      trackMixpanelEvent(evt_file_uploaded, { file_type: getFileType(file.name) });
    });
    onFilesSelected(files);
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files.length > 0) {
      emitFiles(Array.from(event.target.files));
      // Reset so the same file can be picked again in a later interaction.
      event.target.value = '';
    }
  };

  const handleClick = () => {
    if (!busy && fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  if (variant) {
    const input = (
      <input
        type="file"
        ref={fileInputRef}
        style={{ display: 'none' }}
        onChange={handleFileChange}
        disabled={busy}
        multiple
      />
    );
    if (variant === 'link') {
      return (
        <button type="button" className="attachments-header-link" onClick={handleClick} disabled={busy}>
          {input}
          {uploading ? <Loader2 size={14} className="attachments-spin" aria-hidden /> : <Plus size={14} aria-hidden />}
          {uploading
            ? t('taskInfoTab.attachments.uploading')
            : t('taskInfoTab.attachments.add', { defaultValue: 'Add' })}
        </button>
      );
    }
    if (variant === 'tile') {
      return (
        <button type="button" className="attachments-add-tile" onClick={handleClick} disabled={busy}>
          {input}
          {uploading ? <Loader2 size={18} className="attachments-spin" aria-hidden /> : <Plus size={18} aria-hidden />}
          <span>
            {uploading
              ? t('taskInfoTab.attachments.uploading')
              : t('taskInfoTab.attachments.add', { defaultValue: 'Add' })}
          </span>
        </button>
      );
    }
    return (
      <div className="attachments-drop-row">
        {input}
        <button type="button" className="attachments-drop-row__main" onClick={handleClick} disabled={busy}>
          {uploading ? <Loader2 size={18} className="attachments-spin" aria-hidden /> : <UploadCloud size={18} aria-hidden />}
          <span>
            {uploading
              ? t('taskInfoTab.attachments.uploading')
              : t('taskInfoTab.attachments.dropOrBrowse', { defaultValue: 'Drop files here or' })}{' '}
            {!uploading && <u>{t('taskInfoTab.attachments.browse', { defaultValue: 'browse' })}</u>}
          </span>
        </button>
        <span className="attachments-drop-row__hint">
          {t('taskInfoTab.attachments.maxFileSizeText', {
            maxSize: maxFileSizeMb,
            defaultValue: 'Max file size: {{maxSize}}MB',
          })}
          {showUpgradeLink && (
            <>
              {' · '}
              <button type="button" onClick={() => onUpgradeRequested?.()}>
                {t('taskInfoTab.attachments.upgrade', { defaultValue: 'Upgrade' })}
              </button>
            </>
          )}
        </span>
      </div>
    );
  }

  return (
    <div className="task-drawer-attachments-upload ant-upload-list ant-upload-list-picture-card">
      <div className="ant-upload ant-upload-select ant-upload-select-picture-card">
        <div
          className="ant-upload"
          tabIndex={0}
          role="button"
          onClick={handleClick}
          style={{
            backgroundColor: themeMode === 'dark' ? '#292929' : '#fafafa',
          }}
        >
          <input
            type="file"
            ref={fileInputRef}
            style={{ display: 'none' }}
            onChange={handleFileChange}
            disabled={busy}
            multiple
          />
          <div>
            {uploading ? <LoadingOutlined spin /> : <PlusOutlined />}
            <div
              style={{
                marginTop: '8px',
                fontSize: '11px',
                marginLeft: 'auto',
                marginRight: 'auto',
                paddingLeft: '8px',
                paddingRight: '8px',
              }}
            >
              {uploading
                ? t('taskInfoTab.attachments.uploading')
                : t('taskInfoTab.attachments.chooseOrDropFileToUpload')}
            </div>
            <div style={{ marginTop: 6, fontSize: 11, color: '#8c8c8c' }}>
              {t('taskInfoTab.attachments.maxFileSizeText', {
                maxSize: maxFileSizeMb,
                defaultValue: 'Max file size: {{maxSize}}MB',
              })}{' '}
              {showUpgradeLink && (
                <button
                  type="button"
                  onClick={event => {
                    event.stopPropagation();
                    onUpgradeRequested?.();
                  }}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#1677ff',
                    padding: 0,
                    cursor: 'pointer',
                    fontSize: 11,
                  }}
                >
                  {t('taskInfoTab.attachments.upgradeLinkText', {
                    defaultValue: 'Need larger uploads? Upgrade',
                  })}
                </button>
              )}
            </div>
            <div style={{ marginTop: 2, fontSize: 11, color: '#8c8c8c' }}>
              {t('taskInfoTab.attachments.pasteHint', {
                defaultValue: 'You can also paste a file with Ctrl+V',
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AttachmentsUpload;
