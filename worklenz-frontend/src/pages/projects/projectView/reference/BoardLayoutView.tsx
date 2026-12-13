import { CSSProperties, memo, useEffect, useRef, useState } from 'react';

import { IReferenceItem, IReferenceLayoutSlot } from '@/types/project/reference-board.types';
import { loadBoardImage, useIsNearView } from './board-image-loader';
import { isSlotFilled, normalizeLayout, slotCrop, slotRects } from './board-layouts';
import { resolveBorder } from './board-style';

/** What the board screen tells a selected layout to show (handles are sized in screen pixels). */
export interface ILayoutUi {
  /** The slot picked with a click (pictures are pasted into it; its actions are in the toolbar). */
  activeSlot: number | null;
  /** The slot whose picture is being moved inside its cell (after a double click). */
  editSlot: number | null;
  /** The slot a dragged picture would land in. */
  dropSlot: number | null;
  /** One screen pixel in board units. */
  px: number;
  accent: string;
}

interface BoardLayoutViewProps {
  item: IReferenceItem;
  projectId: string;
  imageAlt: string;
  addLabel: string;
  moveLabel: string;
  /** Theme text colour, for placeholders and captions. */
  defaultColor: string;
  box: CSSProperties;
  cursor: string;
  isInteractive: boolean;
  ui?: ILayoutUi;
  onAddToSlot?: (itemId: string, index: number) => void;
}

/** Caption line under a picture, as a share of the slot's smaller side (kept readable by a minimum on export too). */
export const CAPTION_SHARE = 0.12;
export const captionHeight = (slotWidth: number, slotHeight: number): number => Math.min(slotWidth, slotHeight) * CAPTION_SHARE;

/** Background of a layout: its chosen colour, or none ("transparent" and the default). */
export const layoutBackground = (item: IReferenceItem): string | null => {
  const fill = item.data.fill;
  return fill && fill !== 'transparent' ? fill : null;
};

/**
 * A layout item: a grid of image cells. Filled cells show their picture cropped to the cell
 * ("cover") or whole ("contain"); empty ones show a dashed placeholder with a "+".
 */
export const BoardLayoutView = memo(
  ({ item, projectId, imageAlt, addLabel, moveLabel, defaultColor, box, cursor, isInteractive, ui, onAddToSlot }: BoardLayoutViewProps) => {
    const layout = normalizeLayout(item.data.layout);
    const rects = slotRects(layout, item.width, item.height);
    const border = resolveBorder(item);
    const background = layoutBackground(item);
    const px = ui?.px ?? 0;

    return (
      <div
        data-item-id={item.id}
        data-layout
        style={{
          ...box,
          cursor,
          background: background ?? undefined,
          border: border.style === 'none' ? undefined : `${border.width}px ${border.style} ${border.color}`,
          borderRadius: layout.radius,
        }}
      >
        {rects.map((rect, index) => {
          const slot = layout.slots[index];
          const hasPicture = isSlotFilled(slot);
          const unit = Math.max(1, Math.min(rect.width, rect.height));
          const caption = layout.captions ? captionHeight(rect.width, rect.height) : 0;
          const isActive = ui?.activeSlot === index;
          const isDropTarget = ui?.dropSlot === index;
          const isEdited = ui?.editSlot === index;
          return (
            <div
              key={index}
              data-layout-slot={index}
              data-slot-filled={hasPicture ? 'true' : undefined}
              style={{
                position: 'absolute',
                left: rect.x,
                top: rect.y,
                width: rect.width,
                height: rect.height,
                boxSizing: 'border-box',
                borderRadius: layout.radius,
                overflow: 'hidden',
                outline:
                  ui && (isActive || isDropTarget || isEdited)
                    ? `${(isDropTarget || isEdited ? 3 : 2) * px}px ${isEdited ? 'dashed' : 'solid'} ${ui.accent}`
                    : undefined,
                outlineOffset: -1 * px,
                cursor: isEdited ? 'grab' : undefined,
              }}
            >
              {hasPicture ? (
                <div style={{ position: 'absolute', left: 0, top: 0, width: rect.width, height: rect.height - caption, overflow: 'hidden', borderRadius: layout.radius }}>
                  <SlotImage projectId={projectId} slot={slot} width={rect.width} height={rect.height - caption} alt={imageAlt} />
                </div>
              ) : (
                <div
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    width: rect.width,
                    height: rect.height - caption,
                    boxSizing: 'border-box',
                    borderRadius: layout.radius,
                    border: `${Math.max(unit * 0.012, px || unit * 0.012)}px dashed ${defaultColor}`,
                    opacity: 0.45,
                    background: 'rgba(128,128,128,0.12)',
                  }}
                />
              )}
              {!hasPicture && (
                // `data-board-ui`: a press on the "+" is a click on a button, not the start of a drag.
                <button
                  type="button"
                  data-board-ui={isInteractive ? true : undefined}
                  data-slot-add={index}
                  aria-label={addLabel}
                  title={addLabel}
                  tabIndex={-1}
                  onClick={() => onAddToSlot?.(item.id, index)}
                  style={{
                    position: 'absolute',
                    left: rect.width / 2 - unit * 0.14,
                    top: (rect.height - caption) / 2 - unit * 0.14,
                    width: unit * 0.28,
                    height: unit * 0.28,
                    padding: 0,
                    border: 'none',
                    borderRadius: '50%',
                    background: 'rgba(128,128,128,0.25)',
                    color: defaultColor,
                    cursor: isInteractive ? 'pointer' : 'inherit',
                    pointerEvents: isInteractive ? 'auto' : 'none',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <svg width={unit * 0.14} height={unit * 0.14} viewBox="0 0 16 16" aria-hidden>
                    <path d="M8 2v12M2 8h12" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
                  </svg>
                </button>
              )}
              {caption > 0 && (
                <div
                  data-slot-caption
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: rect.height - caption,
                    width: rect.width,
                    height: caption,
                    lineHeight: `${caption}px`,
                    fontSize: caption * 0.6,
                    color: item.data.color ?? defaultColor,
                    textAlign: 'center',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {slot.caption ?? ''}
                </div>
              )}
              {ui && hasPicture && isInteractive && ui.editSlot === null && (
                // Dragging this grip onto another slot swaps the two pictures.
                <div
                  data-slot-grip={index}
                  role="img"
                  aria-label={moveLabel}
                  title={moveLabel}
                  style={{
                    position: 'absolute',
                    left: 6 * px,
                    top: 6 * px,
                    width: 22 * px,
                    height: 22 * px,
                    borderRadius: 4 * px,
                    background: 'rgba(0,0,0,0.55)',
                    color: '#ffffff',
                    cursor: 'grab',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <svg width={12 * px} height={12 * px} viewBox="0 0 16 16" aria-hidden>
                    <path d="M8 1.5v13M1.5 8h13M8 1.5 6 3.5M8 1.5l2 2M8 14.5l-2-2M8 14.5l2-2M1.5 8l2-2M1.5 8l2 2M14.5 8l-2-2M14.5 8l-2 2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" fill="none" />
                  </svg>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }
);

BoardLayoutView.displayName = 'BoardLayoutView';

interface SlotImageProps {
  projectId: string;
  slot: IReferenceLayoutSlot;
  width: number;
  height: number;
  alt: string;
}

/** The picture of one slot, fetched like any board image (only near the view) and placed by `slotCrop`. */
const SlotImage = ({ projectId, slot, width, height, alt }: SlotImageProps) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const imageId = slot.image_id;
  const key = imageId ? `${projectId}/${imageId}` : '';
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [natural, setNatural] = useState<{ key: string; w: number; h: number } | null>(null);
  const src = loaded && loaded.key === key ? loaded.url : null;
  const isNear = useIsNearView(boxRef, !src);

  useEffect(() => {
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
        style={{ width: '100%', height: '100%', background: failedKey === key ? 'rgba(229,57,53,0.15)' : 'rgba(128,128,128,0.2)' }}
      />
    );
  }

  // The stored size places the picture at once; without one, the loaded picture's own size does.
  const size =
    slot.w && slot.h ? { w: slot.w, h: slot.h } : natural && natural.key === key ? { w: natural.w, h: natural.h } : null;
  const crop = size ? slotCrop(size.w, size.h, width, height, slot) : null;
  const scale = crop && crop.sw > 0 ? crop.dw / crop.sw : 0;

  return (
    <img
      src={src}
      alt={alt}
      draggable={false}
      decoding="async"
      onLoad={e => {
        const img = e.currentTarget;
        if (img.naturalWidth && img.naturalHeight) setNatural({ key, w: img.naturalWidth, h: img.naturalHeight });
      }}
      style={
        crop && size
          ? {
              position: 'absolute',
              left: crop.dx - crop.sx * scale,
              top: crop.dy - crop.sy * scale,
              width: size.w * scale,
              height: size.h * scale,
              maxWidth: 'none',
              display: 'block',
            }
          : { width: '100%', height: '100%', display: 'block', objectFit: slot.fit === 'contain' ? 'contain' : 'cover' }
      }
    />
  );
};
