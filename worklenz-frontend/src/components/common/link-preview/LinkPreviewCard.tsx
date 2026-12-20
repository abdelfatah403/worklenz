import React, { useState } from 'react';
import type { ILinkPreview } from '@/types/link-preview.types';
import { textDirection } from '@/utils/text-direction';
import { useLinkPreview } from './link-previews';
import './link-preview.css';

/** Wide enough to fill the top of the card; anything else sits small beside the text. */
const isWide = ({ image_width: width, image_height: height }: ILinkPreview) =>
  !!width && !!height && width >= 300 && width / height >= 1.2;

const PreviewText: React.FC<{ preview: ILinkPreview }> = ({ preview }) => (
  <span className="link-preview__text">
    {preview.title && (
      <b dir={textDirection(preview.title)}>{preview.title}</b>
    )}
    {preview.description && <span dir={textDirection(preview.description)}>{preview.description}</span>}
    <small>{preview.site_name}</small>
  </span>
);

interface LinkPreviewCardProps {
  url: string;
  /** The preview that came with the message; left out when the server has not read the link yet. */
  known?: ILinkPreview | null;
}

/** The page behind a message's link: picture, title and a line of text. A click opens it. */
export const LinkPreviewCard: React.FC<LinkPreviewCardProps> = ({ url, known }) => {
  const preview = useLinkPreview(url, known);
  const [hasNoImage, setHasNoImage] = useState(false);
  if (!preview) return null;
  const image = hasNoImage ? null : preview.image_url;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={`link-preview${image && isWide(preview) ? ' is-wide' : ''}`}
    >
      {image && (
        <img
          src={image}
          alt=""
          loading="lazy"
          style={isWide(preview) ? { aspectRatio: `${preview.image_width} / ${preview.image_height}` } : undefined}
          onError={() => setHasNoImage(true)}
        />
      )}
      <PreviewText preview={preview} />
    </a>
  );
};

interface LinkPreviewDraftProps {
  url: string;
  closeButton: React.ReactNode;
}

/** The same above the message box while the link is being written, with a button to leave it out. */
export const LinkPreviewDraft: React.FC<LinkPreviewDraftProps> = ({ url, closeButton }) => {
  const preview = useLinkPreview(url);
  const [hasNoImage, setHasNoImage] = useState(false);
  if (preview === null) return null;
  return (
    <div className="link-preview is-draft" aria-busy={preview === undefined}>
      {preview === undefined ? (
        <span className="link-preview__text">
          <i />
          <i />
        </span>
      ) : (
        <>
          {preview.image_url && !hasNoImage && (
            <img src={preview.image_url} alt="" onError={() => setHasNoImage(true)} />
          )}
          <PreviewText preview={preview} />
        </>
      )}
      {closeButton}
    </div>
  );
};
