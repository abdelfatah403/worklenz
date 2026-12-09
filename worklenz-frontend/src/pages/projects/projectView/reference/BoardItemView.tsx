import { CSSProperties, memo, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import projectReferenceBoardApiService from '@/api/projects/project-reference-board.api.service';
import { IReferenceItem } from '@/types/project/reference-board.types';
import { arrowHeadPath, pathFromPoints, smoothPathFromPoints } from './board-utils';
import { formatDuration } from './board-video';
import { loadBoardImage, useIsNearView } from './board-image-loader';

interface BoardItemViewProps {
  item: IReferenceItem;
  projectId: string;
  isEditing: boolean;
  imageAlt: string;
  /** Theme text color, used by items that have no color of their own. */
  defaultColor: string;
  onCommitText: (id: string, text: string) => void;
  /** False while a drawing tool is active: a video then ignores presses meant for the tool. */
  isInteractive?: boolean;
}

/** One item on the reference board, positioned in board (world) coordinates. */
export const BoardItemView = memo(
  ({
    item,
    projectId,
    isEditing,
    imageAlt,
    defaultColor,
    onCommitText,
    isInteractive = true,
  }: BoardItemViewProps) => {
    const { data } = item;
    const isPath = item.type === 'line' || item.type === 'draw';

    const box: CSSProperties = {
      position: 'absolute',
      left: item.x,
      top: item.y,
      width: Math.max(item.width, 1),
      height: Math.max(item.height, 1),
      boxSizing: 'border-box',
      // Lines and drawings are hit-tested on their stroke only, not their whole box.
      pointerEvents: isPath ? 'none' : 'auto',
      userSelect: 'none',
    };

    if (isPath) {
      const w = Math.max(item.width, 1);
      const h = Math.max(item.height, 1);
      const points = data.points ?? [];
      const d =
        item.type === 'draw'
          ? smoothPathFromPoints(points, item.width, item.height)
          : pathFromPoints(points, item.width, item.height);
      const strokeWidth = data.stroke_width ?? 2;
      const stroke = data.stroke ?? defaultColor;
      const head = data.arrow ? arrowHeadPath(points, item.width, item.height, strokeWidth * 5) : '';
      return (
        <div data-item-id={item.id} style={box}>
          <svg width={w} height={h} style={{ overflow: 'visible', display: 'block' }}>
            <path
              d={d}
              fill="none"
              stroke="transparent"
              strokeWidth={strokeWidth * 6}
              style={{ pointerEvents: 'stroke', cursor: 'move' }}
            />
            <path
              d={d}
              fill="none"
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ pointerEvents: 'none' }}
            />
            {head && (
              <path
                d={head}
                fill={stroke}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinejoin="round"
                style={{ pointerEvents: 'none' }}
              />
            )}
          </svg>
        </div>
      );
    }

    if (item.type === 'image') {
      return (
        <div data-item-id={item.id} style={{ ...box, cursor: 'move' }}>
          <BoardImage projectId={projectId} imageId={data.image_id} alt={imageAlt} />
        </div>
      );
    }

    if (item.type === 'video') {
      return (
        <div data-item-id={item.id} style={{ ...box, cursor: 'move' }}>
          <BoardVideo
            projectId={projectId}
            videoId={data.video_id}
            posterId={data.poster_id}
            duration={data.duration}
            unit={Math.max(1, Math.min(item.width, item.height))}
            isInteractive={isInteractive}
          />
        </div>
      );
    }

    const fontSize = data.font_size ?? 16;
    const textStyle: CSSProperties = {
      fontSize,
      lineHeight: 1.3,
      fontWeight: data.bold ? 600 : 400,
      color: data.color ?? (item.type === 'text' || item.type === 'frame' ? defaultColor : '#1a1a1a'),
      textAlign: data.align ?? (item.type === 'text' ? 'left' : 'center'),
      whiteSpace: 'pre-wrap',
      overflowWrap: 'anywhere',
    };

    let surface: CSSProperties = {};
    if (item.type === 'note') {
      surface = {
        background: data.fill ?? '#fff59d',
        boxShadow: `0 ${fontSize * 0.1}px ${fontSize * 0.4}px rgba(0,0,0,0.18)`,
        padding: fontSize * 0.6,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      };
    } else if (item.type === 'shape') {
      const isDiamond = data.shape === 'diamond';
      surface = {
        // A diamond is drawn as an SVG outline behind the text (see below).
        background: isDiamond ? 'transparent' : (data.fill ?? '#ffffff'),
        border: isDiamond ? undefined : `${data.stroke_width ?? 2}px solid ${data.stroke ?? '#595959'}`,
        borderRadius: data.shape === 'ellipse' ? '50%' : Math.min(item.width, item.height) * 0.12,
        padding: isDiamond ? `${item.height * 0.25}px ${item.width * 0.25}px` : fontSize * 0.4,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      };
    } else if (item.type === 'frame') {
      surface = {
        background: data.fill ?? '#ffffff',
        border: `${Math.max(1, fontSize * 0.06)}px solid rgba(0,0,0,0.15)`,
      };
    }

    const isFrame = item.type === 'frame';
    const isDiamond = item.type === 'shape' && data.shape === 'diamond';
    const sw = data.stroke_width ?? 2;

    return (
      <div data-item-id={item.id} style={{ ...box, ...surface, cursor: 'move' }}>
        {isDiamond && (
          <svg
            width={item.width}
            height={item.height}
            style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }}
          >
            <polygon
              points={`${item.width / 2},${sw / 2} ${item.width - sw / 2},${item.height / 2} ${item.width / 2},${item.height - sw / 2} ${sw / 2},${item.height / 2}`}
              fill={data.fill ?? '#ffffff'}
              stroke={data.stroke ?? '#595959'}
              strokeWidth={sw}
              strokeLinejoin="round"
            />
          </svg>
        )}
        {isEditing ? (
          <TextEditor
            initial={data.text ?? ''}
            style={{ ...textStyle, ...(isFrame ? frameTitleStyle(fontSize) : {}) }}
            isSingleLine={isFrame}
            onCommit={text => onCommitText(item.id, text)}
          />
        ) : (
          <div
            style={{
              ...textStyle,
              width: '100%',
              position: 'relative',
              ...(isFrame ? frameTitleStyle(fontSize) : {}),
            }}
          >
            {data.text}
          </div>
        )}
      </div>
    );
  }
);

BoardItemView.displayName = 'BoardItemView';

const frameTitleStyle = (fontSize: number): CSSProperties => ({
  position: 'absolute',
  left: 0,
  bottom: '100%',
  marginBottom: fontSize * 0.3,
  width: '100%',
  textAlign: 'left',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
});

const TextEditor = ({ initial, style, isSingleLine, onCommit }: TextEditorProps) => {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(initial);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);

  return (
    <textarea
      ref={ref}
      value={value}
      rows={isSingleLine ? 1 : undefined}
      onChange={e => setValue(e.target.value)}
      onBlur={() => onCommit(value)}
      onPointerDown={e => e.stopPropagation()}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Escape' || (isSingleLine && e.key === 'Enter')) e.currentTarget.blur();
      }}
      style={{
        ...style,
        width: '100%',
        height: isSingleLine ? undefined : '100%',
        background: 'transparent',
        border: 'none',
        outline: 'none',
        resize: 'none',
        padding: 0,
        margin: 0,
        fontFamily: 'inherit',
        userSelect: 'text',
        cursor: 'text',
      }}
    />
  );
};

const BoardImage = ({ projectId, imageId, alt }: BoardImageProps) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const key = imageId ? `${projectId}/${imageId}` : '';
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const src = loaded && loaded.key === key ? loaded.url : null;
  // Only pictures on or near the visible part of the board are fetched.
  const isNear = useIsNearView(boxRef, !src);
  const hasError = failedKey === key;

  useEffect(() => {
    // A picture that failed is asked for again when it comes back into view or the board opens again.
    if (!imageId || !isNear || src) return;
    let isActive = true;
    loadBoardImage(projectId, imageId)
      .then(image => {
        if (!isActive) return;
        setLoaded({ key, url: image.url });
        setFailedKey(null);
      })
      .catch(() => isActive && setFailedKey(key));
    return () => {
      isActive = false;
    };
  }, [projectId, imageId, key, isNear, src]);

  if (!src) {
    return (
      <div
        ref={boxRef}
        style={{
          width: '100%',
          height: '100%',
          background: hasError || !imageId ? 'rgba(229,57,53,0.15)' : 'rgba(128,128,128,0.2)',
        }}
      />
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      draggable={false}
      decoding="async"
      style={{ width: '100%', height: '100%', display: 'block', objectFit: 'fill' }}
    />
  );
};

const DOUBLE_PRESS_MS = 400;

/**
 * A video on the board. It rests as a still picture (its first frame) that is
 * moved and resized like an image; the play button or a double press swaps in
 * the real player, whose controls then receive the pointer. Closing the player
 * brings the still picture, and dragging, back.
 */
const BoardVideo = ({ projectId, videoId, posterId, duration, unit, isInteractive }: BoardVideoProps) => {
  const { t } = useTranslation('project-view');
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasError, setHasError] = useState(false);
  const lastPressRef = useRef(0);

  const play = () => {
    if (!videoId) return;
    setHasError(false);
    setIsPlaying(true);
  };

  if (isPlaying && videoId) {
    const closeLabel = t('referenceVideoClose', { defaultValue: 'Close player' });
    return (
      // `data-board-ui` keeps the board from starting a drag, so the native controls work.
      <div data-board-ui style={{ position: 'relative', width: '100%', height: '100%', background: '#000', cursor: 'default' }}>
        <video
          src={projectReferenceBoardApiService.getVideoUrl(projectId, videoId)}
          controls
          autoPlay
          playsInline
          preload="metadata"
          aria-label={t('referenceVideoAlt', { defaultValue: 'Reference video' })}
          onError={() => {
            setIsPlaying(false);
            setHasError(true);
          }}
          style={{ width: '100%', height: '100%', display: 'block', objectFit: 'contain' }}
        />
        <button
          type="button"
          aria-label={closeLabel}
          title={closeLabel}
          onClick={() => setIsPlaying(false)}
          style={{
            ...overlayButtonStyle,
            top: unit * 0.03,
            right: unit * 0.03,
            width: unit * 0.12,
            height: unit * 0.12,
          }}
        >
          <svg viewBox="0 0 16 16" width="50%" height="50%" aria-hidden="true">
            <path d="M3 3 L13 13 M13 3 L3 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    );
  }

  const playLabel = t('referenceVideoPlay', { defaultValue: 'Play video' });
  return (
    <div
      onPointerDown={e => {
        // The first press selects (and can drag) the item; a quick second one plays it.
        if (!isInteractive || e.button !== 0) return;
        if (e.timeStamp - lastPressRef.current < DOUBLE_PRESS_MS) play();
        lastPressRef.current = e.timeStamp;
      }}
      style={{ position: 'relative', width: '100%', height: '100%', background: '#000', overflow: 'hidden' }}
    >
      {posterId ? (
        <BoardImage
          projectId={projectId}
          imageId={posterId}
          alt={t('referenceVideoAlt', { defaultValue: 'Reference video' })}
        />
      ) : (
        <div style={{ width: '100%', height: '100%', background: videoId ? '#1f1f1f' : 'rgba(229,57,53,0.15)' }} />
      )}
      {videoId && (
        <button
          type="button"
          data-board-ui
          aria-label={playLabel}
          title={playLabel}
          onClick={play}
          style={{
            ...overlayButtonStyle,
            left: '50%',
            top: '50%',
            width: unit * 0.28,
            height: unit * 0.28,
            transform: 'translate(-50%, -50%)',
            pointerEvents: isInteractive ? 'auto' : 'none',
          }}
        >
          <svg viewBox="0 0 16 16" width="50%" height="50%" aria-hidden="true">
            <path d="M5 3 L13 8 L5 13 Z" fill="currentColor" />
          </svg>
        </button>
      )}
      {(hasError || duration !== undefined) && (
        <span
          role={hasError ? 'alert' : undefined}
          style={{
            position: 'absolute',
            left: unit * 0.03,
            bottom: unit * 0.03,
            maxWidth: '90%',
            padding: `${unit * 0.01}px ${unit * 0.025}px`,
            borderRadius: unit * 0.015,
            background: 'rgba(0,0,0,0.65)',
            color: '#fff',
            fontSize: unit * 0.055,
            lineHeight: 1.3,
            pointerEvents: 'none',
          }}
        >
          {hasError
            ? t('referenceVideoError', { defaultValue: 'This video cannot be played in this browser' })
            : formatDuration(duration ?? 0)}
        </span>
      )}
    </div>
  );
};

// Sits on top of video frames of any colour, so it does not follow the theme.
const overlayButtonStyle: CSSProperties = {
  position: 'absolute',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 0,
  border: 'none',
  borderRadius: '50%',
  background: 'rgba(0,0,0,0.6)',
  color: '#fff',
  cursor: 'pointer',
};

interface BoardVideoProps {
  projectId: string;
  videoId?: string;
  posterId?: string;
  duration?: number;
  /** Shorter side of the item in board units: overlay sizes follow it at any zoom. */
  unit: number;
  isInteractive: boolean;
}

interface TextEditorProps {
  initial: string;
  style: CSSProperties;
  isSingleLine: boolean;
  onCommit: (text: string) => void;
}

interface BoardImageProps {
  projectId: string;
  imageId?: string;
  alt: string;
}
