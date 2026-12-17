import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Spin, Tooltip } from '@/shared/antd-imports';
import { Download, ExternalLink, FileQuestion, Loader2, X } from 'lucide-react';
import './FilePreviewModal.css';

type FileType = 'image' | 'video' | 'audio' | 'document' | 'unknown';

const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'ico', 'svg'];
const VIDEO_EXTS = ['mp4', 'webm', 'ogg'];
const AUDIO_EXTS = ['mp3', 'wav', 'm4a', 'aac', 'ogg'];

// We'll still call these "document", but treat PDF specially (direct iframe)
const DOC_EXTS = ['ppt', 'pptx', 'doc', 'docx', 'xls', 'xlsx', 'pdf'];

function getExt(name?: string, url?: string): string {
  const fromName = name?.split('.').pop()?.toLowerCase();
  if (fromName) return fromName;

  const fromUrl = url?.split('?')[0].split('.').pop()?.toLowerCase();
  return fromUrl || '';
}

function detectFileType(name?: string, url?: string): FileType {
  const ext = getExt(name, url);
  if (IMAGE_EXTS.includes(ext)) return 'image';
  if (VIDEO_EXTS.includes(ext)) return 'video';
  if (AUDIO_EXTS.includes(ext)) return 'audio';
  if (DOC_EXTS.includes(ext)) return 'document';
  return 'unknown';
}

interface FilePreviewModalProps {
  open: boolean;
  name?: string;
  url?: string;
  isLoading?: boolean;
  onClose: () => void;
  onDownload?: () => void;
  downloading?: boolean;
}

/**
 * Full-screen viewer for a file: name and actions on top, the file large on a dark backdrop.
 * Pictures zoom to full size on click; clicking the dark area or pressing Esc closes it.
 */
export const FilePreviewModal: React.FC<FilePreviewModalProps> = ({
  open,
  name,
  url,
  isLoading,
  onClose,
  onDownload,
  downloading,
}) => {
  const { t } = useTranslation('common');
  const fileType = detectFileType(name, url);
  const ext = getExt(name, url);
  const isPdf = ext === 'pdf';
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (!open) setZoomed(false);
  }, [open, url]);

  const closeOnBackdrop = (event: React.MouseEvent) => {
    if (event.target === event.currentTarget) onClose();
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      title={null}
      closable={false}
      width="100vw"
      style={{ top: 0, maxWidth: '100vw', margin: 0, paddingBottom: 0 }}
      rootClassName="file-viewer"
      destroyOnHidden
    >
      <div className="file-viewer__bar">
        <span className="file-viewer__name" title={name}>
          {name}
          {ext && <em>{ext.toUpperCase()}</em>}
        </span>
        <div className="file-viewer__actions">
          {onDownload && (
            <Tooltip title={t('filePreview.download', { defaultValue: 'Download' })}>
              <button
                type="button"
                className="file-viewer__btn"
                aria-label={t('filePreview.download', { defaultValue: 'Download' })}
                onClick={onDownload}
                disabled={downloading}
              >
                {downloading ? <Loader2 size={17} className="file-viewer__spin" aria-hidden /> : <Download size={17} aria-hidden />}
              </button>
            </Tooltip>
          )}
          {url && (
            <Tooltip title={t('filePreview.openInNewTab', { defaultValue: 'Open in new tab' })}>
              <a
                className="file-viewer__btn"
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('filePreview.openInNewTab', { defaultValue: 'Open in new tab' })}
              >
                <ExternalLink size={17} aria-hidden />
              </a>
            </Tooltip>
          )}
          <Tooltip title={t('filePreview.close', { defaultValue: 'Close' })}>
            <button
              type="button"
              className="file-viewer__btn"
              aria-label={t('filePreview.close', { defaultValue: 'Close' })}
              onClick={onClose}
            >
              <X size={19} aria-hidden />
            </button>
          </Tooltip>
        </div>
      </div>

      <div
        className={`file-viewer__stage is-${fileType}${zoomed ? ' is-zoomed' : ''}`}
        onClick={closeOnBackdrop}
      >
        {isLoading && <Spin size="large" />}

        {!isLoading && fileType === 'image' && url && (
          <img
            src={url}
            className="file-viewer__media"
            alt={name}
            onClick={() => setZoomed(value => !value)}
            title={
              zoomed
                ? t('filePreview.fit', { defaultValue: 'Click to fit the screen' })
                : t('filePreview.zoom', { defaultValue: 'Click to see full size' })
            }
          />
        )}

        {!isLoading && fileType === 'video' && url && (
          <video className="file-viewer__media" controls autoPlay>
            <source src={url} />
          </video>
        )}

        {!isLoading && fileType === 'audio' && url && (
          <div className="file-viewer__card">
            <audio controls autoPlay>
              <source src={url} />
            </audio>
          </div>
        )}

        {!isLoading && fileType === 'document' && url && (
          <iframe
            className="file-viewer__doc"
            title={name || 'Document preview'}
            src={
              isPdf ? url : `https://docs.google.com/viewer?url=${encodeURIComponent(url)}&embedded=true`
            }
          />
        )}

        {!isLoading && fileType === 'unknown' && (
          <div className="file-viewer__card">
            <FileQuestion size={40} aria-hidden />
            <p>
              {t('filePreview.notAvailable', { defaultValue: 'Preview is not available for this file type.' })}
            </p>
            {onDownload && (
              <button type="button" className="file-viewer__download" onClick={onDownload} disabled={downloading}>
                <Download size={16} aria-hidden />
                {t('filePreview.download', { defaultValue: 'Download' })}
              </button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};
