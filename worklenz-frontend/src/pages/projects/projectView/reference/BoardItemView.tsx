import { CSSProperties, memo, useEffect, useRef, useState } from 'react';

import projectReferenceBoardApiService from '@/api/projects/project-reference-board.api.service';
import { IReferenceItem } from '@/types/project/reference-board.types';
import { arrowHeadPath, pathFromPoints, smoothPathFromPoints } from './board-utils';

interface BoardItemViewProps {
  item: IReferenceItem;
  projectId: string;
  isEditing: boolean;
  imageAlt: string;
  /** Theme text color, used by items that have no color of their own. */
  defaultColor: string;
  onCommitText: (id: string, text: string) => void;
}

/** One item on the reference board, positioned in board (world) coordinates. */
export const BoardItemView = memo(
  ({ item, projectId, isEditing, imageAlt, defaultColor, onCommitText }: BoardItemViewProps) => {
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

// Images are fetched with the session (not public URLs) and shared between renders.
const imageCache = new Map<string, Promise<string>>();

const loadBoardImage = (projectId: string, imageId: string): Promise<string> => {
  const key = `${projectId}/${imageId}`;
  let cached = imageCache.get(key);
  if (!cached) {
    cached = projectReferenceBoardApiService
      .getImage(projectId, imageId)
      .then(blob => URL.createObjectURL(blob));
    cached.catch(() => imageCache.delete(key));
    imageCache.set(key, cached);
  }
  return cached;
};

const BoardImage = ({ projectId, imageId, alt }: BoardImageProps) => {
  const [src, setSrc] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    if (!imageId) return;
    let isActive = true;
    loadBoardImage(projectId, imageId)
      .then(url => isActive && setSrc(url))
      .catch(() => isActive && setHasError(true));
    return () => {
      isActive = false;
    };
  }, [projectId, imageId]);

  if (!src) {
    return (
      <div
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
