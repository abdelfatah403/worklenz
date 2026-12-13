import {
  DragEvent,
  KeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { MenuProps } from 'antd';
import {
  AlignCenterOutlined,
  AlignLeftOutlined,
  AlignRightOutlined,
  AppstoreAddOutlined,
  AppstoreOutlined,
  ArrowRightOutlined,
  BgColorsOutlined,
  BorderOuterOutlined,
  BorderOutlined,
  ExpandOutlined,
  FileTextOutlined,
  FontSizeOutlined,
  HighlightOutlined,
  LineOutlined,
  MoreOutlined,
  RedoOutlined,
  SelectOutlined,
  TableOutlined,
  UndoOutlined,
  UnlockOutlined,
  VideoCameraOutlined,
  VerticalAlignBottomOutlined,
  VerticalAlignTopOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons';

import {
  Badge,
  Button,
  Popover,
  Segmented,
  CheckOutlined,
  CommentOutlined,
  DeleteOutlined,
  DownloadOutlined,
  DragOutlined,
  Drawer,
  Dropdown,
  Flex,
  ImportOutlined,
  LockOutlined,
  Modal,
  PictureOutlined,
  Progress,
  Result,
  Skeleton,
  Switch,
  Tooltip,
  Typography,
  message,
  theme,
} from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthService } from '@/hooks/useAuth';
import projectReferenceBoardApiService from '@/api/projects/project-reference-board.api.service';
import {
  IBoardView,
  IReferenceItem,
  IReferenceItemData,
  IReferenceBoardTemplate,
  IReferenceItemPatch,
  IReferenceLayout,
  IReferenceLayoutSlot,
  IReferenceUploader,
  ReferenceBorderStyle,
  ReferenceItemType,
} from '@/types/project/reference-board.types';
import logger from '@/utils/errorLogger';
import { isViewAsActive } from '@/utils/view-as';
import { BoardItemView } from './BoardItemView';
import { ILayoutUi, captionHeight } from './BoardLayoutView';
import { BoardLayoutPicker } from './BoardLayoutPicker';
import { BoardLayoutToolbar, ILayoutSpacing } from './BoardLayoutToolbar';
import {
  MAX_SLOT_ZOOM,
  addGridTrack,
  changeLayout,
  createLayoutItem,
  emptiedSlot,
  fillSlots,
  isSlotFilled,
  moveDivider,
  normalizeLayout,
  panSlot,
  removeGridTrack,
  setSlot,
  slotAt,
  slotRects,
  swapSlots,
  trackSpans,
} from './board-layouts';
import { BoardCursorsLayer, BoardPresenceAvatars } from './BoardPresence';
import { useBoardPresence } from './useBoardPresence';
import {
  BORDER_WIDTHS,
  FILL_OPACITIES,
  displayFontSize,
  FITTED_TEXT_TYPES,
  STROKE_WIDTHS,
  getTextMeasurer,
  resolveAlign,
  resolveBorder,
  textArea,
  textHeight,
} from './board-style';
import { lineFromEndpoints, snapAngle, strokesHitByEraser, worldPoints } from './board-geometry';
import { BoardUploaderLabel } from './BoardUploaderLabel';
import { BoardCommentsLayer, buildThreads } from './BoardComments';
import { IBoardLiveHandlers, useReferenceBoard } from './useReferenceBoard';
import { useBoardLiveSync } from './useBoardLiveSync';
import { IRemoteItemsChange, rebaseSnapshot } from './board-live-sync';
import { SnapGuide, computeSnap } from './board-snapping';
import { computePackPatches } from './board-layout';
import { createBoardHistory } from './board-history';
import { buildTemplateItems } from './board-template';
import { BoardSaveTemplateDialog, BoardTemplatesDialog, ISaveTemplateChoice } from './BoardTemplateDialogs';
import { itemsForTemplate, makeThumbnail, placeTemplateItems, selectionForTemplate } from './board-template-library';
import { downloadBlob, renderBoardToPng, sortForDisplay } from './board-export';
import { loadBoardImageBlob } from './board-image-loader';
import {
  FILL_COLORS,
  IRect,
  NOTE_COLORS,
  STROKE_COLORS,
  containsPoint,
  BOARD_CLIPBOARD_MARKER,
  fitView,
  getBounds,
  isEditableTarget,
  newId,
  normalizeRect,
  paletteColor,
  pathItemFromPoints,
  prepareImage,
  rectsIntersect,
  screenToWorld,
  shortcutLetter,
  smoothPathFromPoints,
  thinPoints,
  zoomAt,
} from './board-utils';
import {
  IClipboardStamp,
  canWriteImagesToClipboard,
  imageFileName,
  matchesClipboardStamp,
  writeImageToClipboard,
} from './board-clipboard';
import { openBoardArchive } from './board-archive';
import {
  ItemHandle,
  ResizeHandle,
  SIDE_HANDLES,
  groupResizeBox,
  hasSideHandles,
  resizeItem,
  scaleGroup,
} from './board-group-resize';
import {
  MAX_VIDEO_GB,
  VIDEO_ACCEPT,
  buildVideoItem,
  checkVideoFile,
  isVideoFile,
  readVideoMeta,
} from './board-video';

type BoxTool = 'text' | 'note' | 'shape' | 'ellipse' | 'diamond' | 'frame';
type LineTool = 'line' | 'arrow';
type Tool = 'select' | 'hand' | BoxTool | LineTool | 'draw' | 'eraser' | 'comment';
// Tools whose colour is picked before using them; the pen, line and arrow share one.
const STROKE_TOOLS: Tool[] = ['draw', 'line', 'arrow'];
// Only these tools select or move items; with any other one a press draws or creates on top.
const ITEM_TOOLS: Tool[] = ['select', 'hand'];
// Eraser radius on screen (px).
const ERASER_RADIUS = 10;
// Screen size (px) an item side needs before its middle handle shows; smaller, the corners win.
const MIN_SIDE_HANDLE_PX = 36;
type Handle = ResizeHandle;
type Point = { x: number; y: number };

type DragState =
  | { kind: 'pan'; sx: number; sy: number; view: IBoardView }
  | {
      kind: 'move';
      start: Point;
      origins: Map<string, Point>;
      hasMoved: boolean;
      /** Box around everything being moved, and the boxes it can align to. */
      box: IRect | null;
      targets: IRect[];
      dx: number;
      dy: number;
      before: IReferenceItem[];
      /** The layout slot under the press: a click (no drag) picks it. */
      slot: ISlotRef | null;
    }
  | { kind: 'resize'; start: Point; handle: ItemHandle; item: IReferenceItem; before: IReferenceItem[] }
  // Several items scaled together from a corner of the box around them (locked ones stay put).
  | { kind: 'group-resize'; start: Point; handle: Handle; items: IReferenceItem[]; before: IReferenceItem[] }
  | { kind: 'marquee'; start: Point; isAdditive: boolean }
  | { kind: 'create'; tool: BoxTool | LineTool; start: Point }
  | { kind: 'draw'; points: number[][] }
  // Eraser: the pen strokes it has touched are hidden, then removed together on release.
  | { kind: 'erase'; last: Point; hits: Set<string>; before: IReferenceItem[] }
  // One end of a line dragged; the other end stays put.
  | { kind: 'endpoint'; item: IReferenceItem; index: 0 | 1; fixed: Point; before: IReferenceItem[] }
  // Layouts: a picture moved inside its slot, a picture dragged to another slot, a divider between tracks.
  | { kind: 'slot-pan'; item: IReferenceItem; index: number; start: Point; before: IReferenceItem[] }
  | { kind: 'slot-swap'; itemId: string; from: number }
  | { kind: 'layout-divider'; item: IReferenceItem; axis: 'row' | 'col'; index: number; start: Point; before: IReferenceItem[] }
  // Runs on release: focusing an input during the press would lose focus to the board again.
  | { kind: 'release'; run: () => void };

/** One slot of a layout item. */
interface ISlotRef {
  itemId: string;
  index: number;
}

const HANDLES: Handle[] = ['nw', 'ne', 'sw', 'se'];
const TEXT_TYPES: ReferenceItemType[] = ['text', 'note', 'shape', 'frame'];
// Items with a fill colour (and so a fill opacity), and items that can have an outline.
const FILL_TYPES: ReferenceItemType[] = ['note', 'shape', 'frame'];
const BORDER_TYPES: ReferenceItemType[] = ['text', 'note', 'shape', 'frame', 'layout'];
// Default on-screen size (px) of an item created with a single click.
const DEFAULT_SIZE: Record<BoxTool, [number, number]> = {
  text: [240, 44],
  note: [180, 180],
  shape: [220, 120],
  ellipse: [200, 140],
  diamond: [200, 160],
  frame: [640, 420],
};
const IMPORT_CHUNK = 500;
// How close (screen px) an edge must be to another item's edge to snap to it.
const SNAP_DISTANCE = 6;
const PREFS_KEY = 'worklenz.reference-board.prefs';

interface IBoardPrefs {
  showGrid: boolean;
  snap: boolean;
  /** Colour of new pen strokes, lines and arrows; null follows the theme. */
  strokeColor: string | null;
  /** Colour of new text; null follows the theme. */
  textColor: string | null;
  /** Width (screen px) of new pen strokes. */
  penWidth: number;
  /** Width (screen px) of new lines and arrows. */
  lineWidth: number;
}

const strokeWidthPref = (value: unknown, fallback: number): number =>
  typeof value === 'number' && STROKE_WIDTHS.includes(value) ? value : fallback;

// Per-browser view preferences; storage can be unavailable, so never rely on it.
const loadPrefs = (): IBoardPrefs => {
  const defaults: IBoardPrefs = { showGrid: true, snap: true, strokeColor: null, textColor: null, penWidth: 3, lineWidth: 2 };
  try {
    const stored = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    return {
      ...defaults,
      ...stored,
      strokeColor: paletteColor(stored.strokeColor),
      textColor: paletteColor(stored.textColor),
      penWidth: strokeWidthPref(stored.penWidth, defaults.penWidth),
      lineWidth: strokeWidthPref(stored.lineWidth, defaults.lineWidth),
    };
  } catch {
    return defaults;
  }
};

const isLocked = (item: IReferenceItem) => Boolean(item.data.locked);
const NO_IDS: ReadonlySet<string> = new Set();
// Stand-in for a layout that no longer exists, to place pictures that were meant for it.
const EMPTY_HOST: IReferenceItem = { id: '', type: 'layout', x: 0, y: 0, width: 0, height: 0, z_index: 0, data: {} };

/** A two-point line, whose ends can be dragged one at a time. */
const isStraightLine = (item: IReferenceItem) => item.type === 'line' && (item.data.points?.length ?? 0) === 2;

/**
 * Project "Reference" tab: a free-form board (like a whiteboard) where the
 * team collects reference images, notes and drawings and discusses them with
 * pinned comments. Every project has its own board.
 */
const ProjectViewReference = () => {
  const { t } = useTranslation('project-view');
  const { token } = theme.useToken();
  const authService = useAuthService();
  const session = useMemo(() => authService.getCurrentSession(), [authService]);
  const currentUserId = session?.id;
  const sessionName = session?.name ?? null;
  const sessionAvatar = session?.avatar_url ?? null;
  // Shown as the uploader of what is added in this session, until the server's answer is loaded.
  const currentUser = useMemo<IReferenceUploader | null>(
    () => (currentUserId ? { id: currentUserId, name: sessionName, avatar: sessionAvatar } : null),
    [currentUserId, sessionName, sessionAvatar]
  );
  const { projectId, project, refreshTimestamp } = useAppSelector(state => state.projectReducer);
  const canModerate = Boolean(project?.permissions?.settings);

  const [messageApi, messageContext] = message.useMessage();
  // How the board state asks this screen about live changes by other people; filled in below.
  const liveHandlersRef = useRef<IBoardLiveHandlers>({});
  const board = useReferenceBoard(
    projectId,
    useCallback(() => {
      messageApi.error(
        t('referenceSaveError', { defaultValue: 'Could not save your change. Reload the board.' })
      );
    }, [messageApi, t]),
    currentUser,
    liveHandlersRef
  );
  const { items, itemsRef, comments, reload, addItems, patchItems, removeItems, replaceItems } = board;
  // Live cursors of the others on this board (never in a read-only "View as" session).
  const isPresenceAllowed = useMemo(() => !isViewAsActive(), []);
  const presence = useBoardPresence({
    projectId,
    currentUserId,
    isEnabled: isPresenceAllowed,
    unknownName: t('referenceUploaderUnknown', { defaultValue: 'Unknown user' }),
  });
  // What the others save shows here at once (same room as the cursors, so never in "View as").
  useBoardLiveSync({
    projectId,
    isEnabled: isPresenceAllowed,
    applyRemoteChange: board.applyRemoteChange,
    reconcile: board.reconcile,
  });

  const containerRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const isSpaceDownRef = useRef(false);
  const hasFittedRef = useRef(false);
  const lastPressRef = useRef<{ id: string; time: number } | null>(null);
  const [history] = useState(() => createBoardHistory<IReferenceItem[]>());

  const [view, setView] = useState<IBoardView>({ x: 0, y: 0, scale: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;

  const [tool, setTool] = useState<Tool>('select');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // The item under the pointer, for the "uploaded by" label of images and videos.
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editingIdRef = useRef(editingId);
  editingIdRef.current = editingId;
  const [draftRect, setDraftRect] = useState<IRect | null>(null);
  const [draftPoints, setDraftPoints] = useState<number[][] | null>(null);
  // Pen strokes the eraser touched in the current drag: hidden now, removed on release.
  const [erasingIds, setErasingIds] = useState<ReadonlySet<string>>(NO_IDS);
  // Where the pointer is on screen, for the eraser's circle.
  const [eraserAt, setEraserAt] = useState<Point | null>(null);
  // Last pointer position on the board: a drag the browser cancels ends there (its event has none).
  const lastWorldRef = useRef<Point | null>(null);
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState<Point | null>(null);
  const [shouldShowResolved, setShouldShowResolved] = useState(false);
  const [isCommentListOpen, setIsCommentListOpen] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const [guides, setGuides] = useState<SnapGuide[]>([]);
  // Layouts: the slot picked with a click, the slot whose picture is being moved inside it, the
  // slot a dragged picture would land in, and the slot under the pointer (for its uploader label).
  const [activeSlot, setActiveSlot] = useState<ISlotRef | null>(null);
  const [slotEdit, setSlotEdit] = useState<ISlotRef | null>(null);
  const slotEditRef = useRef(slotEdit);
  slotEditRef.current = slotEdit;
  const [dropSlot, setDropSlot] = useState<ISlotRef | null>(null);
  const [hoveredSlot, setHoveredSlot] = useState<ISlotRef | null>(null);
  const [isLayoutPickerOpen, setIsLayoutPickerOpen] = useState(false);
  // Team templates: the "Add template" and "Save as template" dialogs.
  const [isTemplatesOpen, setIsTemplatesOpen] = useState(false);
  const [isSaveTemplateOpen, setIsSaveTemplateOpen] = useState(false);
  const [isSavingTemplate, setIsSavingTemplate] = useState(false);
  const [insertingTemplateId, setInsertingTemplateId] = useState<string | null>(null);
  const [templatesReloadKey, setTemplatesReloadKey] = useState(0);
  const slotInputRef = useRef<HTMLInputElement>(null);
  const slotTargetRef = useRef<ISlotRef | null>(null);
  const [prefs, setPrefs] = useState<IBoardPrefs>(loadPrefs);
  const [exportPreview, setExportPreview] = useState<{ url: string; blob: Blob } | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const clipboardRef = useRef<IReferenceItem[]>([]);
  /** The picture this board last put on the system clipboard, to recognise it when pasted back. */
  const clipboardStampRef = useRef<IClipboardStamp | null>(null);
  const pasteFallbackRef = useRef<number | undefined>(undefined);

  const updatePrefs = (change: Partial<IBoardPrefs>) => {
    const next = { ...prefs, ...change };
    setPrefs(next);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // Preferences just won't be remembered.
    }
  };
  // Bumped whenever the undo / redo stacks change, to refresh the buttons.
  const [, setHistoryVersion] = useState(0);

  /** Remembers the board as it is (or was, for drags) so the next change can be undone. */
  const record = useCallback(
    (snapshot: IReferenceItem[] = itemsRef.current) => {
      history.push(snapshot);
      setHistoryVersion(v => v + 1);
    },
    [history, itemsRef]
  );

  const stepHistory = useCallback(
    (direction: 'undo' | 'redo') => {
      const target = history[direction](itemsRef.current);
      if (!target) return;
      replaceItems(target);
      setSelectedIds([]);
      setEditingId(null);
      setHistoryVersion(v => v + 1);
    },
    [history, itemsRef, replaceItems]
  );

  // ---- Live changes by other people ----------------------------------------

  /** The items of the gesture under way (drag, resize, line end): remote rows for them wait until it ends. */
  const dragItemIds = (drag: DragState | null): string[] => {
    switch (drag?.kind) {
      case 'move':
        return [...drag.origins.keys()];
      case 'resize':
      case 'endpoint':
      case 'slot-pan':
      case 'layout-divider':
        return [drag.item.id];
      case 'group-resize':
        return drag.items.map(item => item.id);
      default:
        return [];
    }
  };

  liveHandlersRef.current = {
    isItemBusy: id => editingIdRef.current === id || dragItemIds(dragRef.current).includes(id),
    onRemoteChange: (change: IRemoteItemsChange) => {
      // Not an undo step of this user: the history is rewritten so undo / redo keep the change.
      history.rebase(snapshot => rebaseSnapshot(snapshot, change));
      const drag = dragRef.current;
      if (drag && 'before' in drag) drag.before = rebaseSnapshot(drag.before, change);
      if (!change.deletedIds.length) return;

      const gone = new Set(change.deletedIds);
      setSelectedIds(prev => (prev.some(id => gone.has(id)) ? prev.filter(id => !gone.has(id)) : prev));
      setEditingId(prev => (prev && gone.has(prev) ? null : prev));
      setHoveredId(prev => (prev && gone.has(prev) ? null : prev));
      // A gesture on a deleted item ends cleanly; the other items of a group keep going.
      if (!drag) return;
      let isOver = false;
      if (drag.kind === 'move') {
        gone.forEach(id => drag.origins.delete(id));
        isOver = drag.origins.size === 0;
      } else if (drag.kind === 'resize' || drag.kind === 'endpoint' || drag.kind === 'slot-pan' || drag.kind === 'layout-divider') {
        isOver = gone.has(drag.item.id);
      } else if (drag.kind === 'slot-swap') {
        isOver = gone.has(drag.itemId);
      } else if (drag.kind === 'group-resize') {
        drag.items = drag.items.filter(item => !gone.has(item.id));
        isOver = drag.items.length === 0;
      } else if (drag.kind === 'erase') {
        gone.forEach(id => drag.hits.delete(id));
      }
      if (isOver) {
        dragRef.current = null;
        setGuides([]);
        setDropSlot(null);
      }
      setActiveSlot(prev => (prev && gone.has(prev.itemId) ? null : prev));
      setSlotEdit(prev => (prev && gone.has(prev.itemId) ? null : prev));
    },
  };

  const { releaseHeld } = board;
  // Typing ended: the remote rows that waited for it are applied.
  useEffect(() => {
    if (!editingId) releaseHeld();
  }, [editingId, releaseHeld]);

  useEffect(() => {
    // A fresh copy from the server starts a fresh history.
    history.clear();
    setHistoryVersion(v => v + 1);
    void reload();
  }, [history, reload, refreshTimestamp]);

  const fitToContent = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    setView(fitView(getBounds(itemsRef.current), el.clientWidth, el.clientHeight));
  }, [itemsRef]);

  // Show the whole board the first time it loads.
  useEffect(() => {
    if (board.isLoading || board.hasError || hasFittedRef.current || !containerRef.current) return;
    hasFittedRef.current = true;
    fitToContent();
  }, [board.isLoading, board.hasError, fitToContent]);

  // Wheel zoom needs a non-passive listener to stop the page from scrolling.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // While a picture is being placed inside its slot the wheel zooms that picture, not the board.
      if (slotEditRef.current) {
        zoomSlotRef.current(Math.exp(-e.deltaY * 0.002));
        return;
      }
      const rect = el.getBoundingClientRect();
      if (e.shiftKey) {
        setView(v => ({ ...v, x: v.x - e.deltaY, y: v.y - e.deltaX }));
        return;
      }
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
      setView(v => zoomAt(v, factor, e.clientX - rect.left, e.clientY - rect.top));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [board.isLoading, board.hasError]);

  const sortedItems = useMemo(
    () => sortForDisplay(erasingIds.size ? items.filter(item => !erasingIds.has(item.id)) : items),
    [items, erasingIds]
  );
  const selectedItems = useMemo(
    () => items.filter(item => selectedIds.includes(item.id)),
    [items, selectedIds]
  );
  // The picked slot counts only while its layout is the one selected item.
  const activeSlotNow =
    activeSlot && selectedIds.length === 1 && selectedIds[0] === activeSlot.itemId ? activeSlot : null;
  // Images and videos show who added them while selected or under the pointer.
  const uploaderLabelItems = useMemo(
    () =>
      sortedItems.filter(
        item =>
          (item.type === 'image' || item.type === 'video') &&
          (selectedIds.includes(item.id) || (item.id === hoveredId && tool === 'select'))
      ),
    [sortedItems, selectedIds, hoveredId, tool]
  );
  const threads = useMemo(() => buildThreads(comments), [comments]);
  const visibleThreads = useMemo(
    () => threads.filter(thread => shouldShowResolved || !thread.root.is_resolved),
    [threads, shouldShowResolved]
  );
  const openThreadCount = threads.filter(thread => !thread.root.is_resolved).length;

  const eventPoint = (e: { clientX: number; clientY: number }) => {
    const rect = containerRef.current?.getBoundingClientRect();
    const sx = e.clientX - (rect?.left ?? 0);
    const sy = e.clientY - (rect?.top ?? 0);
    return { sx, sy, world: screenToWorld(viewRef.current, sx, sy) };
  };

  const viewportCenter = (): Point => {
    const el = containerRef.current;
    return screenToWorld(viewRef.current, (el?.clientWidth ?? 0) / 2, (el?.clientHeight ?? 0) / 2);
  };

  const isWorldPointVisible = (point: Point): boolean => {
    const el = containerRef.current;
    if (!el) return false;
    const topLeft = screenToWorld(viewRef.current, 0, 0);
    const bottomRight = screenToWorld(viewRef.current, el.clientWidth, el.clientHeight);
    return point.x >= topLeft.x && point.x <= bottomRight.x && point.y >= topLeft.y && point.y <= bottomRight.y;
  };

  const zRange = () => {
    const zs = itemsRef.current.map(item => item.z_index);
    return { min: zs.length ? Math.min(...zs) : 0, max: zs.length ? Math.max(...zs) : 0 };
  };

  // ---- Images ------------------------------------------------------------

  /** Uploads videos and places them on the board like images (see `addImages`, which routes them here). */
  const addVideos = useCallback(
    async (videos: File[], at?: Point) => {
      if (!projectId || !videos.length) return;
      const key = 'reference-video-upload';
      const created: IReferenceItem[] = [];
      let failed = 0;
      let shownPercent = -1;
      const showProgress = (percent: number) => {
        if (percent === shownPercent) return;
        shownPercent = percent;
        messageApi.open({
          key,
          type: 'loading',
          duration: 0,
          content: t('referenceVideoUploading', { defaultValue: 'Uploading video… {{percent}}%', percent }),
        });
      };
      for (const file of videos) {
        const problem = checkVideoFile(file);
        if (problem) {
          messageApi.error(
            problem === 'size'
              ? t('referenceVideoTooLarge', {
                  defaultValue: '“{{name}}” is too large. Videos can be up to {{max}} GB.',
                  name: file.name,
                  max: MAX_VIDEO_GB,
                })
              : t('referenceVideoUnsupported', {
                  defaultValue: '“{{name}}” is not a supported video. Use MP4, WEBM or MOV.',
                  name: file.name,
                })
          );
          continue;
        }
        showProgress(0);
        try {
          const meta = await readVideoMeta(file);
          const res = await projectReferenceBoardApiService.uploadVideo(projectId, file, fraction =>
            showProgress(Math.round(fraction * 20) * 5)
          );
          if (!res.done) throw new Error(res.message || 'Upload failed');
          // The first frame is stored as an ordinary board image; a video without one still works.
          let posterId: string | undefined;
          if (meta.poster) {
            try {
              const poster = await projectReferenceBoardApiService.uploadImage(projectId, meta.poster);
              if (poster.done) posterId = poster.body.id;
            } catch (error) {
              logger.error('Reference video poster upload failed', error);
            }
          }
          // A large upload takes a while and the user may pan or zoom meanwhile, so the video is
          // placed and sized for the view as it is now: at the drop point while it is still on
          // screen, otherwise in the middle of the screen.
          const origin = at && isWorldPointVisible(at) ? at : viewportCenter();
          created.push(
            buildVideoItem({
              videoId: res.body.id,
              posterId,
              name: file.name,
              meta,
              origin,
              scale: viewRef.current.scale,
              zIndex: zRange().max + 1 + created.length,
              index: created.length,
            })
          );
        } catch (error) {
          failed += 1;
          logger.error('Reference video upload failed', error);
        }
      }
      messageApi.destroy(key);
      if (failed) {
        messageApi.error(
          t('referenceVideoUploadFailed', {
            defaultValue: '{{count}} video(s) could not be uploaded (MP4, WEBM or MOV, up to {{max}} GB).',
            count: failed,
            max: MAX_VIDEO_GB,
          })
        );
      }
      if (created.length) {
        record();
        void addItems(created);
        // The tool is left as it is: an upload can finish after another tool was picked (the Pen,
        // say), and switching back to Select then would make the next stroke move the picture.
        setSelectedIds(created.map(item => item.id));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectId, addItems, messageApi, record, t]
  );

  const addImages = useCallback(
    async (files: File[], at?: Point, target?: ISlotRef & { replaceFirst?: boolean }) => {
      // Videos dropped, pasted or picked with the images take their own upload path.
      const videos = files.filter(isVideoFile);
      if (videos.length) void addVideos(videos, at);
      const images = files.filter(file => file.type.startsWith('image/'));
      if (!projectId || !images.length) return;
      const key = 'reference-upload';
      messageApi.open({
        key,
        type: 'loading',
        duration: 0,
        content: t('referenceUploading', { defaultValue: 'Uploading images…' }),
      });
      const origin = at ?? viewportCenter();
      const scale = viewRef.current.scale;
      const created: IReferenceItem[] = [];
      // Pictures meant for a layout: they fill its next empty slots, in the order they were given.
      const fills: IReferenceLayoutSlot[] = [];
      let failed = 0;
      for (const file of images) {
        try {
          const prepared = await prepareImage(file);
          const res = await projectReferenceBoardApiService.uploadImage(projectId, prepared.blob);
          if (!res.done) throw new Error(res.message || 'Upload failed');
          if (target) {
            fills.push(slotPicture(res.body.id, prepared.width, prepared.height));
            continue;
          }
          const width = Math.min(prepared.width, 480) / scale;
          const offset = (created.length * 24) / scale;
          created.push({
            id: newId(),
            type: 'image',
            x: origin.x - width / 2 + offset,
            y: origin.y - (width * prepared.height) / prepared.width / 2 + offset,
            width,
            height: (width * prepared.height) / prepared.width,
            z_index: zRange().max + 1 + created.length,
            data: { image_id: res.body.id },
          });
        } catch (error) {
          failed += 1;
          logger.error('Reference image upload failed', error);
        }
      }
      messageApi.destroy(key);
      if (failed) {
        messageApi.error(
          t('referenceUploadFailed', {
            defaultValue: '{{count}} image(s) could not be uploaded (PNG, JPG, WEBP or GIF, up to 25 MB).',
            count: failed,
          })
        );
      }
      if (target && fills.length) fillLayoutRef.current(target, fills, Boolean(target.replaceFirst));
      if (created.length) {
        record();
        void addItems(created);
        // The tool is left as it is: an upload can finish after another tool was picked (the Pen,
        // say), and switching back to Select then would make the next stroke move the picture.
        setSelectedIds(created.map(item => item.id));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectId, addItems, addVideos, messageApi, record, t]
  );

  // ---- Layouts -------------------------------------------------------------

  const findLayout = (id: string | undefined): IReferenceItem | undefined =>
    itemsRef.current.find(item => item.id === id && item.type === 'layout');

  /** A picture as a slot holds it, marked with who put it there (the signed-in user, now). */
  const slotPicture = (imageId: string, width: number, height: number): IReferenceLayoutSlot => ({
    image_id: imageId,
    w: Math.round(width),
    h: Math.round(height),
    by: currentUser?.id ?? null,
    by_name: currentUser?.name ?? null,
    by_avatar: currentUser?.avatar ?? null,
    at: new Date().toISOString(),
  });

  /** Slot pictures as ordinary image items next to their layout (nothing taken out of a layout is lost). */
  const popOutItems = (host: IReferenceItem, slots: IReferenceLayoutSlot[], at?: IRect): IReferenceItem[] => {
    const scale = viewRef.current.scale;
    const zBase = zRange().max + 1;
    return slots.filter(isSlotFilled).map((slot, index) => {
      const ratio = slot.w && slot.h ? slot.h / slot.w : 0.75;
      const width = at?.width ?? Math.max(host.width / 3, 120 / scale);
      const offset = (index * 24) / scale;
      return {
        id: newId(),
        type: 'image',
        x: (at?.x ?? host.x + host.width + 24 / scale) + offset,
        y: (at?.y ?? host.y) + offset,
        width,
        height: at?.height ?? width * ratio,
        z_index: zBase + index,
        data: { image_id: slot.image_id },
        ...(slot.by ? { created_by: slot.by, created_by_name: slot.by_name, created_by_avatar: slot.by_avatar } : {}),
      };
    });
  };

  /** Saves a layout's new grid or slots as one undo step; `extra` are pictures that left it. */
  const saveLayout = (host: IReferenceItem, layout: IReferenceLayout, extra: IReferenceItem[] = [], snapshot?: IReferenceItem[]) => {
    record(snapshot);
    patchItems([{ id: host.id, data: { ...host.data, layout } }]);
    if (extra.length) void addItems(extra);
  };

  /** Puts pictures into a layout's next empty slots; what does not fit goes next to it as images. */
  const fillLayout = (target: ISlotRef, fills: IReferenceLayoutSlot[], replaceFirst: boolean) => {
    const host = findLayout(target.itemId);
    if (!host) {
      // The layout was deleted while the pictures were uploading: they go on the board instead.
      const center = viewportCenter();
      const loose = popOutItems({ ...EMPTY_HOST, x: center.x, y: center.y, width: 360 / viewRef.current.scale }, fills);
      if (loose.length) {
        record();
        void addItems(loose);
      }
      return;
    }
    const result = fillSlots(normalizeLayout(host.data.layout), fills, target.index, replaceFirst);
    saveLayout(host, result.layout, popOutItems(host, [...result.replaced, ...result.overflow]));
    setSelectedIds([host.id]);
    if (result.filled.length) setActiveSlot({ itemId: host.id, index: result.filled[0] });
  };
  const fillLayoutRef = useRef(fillLayout);
  useEffect(() => {
    fillLayoutRef.current = fillLayout;
  });

  /** Opens the file picker for one slot (its "+", or a double click on an empty slot). */
  const openSlotPicker = useCallback((itemId: string, index: number) => {
    slotTargetRef.current = { itemId, index };
    slotInputRef.current?.click();
  }, []);

  /** The layout slot under a board point, top-most first; `exceptIds` are the items being dragged. */
  const slotUnder = (world: Point, exceptIds?: ReadonlySet<string> | Map<string, unknown>): ISlotRef | null => {
    const layouts = sortForDisplay(itemsRef.current).filter(
      item => item.type === 'layout' && !isLocked(item) && !exceptIds?.has(item.id)
    );
    for (let i = layouts.length - 1; i >= 0; i -= 1) {
      const host = layouts[i];
      if (!containsPoint(host, world.x, world.y)) continue;
      const index = slotAt(normalizeLayout(host.data.layout), host.width, host.height, world.x - host.x, world.y - host.y);
      return index >= 0 ? { itemId: host.id, index } : null;
    }
    return null;
  };

  /** The slot a press landed on, read from the page (the slot elements carry their index). */
  const slotOfTarget = (target: HTMLElement): ISlotRef | null => {
    const slotElement = target.closest<HTMLElement>('[data-layout-slot]');
    const itemId = slotElement?.closest<HTMLElement>('[data-item-id]')?.dataset.itemId;
    const index = Number(slotElement?.dataset.layoutSlot);
    return slotElement && itemId && Number.isInteger(index) ? { itemId, index } : null;
  };

  /** A slot's picture area inside its layout item (the caption line excluded). */
  const slotPictureRect = (host: IReferenceItem, index: number): IRect | null => {
    const layout = normalizeLayout(host.data.layout);
    const rect = slotRects(layout, host.width, host.height)[index];
    if (!rect) return null;
    return { ...rect, height: rect.height - (layout.captions ? captionHeight(rect.width, rect.height) : 0) };
  };

  /** The layout of a slot-pan drag with the picture moved to where the pointer is; computed from `host`. */
  const pannedLayout = (host: IReferenceItem, index: number, start: Point, world: Point): IReferenceLayout | null => {
    const layout = normalizeLayout(host.data.layout);
    const slot = layout.slots[index];
    const rect = slotPictureRect(host, index);
    if (!rect || !isSlotFilled(slot) || !slot.w || !slot.h) return null;
    return setSlot(layout, index, panSlot(slot, slot.w, slot.h, rect.width, rect.height, world.x - start.x, world.y - start.y));
  };

  /** The layout of a divider drag with the divider under the pointer; computed from `host`. */
  const dividedLayout = (host: IReferenceItem, axis: 'row' | 'col', index: number, start: Point, world: Point): IReferenceLayout => {
    const layout = normalizeLayout(host.data.layout);
    const tracks = axis === 'row' ? layout.rows : layout.cols;
    const side = axis === 'row' ? host.height : host.width;
    // Only the part of the side the tracks share moves with the pointer (not padding and gaps).
    const usable = Math.max(1, side - layout.padding * 2 - layout.gap * (tracks.length - 1));
    const delta = ((axis === 'row' ? world.y - start.y : world.x - start.x) / usable);
    return moveDivider(layout, axis, index, delta);
  };

  const addLayout = (presetKey: string, rows: number, cols: number) => {
    const item = createLayoutItem(presetKey, { rows, cols }, viewportCenter(), zRange().max + 1, { scale: viewRef.current.scale });
    record();
    void addItems([item]);
    setSelectedIds([item.id]);
    setActiveSlot(null);
    setTool('select');
    setIsLayoutPickerOpen(false);
    containerRef.current?.focus({ preventScroll: true });
  };

  /** Zooms the picture of the slot being edited; the whole editing session is one undo step. */
  const hasRecordedSlotEditRef = useRef(false);
  const zoomSlot = (factor: number) => {
    const edit = slotEditRef.current;
    const host = findLayout(edit?.itemId);
    if (!edit || !host) return;
    const layout = normalizeLayout(host.data.layout);
    const slot = layout.slots[edit.index];
    if (!isSlotFilled(slot)) return;
    const zoom = Math.max(1, Math.min(MAX_SLOT_ZOOM, (slot.zoom ?? 1) * factor));
    if (zoom === (slot.zoom ?? 1)) return;
    if (!hasRecordedSlotEditRef.current) {
      hasRecordedSlotEditRef.current = true;
      record();
    }
    patchItems([{ id: host.id, data: { ...host.data, layout: setSlot(layout, edit.index, { ...slot, zoom: zoom === 1 ? undefined : zoom }) } }]);
  };
  const zoomSlotRef = useRef(zoomSlot);
  useEffect(() => {
    zoomSlotRef.current = zoomSlot;
  });
  useEffect(() => {
    hasRecordedSlotEditRef.current = false;
  }, [slotEdit]);

  // Browsers send `paste` to the page body unless a text field has focus, so it
  // is caught on the document and handled only while the board itself has focus.
  const handlePaste = (e: ClipboardEvent) => {
    // The paste arrived, so the Ctrl+V fallback is not needed.
    window.clearTimeout(pasteFallbackRef.current);
    const board = containerRef.current;
    const active = document.activeElement;
    if (!board || !active || !board.contains(active) || isEditableTarget(active)) return;
    const files = Array.from(e.clipboardData?.files ?? []);
    const hasMedia = files.some(file => file.type.startsWith('image/') || file.type.startsWith('video/'));
    // Copying on the board leaves a marker on the system clipboard, so a picture
    // copied elsewhere afterwards wins, and board items win otherwise.
    const isBoardCopy = e.clipboardData?.getData('text/plain') === BOARD_CLIPBOARD_MARKER;
    if (clipboardRef.current.length && (isBoardCopy || !hasMedia)) {
      e.preventDefault();
      pasteItems();
    } else if (hasMedia) {
      e.preventDefault();
      const stamp = clipboardStampRef.current;
      if (clipboardRef.current.length && stamp && files.length === 1) {
        // The picture may be the one a board copy put on the clipboard: then paste the items themselves.
        void matchesClipboardStamp(files[0], stamp).then(isOwn => (isOwn ? pasteItemsRef.current() : addImages(files)));
      } else if (activeSlotNow) {
        // A layout slot is picked: the picture goes into it.
        void addImages(files, undefined, { ...activeSlotNow, replaceFirst: true });
      } else {
        void addImages(files);
      }
    }
  };
  const handlePasteRef = useRef(handlePaste);
  useEffect(() => {
    handlePasteRef.current = handlePaste;
  });
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => handlePasteRef.current(e);
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const world = eventPoint(e).world;
    // Files dropped on a layout fill its slots, starting with the one under the pointer.
    const slot = slotOfTarget(e.target as HTMLElement) ?? slotUnder(world);
    const host = findLayout(slot?.itemId);
    void addImages(Array.from(e.dataTransfer.files), world, slot && host && !isLocked(host) ? slot : undefined);
  };

  // ---- Import ------------------------------------------------------------

  const importArchive = async (file: File) => {
    if (!projectId) return;
    try {
      // Read a slice at a time: a board file with videos can be far larger than memory.
      const archive = await openBoardArchive(file);
      if (!archive.items.length) throw new Error('Empty board');

      // Keep an existing board intact: place the import to its right.
      const existing = getBounds(itemsRef.current);
      const incoming = getBounds(archive.items);
      const dx = existing && incoming ? existing.x + existing.width + 200 - incoming.x : 0;
      const dy = existing && incoming ? existing.y - incoming.y : 0;
      const zBase = zRange().max + 1;

      const imageNames = [
        ...new Set(archive.items.flatMap(item => [item.image, item.poster, ...(item.slotImages ?? [])]).filter(Boolean)),
      ] as string[];
      const videoNames = [...new Set(archive.items.map(item => item.video).filter(Boolean))] as string[];
      setImportProgress({ done: 0, total: imageNames.length + videoNames.length });
      const imageIds = new Map<string, string>();
      for (const name of imageNames) {
        const res = await projectReferenceBoardApiService.uploadImage(projectId, await archive.getFile(name));
        if (!res.done) throw new Error(res.message || `Upload failed: ${name}`);
        imageIds.set(name, res.body.id);
        setImportProgress(p => (p ? { ...p, done: p.done + 1 } : p));
      }
      const videoIds = new Map<string, string>();
      for (const name of videoNames) {
        const res = await projectReferenceBoardApiService.uploadVideo(projectId, await archive.getFile(name));
        if (!res.done) throw new Error(res.message || `Upload failed: ${name}`);
        videoIds.set(name, res.body.id);
        setImportProgress(p => (p ? { ...p, done: p.done + 1 } : p));
      }

      const newItems: IReferenceItem[] = archive.items.map(({ image, video, poster, slotImages, ...item }) => ({
        ...item,
        id: newId(),
        x: item.x + dx,
        y: item.y + dy,
        z_index: item.z_index + zBase,
        data: slotImages && item.data.layout
          ? {
              ...item.data,
              layout: {
                ...item.data.layout,
                slots: item.data.layout.slots.map((slot, index) => {
                  const name = slotImages[index];
                  return name ? { ...slot, image_id: imageIds.get(name) } : slot;
                }),
              },
            }
          : image
          ? { ...item.data, image_id: imageIds.get(image) }
          : video
            ? {
                ...item.data,
                video_id: videoIds.get(video),
                ...(poster ? { poster_id: imageIds.get(poster) } : {}),
              }
            : item.data,
      }));
      record();
      for (let i = 0; i < newItems.length; i += IMPORT_CHUNK) {
        await addItems(newItems.slice(i, i + IMPORT_CHUNK));
      }
      messageApi.success(
        t('referenceImportDone', {
          defaultValue: 'Imported {{count}} items',
          count: newItems.length,
        })
      );
      setTimeout(fitToContent, 0);
    } catch (error) {
      logger.error('Reference board import failed', error);
      messageApi.error(
        t('referenceImportFailed', {
          defaultValue: 'Import failed. Choose a board export (.zip) and try again.',
        })
      );
      void reload();
    } finally {
      setImportProgress(null);
    }
  };

  // ---- Pointer interactions ------------------------------------------------

  /** Every board position the pointer passed since the last event (fast pen strokes stay smooth). */
  const coalescedWorldPoints = (e: ReactPointerEvent<HTMLDivElement>): Point[] => {
    const native = e.nativeEvent as PointerEvent;
    const events = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [];
    return (events.length ? events : [native]).map(event => eventPoint(event).world);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    // Drawers and modals are portals: their events bubble here through React only.
    if (!e.currentTarget.contains(target) || target.closest('[data-board-ui]')) return;
    const { sx, sy, world } = eventPoint(e);
    containerRef.current?.focus({ preventScroll: true });
    // A text selection left on the page turns a press inside it into a native drag of the
    // selection, and the browser then cancels the pointer mid-drag (see finishDrag).
    window.getSelection?.()?.removeAllRanges();
    e.currentTarget.setPointerCapture(e.pointerId);
    lastWorldRef.current = world;

    if (e.button === 1 || (e.button === 0 && (tool === 'hand' || isSpaceDownRef.current))) {
      dragRef.current = { kind: 'pan', sx, sy, view: viewRef.current };
      return;
    }
    if (e.button !== 0) return;

    // Every tool but Select works on top of what is under the pointer: it never picks up an item.
    if (tool === 'comment') {
      dragRef.current = {
        kind: 'release',
        run: () => {
          setCommentDraft(world);
          setActiveCommentId(null);
          setTool('select');
        },
      };
      return;
    }

    if (tool === 'draw') {
      dragRef.current = { kind: 'draw', points: [[world.x, world.y]] };
      setDraftPoints([[world.x, world.y]]);
      return;
    }

    if (tool === 'eraser') {
      const hits = new Set(strokesHitByEraser(itemsRef.current, world, world, ERASER_RADIUS / viewRef.current.scale));
      dragRef.current = { kind: 'erase', last: world, hits, before: itemsRef.current };
      setErasingIds(new Set(hits));
      return;
    }

    if (tool === 'hand') return;

    if (tool !== 'select') {
      dragRef.current = { kind: 'create', tool, start: world };
      return;
    }

    setCommentDraft(null);
    setActiveCommentId(null);

    // A picture being placed inside its slot: a press on it moves it, a press elsewhere ends that.
    if (slotEdit) {
      const pressedSlot = slotOfTarget(target);
      const host = findLayout(slotEdit.itemId);
      if (host && pressedSlot?.itemId === slotEdit.itemId && pressedSlot.index === slotEdit.index) {
        dragRef.current = { kind: 'slot-pan', item: host, index: slotEdit.index, start: world, before: itemsRef.current };
        return;
      }
      setSlotEdit(null);
    }

    const grip = target.closest<HTMLElement>('[data-slot-grip]');
    if (grip) {
      const host = findLayout(grip.closest<HTMLElement>('[data-item-id]')?.dataset.itemId);
      if (host && !isLocked(host)) {
        const from = Number(grip.dataset.slotGrip);
        setActiveSlot({ itemId: host.id, index: from });
        dragRef.current = { kind: 'slot-swap', itemId: host.id, from };
        return;
      }
    }

    const dividerElement = target.closest<HTMLElement>('[data-layout-divider]');
    if (dividerElement && selectedItems.length === 1 && selectedItems[0].type === 'layout') {
      const [axis, index] = (dividerElement.dataset.layoutDivider ?? '').split(':');
      dragRef.current = {
        kind: 'layout-divider',
        item: selectedItems[0],
        axis: axis === 'row' ? 'row' : 'col',
        index: Number(index),
        start: world,
        before: itemsRef.current,
      };
      return;
    }

    const endpoint = target.closest<HTMLElement>('[data-endpoint]')?.dataset.endpoint;
    if (endpoint && selectedItems.length === 1 && isStraightLine(selectedItems[0])) {
      const line = selectedItems[0];
      const index = endpoint === '1' ? 1 : 0;
      dragRef.current = {
        kind: 'endpoint',
        item: line,
        index,
        fixed: worldPoints(line)[1 - index],
        before: itemsRef.current,
      };
      return;
    }

    const handle = target.closest<HTMLElement>('[data-handle]')?.dataset.handle as ItemHandle | undefined;
    if (handle && selectedItems.length === 1) {
      dragRef.current = {
        kind: 'resize',
        start: world,
        handle,
        item: selectedItems[0],
        before: itemsRef.current,
      };
      return;
    }
    if (handle && selectedItems.length > 1 && groupResizeBox(selectedItems)) {
      dragRef.current = {
        kind: 'group-resize',
        start: world,
        handle: handle as ResizeHandle,
        items: selectedItems,
        before: itemsRef.current,
      };
      return;
    }

    const itemId = target.closest<HTMLElement>('[data-item-id]')?.dataset.itemId;
    if (!itemId) {
      setActiveSlot(null);
      if (!e.shiftKey) setSelectedIds([]);
      dragRef.current = { kind: 'marquee', start: world, isAdditive: e.shiftKey };
      return;
    }

    // Second quick press on the same item: edit its text.
    const last = lastPressRef.current;
    lastPressRef.current = { id: itemId, time: e.timeStamp };
    const pressed = itemsRef.current.find(item => item.id === itemId);
    const pressedSlot = pressed?.type === 'layout' ? slotOfTarget(target) : null;
    if (pressedSlot?.itemId !== activeSlot?.itemId) setActiveSlot(null);
    // Second quick press on a layout slot: place its picture inside the slot, or pick one for an empty slot.
    if (last?.id === itemId && e.timeStamp - last.time < 400 && pressed && pressedSlot && !isLocked(pressed)) {
      const isFilled = isSlotFilled(normalizeLayout(pressed.data.layout).slots[pressedSlot.index]);
      setSelectedIds([itemId]);
      setActiveSlot(pressedSlot);
      dragRef.current = {
        kind: 'release',
        run: () => (isFilled ? setSlotEdit(pressedSlot) : openSlotPicker(pressedSlot.itemId, pressedSlot.index)),
      };
      return;
    }
    if (
      last?.id === itemId &&
      e.timeStamp - last.time < 400 &&
      pressed &&
      !isLocked(pressed) &&
      TEXT_TYPES.includes(pressed.type)
    ) {
      setSelectedIds([itemId]);
      dragRef.current = { kind: 'release', run: () => setEditingId(itemId) };
      return;
    }

    // Locked items can be selected (to unlock them) but not moved.
    if (pressed && isLocked(pressed)) {
      setSelectedIds(e.shiftKey ? [...new Set([...selectedIds, itemId])] : [itemId]);
      return;
    }

    let nextSelection = selectedIds;
    if (e.shiftKey) {
      nextSelection = selectedIds.includes(itemId)
        ? selectedIds.filter(id => id !== itemId)
        : [...selectedIds, itemId];
    } else if (!selectedIds.includes(itemId)) {
      nextSelection = [itemId];
    }
    setSelectedIds(nextSelection);

    // Moving a frame carries everything that sits inside it.
    const all = itemsRef.current;
    const moving = new Set(nextSelection);
    all
      .filter(item => item.type === 'frame' && moving.has(item.id))
      .forEach(frame =>
        all.forEach(item => {
          if (!isLocked(item) && containsPoint(frame, item.x + item.width / 2, item.y + item.height / 2)) {
            moving.add(item.id);
          }
        })
      );
    all.forEach(item => isLocked(item) && moving.delete(item.id));
    const origins = new Map<string, Point>();
    all.forEach(item => moving.has(item.id) && origins.set(item.id, { x: item.x, y: item.y }));

    // Snap targets: the other items currently on screen (lines and drawings excluded).
    const el = containerRef.current;
    const topLeft = screenToWorld(viewRef.current, 0, 0);
    const bottomRight = screenToWorld(viewRef.current, el?.clientWidth ?? 0, el?.clientHeight ?? 0);
    const screenRect = normalizeRect(topLeft.x, topLeft.y, bottomRight.x, bottomRight.y);
    const isBox = (item: IReferenceItem) => item.type !== 'line' && item.type !== 'draw';
    dragRef.current = {
      kind: 'move',
      start: world,
      origins,
      hasMoved: false,
      box: getBounds(all.filter(item => moving.has(item.id) && isBox(item))),
      targets: all.filter(item => !moving.has(item.id) && isBox(item) && rectsIntersect(screenRect, item)),
      dx: 0,
      dy: 0,
      before: all,
      slot: pressedSlot,
    };
  };

  /** The single image being moved by a drag, when that is all it moves (it can be dropped into a layout slot). */
  const draggedImage = (drag: Extract<DragState, { kind: 'move' }>): IReferenceItem | null => {
    if (drag.origins.size !== 1) return null;
    const [id] = drag.origins.keys();
    const item = itemsRef.current.find(candidate => candidate.id === id);
    return item?.type === 'image' && item.data.image_id ? item : null;
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const { sx, sy, world } = eventPoint(e);
    presence.sendCursor(world);
    if (tool === 'eraser') setEraserAt({ x: sx, y: sy });
    const drag = dragRef.current;
    if (!drag) return;
    // The button was released where the board did not hear it (another window, a menu...): end the
    // drag where the pointer last was instead of letting the item follow a pointer with no button.
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      finishDrag(lastWorldRef.current, e.shiftKey, false);
      return;
    }
    lastWorldRef.current = world;

    switch (drag.kind) {
      case 'pan':
        setView({ ...drag.view, x: drag.view.x + sx - drag.sx, y: drag.view.y + sy - drag.sy });
        break;
      case 'move': {
        let dx = world.x - drag.start.x;
        let dy = world.y - drag.start.y;
        if (!drag.hasMoved && Math.hypot(dx, dy) * viewRef.current.scale < 3) break;
        drag.hasMoved = true;
        // Align to nearby items; hold Alt to move freely.
        if (drag.box && prefs.snap && !e.altKey) {
          const moved = { ...drag.box, x: drag.box.x + dx, y: drag.box.y + dy };
          const snap = computeSnap(moved, drag.targets, SNAP_DISTANCE / viewRef.current.scale);
          dx += snap.x - moved.x;
          dy += snap.y - moved.y;
          setGuides(snap.guides);
        } else {
          setGuides([]);
        }
        drag.dx = dx;
        drag.dy = dy;
        patchItems(
          [...drag.origins].map(([id, origin]) => ({ id, x: origin.x + dx, y: origin.y + dy })),
          false
        );
        // One image dragged over a layout: the slot it would go into lights up.
        setDropSlot(draggedImage(drag) ? slotUnder(world, drag.origins) : null);
        break;
      }
      case 'slot-pan': {
        const layout = pannedLayout(drag.item, drag.index, drag.start, world);
        if (layout) patchItems([{ id: drag.item.id, data: { ...drag.item.data, layout } }], false);
        break;
      }
      case 'slot-swap': {
        const over = slotUnder(world);
        setDropSlot(over && over.itemId === drag.itemId && over.index !== drag.from ? over : null);
        break;
      }
      case 'layout-divider':
        patchItems(
          [{ id: drag.item.id, data: { ...drag.item.data, layout: dividedLayout(drag.item, drag.axis, drag.index, drag.start, world) } }],
          false
        );
        break;
      case 'resize':
        patchItems([resizeItem(drag.item, drag.handle, drag.start, world, e.shiftKey)], false);
        break;
      case 'group-resize':
        patchItems(scaleGroup(drag.items, drag.handle, drag.start, world), false);
        break;
      case 'endpoint': {
        const end = e.shiftKey ? snapAngle(drag.fixed, world) : world;
        patchItems([lineEnds(drag, end)], false);
        break;
      }
      case 'marquee':
      case 'create':
        if (drag.kind === 'create' && (drag.tool === 'line' || drag.tool === 'arrow')) {
          // Shift holds the line at 0°, 45°, 90°…
          const end = e.shiftKey ? snapAngle(drag.start, world) : world;
          setDraftPoints([
            [drag.start.x, drag.start.y],
            [end.x, end.y],
          ]);
        } else {
          setDraftRect(normalizeRect(drag.start.x, drag.start.y, world.x, world.y));
        }
        break;
      case 'draw':
        coalescedWorldPoints(e).forEach(point => drag.points.push([point.x, point.y]));
        setDraftPoints([...drag.points]);
        break;
      case 'erase': {
        const hits = strokesHitByEraser(itemsRef.current, drag.last, world, ERASER_RADIUS / viewRef.current.scale);
        drag.last = world;
        const fresh = hits.filter(id => !drag.hits.has(id));
        if (fresh.length) {
          fresh.forEach(id => drag.hits.add(id));
          setErasingIds(new Set(drag.hits));
        }
        break;
      }
    }
  };

  /** The line of an endpoint drag with the moved end at `end`. */
  const lineEnds = (drag: Extract<DragState, { kind: 'endpoint' }>, end: Point) =>
    drag.index === 0 ? lineFromEndpoints(drag.item, end, drag.fixed) : lineFromEndpoints(drag.item, drag.fixed, end);

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => finishDrag(eventPoint(e).world, e.shiftKey, true);

  /**
   * The browser took the pointer away (a native drag, a touch gesture…). Its cancel event carries
   * no position (0, 0): using it made a resized item jump to the corner of the screen. The drag
   * ends where the pointer last was; nothing is created or selected.
   */
  const handlePointerCancel = (e: ReactPointerEvent<HTMLDivElement>) =>
    finishDrag(lastWorldRef.current, e.shiftKey, false);

  /** Ends the current drag at `point` (board coordinates); `isRelease` is false for a cancelled one. */
  const finishDrag = (point: Point | null, isShiftDown: boolean, isRelease: boolean) => {
    const drag = dragRef.current;
    // Remote changes that waited for this gesture go in first; what the gesture did is then saved
    // on top of them (the last write wins, and it is this one).
    const heldHost = drag && (drag.kind === 'slot-pan' || drag.kind === 'layout-divider') ? findLayout(drag.item.id) : undefined;
    releaseHeld(dragItemIds(drag));
    dragRef.current = null;
    setDropSlot(null);
    setDraftRect(null);
    setDraftPoints(null);
    setGuides([]);
    if (!drag) return;
    const world = point ?? lastWorldRef.current ?? { x: 0, y: 0 };
    const scale = viewRef.current.scale;

    switch (drag.kind) {
      case 'release':
        if (isRelease) drag.run();
        break;
      case 'move': {
        if (!drag.hasMoved) {
          // A click on a layout slot picks it (paste goes there; its actions show in the toolbar).
          if (isRelease && drag.slot) setActiveSlot(drag.slot);
          break;
        }
        // One image dropped on a layout slot moves into it; a picture already there comes out
        // to where the image was.
        const image = isRelease ? draggedImage(drag) : null;
        const slot = image ? slotUnder(world, drag.origins) : null;
        const host = findLayout(slot?.itemId);
        if (image && slot && host) {
          const origin = drag.origins.get(image.id) ?? { x: image.x, y: image.y };
          const result = fillSlots(
            normalizeLayout(host.data.layout),
            [
              {
                image_id: image.data.image_id,
                w: Math.round(image.width * 1000),
                h: Math.round(image.height * 1000),
                by: image.created_by ?? null,
                by_name: image.created_by_name ?? null,
                by_avatar: image.created_by_avatar ?? null,
                at: image.created_at,
              },
            ],
            slot.index,
            true
          );
          const replaced = popOutItems(host, result.replaced, { x: origin.x, y: origin.y, width: image.width, height: image.height });
          saveLayout(host, result.layout, replaced, drag.before);
          removeItems([image.id]);
          setSelectedIds([host.id]);
          setActiveSlot(slot);
          break;
        }
        record(drag.before);
        patchItems([...drag.origins].map(([id, o]) => ({ id, x: o.x + drag.dx, y: o.y + drag.dy })));
        break;
      }
      case 'slot-pan':
      case 'layout-divider': {
        if (world.x === drag.start.x && world.y === drag.start.y) break;
        // Computed from the layout as it is now: a change somebody else saved during the drag stays.
        const host = findLayout(drag.item.id);
        if (!host) break;
        const base = host === heldHost ? drag.item : host;
        const layout =
          drag.kind === 'slot-pan'
            ? pannedLayout(base, drag.index, drag.start, world)
            : dividedLayout(base, drag.axis, drag.index, drag.start, world);
        if (!layout) break;
        if (drag.kind === 'slot-pan' && hasRecordedSlotEditRef.current) {
          patchItems([{ id: host.id, data: { ...host.data, layout } }]);
        } else {
          if (drag.kind === 'slot-pan') hasRecordedSlotEditRef.current = true;
          record(drag.before);
          patchItems([{ id: host.id, data: { ...host.data, layout } }]);
        }
        break;
      }
      case 'slot-swap': {
        const over = isRelease ? slotUnder(world) : null;
        const host = findLayout(drag.itemId);
        if (!host || !over || over.itemId !== drag.itemId || over.index === drag.from) break;
        saveLayout(host, swapSlots(normalizeLayout(host.data.layout), drag.from, over.index));
        setActiveSlot(over);
        break;
      }
      case 'resize':
        record(drag.before);
        patchItems([resizeItem(drag.item, drag.handle, drag.start, world, isShiftDown)]);
        break;
      case 'group-resize': {
        // One undo step and one save for the whole group; a press without a drag changes nothing.
        if (world.x === drag.start.x && world.y === drag.start.y) break;
        record(drag.before);
        patchItems(scaleGroup(drag.items, drag.handle, drag.start, world));
        break;
      }
      case 'endpoint': {
        const end = isShiftDown ? snapAngle(drag.fixed, world) : world;
        const original = worldPoints(drag.item)[drag.index];
        if (original && original.x === end.x && original.y === end.y) break;
        record(drag.before);
        patchItems([lineEnds(drag, end)]);
        break;
      }
      case 'marquee': {
        if (!isRelease) break;
        const rect = normalizeRect(drag.start.x, drag.start.y, world.x, world.y);
        if (rect.width * scale < 3 && rect.height * scale < 3) break;
        const hit = itemsRef.current
          .filter(item => !isLocked(item) && rectsIntersect(rect, item))
          .map(item => item.id);
        setSelectedIds(prev => (drag.isAdditive ? [...new Set([...prev, ...hit])] : hit));
        break;
      }
      case 'draw':
        if (drag.points.length > 1) {
          record();
          void addItems([
            pathItemFromPoints(
              'draw',
              thinPoints(drag.points, 1.5 / scale),
              { stroke_width: prefs.penWidth / scale, ...(prefs.strokeColor ? { stroke: prefs.strokeColor } : {}) },
              zRange().max + 1
            ),
          ]);
        }
        break;
      case 'erase': {
        setErasingIds(NO_IDS);
        const ids = [...drag.hits].filter(id => itemsRef.current.some(item => item.id === id));
        if (!ids.length) break;
        // One undo step brings back every stroke of this pass; the server deletes them like Delete.
        record(drag.before);
        removeItems(ids);
        setSelectedIds(prev => prev.filter(id => !drag.hits.has(id)));
        break;
      }
      case 'create': {
        if (!isRelease) break;
        if (drag.tool === 'line' || drag.tool === 'arrow') {
          const end = isShiftDown ? snapAngle(drag.start, world) : world;
          if (Math.hypot(end.x - drag.start.x, end.y - drag.start.y) * scale < 4) break;
          const line = pathItemFromPoints(
            'line',
            [
              [drag.start.x, drag.start.y],
              [end.x, end.y],
            ],
            {
              stroke_width: prefs.lineWidth / scale,
              ...(drag.tool === 'arrow' ? { arrow: true } : {}),
              ...(prefs.strokeColor ? { stroke: prefs.strokeColor } : {}),
            },
            zRange().max + 1
          );
          record();
          void addItems([line]);
          setSelectedIds([line.id]);
          setTool('select');
          break;
        }
        let rect = normalizeRect(drag.start.x, drag.start.y, world.x, world.y);
        if (rect.width * scale < 6 && rect.height * scale < 6) {
          const [w, h] = DEFAULT_SIZE[drag.tool];
          rect = { x: drag.start.x, y: drag.start.y, width: w / scale, height: h / scale };
        }
        const item = createBoxItem(
          drag.tool,
          rect,
          scale,
          zRange(),
          t('referenceFrameDefault', { defaultValue: 'Frame' })
        );
        if (drag.tool === 'text' && prefs.textColor) item.data = { ...item.data, color: prefs.textColor };
        record();
        void addItems([item]);
        setSelectedIds([item.id]);
        setEditingId(item.id);
        setTool('select');
        break;
      }
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    // Typing in a note, a comment or a search box is never a board shortcut.
    if (!e.currentTarget.contains(target) || isEditableTarget(target)) return;
    const isMod = e.ctrlKey || e.metaKey;
    // By physical key, so the shortcuts also work on Arabic and other layouts.
    const letter = shortcutLetter(e);
    if (e.key === ' ') {
      if (target !== e.currentTarget) return;
      isSpaceDownRef.current = true;
      e.preventDefault();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.length) {
      e.preventDefault();
      deleteSelection();
    } else if (e.key === 'Escape' && slotEdit) {
      // First Escape only ends placing the picture inside its slot.
      setSlotEdit(null);
    } else if (e.key === 'Escape') {
      setActiveSlot(null);
      setSelectedIds([]);
      setTool('select');
      setCommentDraft(null);
      setActiveCommentId(null);
    } else if (!isMod && !e.altKey && !e.shiftKey && letter === 'e') {
      pickTool('eraser');
    } else if (!isMod && !e.altKey && !e.shiftKey && letter === 'g') {
      setIsLayoutPickerOpen(true);
    } else if (!isMod || e.altKey) {
      return;
    } else if (letter === 'z') {
      e.preventDefault();
      stepHistory(e.shiftKey ? 'redo' : 'undo');
    } else if (letter === 'y') {
      e.preventDefault();
      stepHistory('redo');
    } else if (letter === 'c') {
      copySelection();
    } else if (letter === 'x') {
      e.preventDefault();
      cutSelection();
    } else if (letter === 'v') {
      // The browser's own paste event does the work (it also carries pictures).
      // If none arrives, paste the copied items anyway.
      window.clearTimeout(pasteFallbackRef.current);
      pasteFallbackRef.current = window.setTimeout(() => pasteItemsRef.current(), 150);
    } else if (letter === 'd') {
      e.preventDefault();
      duplicateSelection();
    } else if (letter === 'a') {
      e.preventDefault();
      selectAll();
    }
  };

  // ---- Selection actions ---------------------------------------------------

  const deleteSelection = () => {
    const ids = selectedItems.filter(item => !isLocked(item)).map(item => item.id);
    if (!ids.length) {
      if (selectedItems.length) {
        messageApi.info(
          t('referenceLockedHint', { defaultValue: 'This item is locked. Unlock it first to delete or cut it.' })
        );
      }
      return;
    }
    record();
    removeItems(ids);
    setSelectedIds(prev => prev.filter(id => !ids.includes(id)));
  };

  const selectAll = () =>
    setSelectedIds(itemsRef.current.filter(item => !isLocked(item)).map(item => item.id));

  // Marks the system clipboard so the next paste means these items (see handlePaste).
  const writeClipboardMarker = () => {
    clipboardStampRef.current = null;
    void navigator.clipboard?.writeText(BOARD_CLIPBOARD_MARKER).catch(() => undefined);
  };

  /**
   * Also puts the copied pictures on the system clipboard, so they paste into other
   * programs: one picture as it is, several items as one picture of the selection.
   */
  const copyToSystemClipboard = (copied: IReferenceItem[]) => {
    const pictures = copied.filter(item => item.type === 'image' && item.data.image_id);
    if (!pictures.length || !canWriteImagesToClipboard()) {
      writeClipboardMarker();
      return;
    }
    const picture =
      copied.length === 1
        ? getImageBlob(pictures[0].data.image_id as string)
        : renderBoardToPng(copied, {
            getImage: getImageBlob,
            videoLabel: t('referenceVideoLabel', { defaultValue: 'Video' }),
            textColor: token.colorText,
            background: token.colorBgLayout,
            fontFamily: getComputedStyle(document.body).fontFamily || 'sans-serif',
          });
    clipboardStampRef.current = null;
    writeImageToClipboard(picture)
      .then(stamp => {
        clipboardStampRef.current = stamp;
      })
      .catch(writeClipboardMarker);
  };

  const copySelection = () => {
    if (!selectedItems.length) return;
    clipboardRef.current = selectedItems;
    copyToSystemClipboard(selectedItems);
  };

  const selectedImages = selectedItems.filter(item => item.type === 'image' && item.data.image_id);
  const selectedVideos = selectedItems.filter(item => item.type === 'video' && item.data.video_id);
  const hasDownloadable = selectedImages.length + selectedVideos.length > 0;

  /** Saves the selected pictures (as stored) and videos to the user's device. */
  const downloadSelection = async () => {
    if (!projectId || !hasDownloadable) return;
    let failed = 0;
    for (const [index, item] of selectedImages.entries()) {
      try {
        const blob = await getImageBlob(item.data.image_id as string);
        downloadBlob(blob, imageFileName(exportName(), index, selectedImages.length, blob.type));
        // Browsers drop downloads started in the same instant.
        await new Promise(resolve => setTimeout(resolve, 250));
      } catch {
        failed += 1;
      }
    }
    for (const item of selectedVideos) {
      const link = document.createElement('a');
      link.href = projectReferenceBoardApiService.getVideoUrl(projectId, item.data.video_id as string);
      link.download = item.data.video_name || 'video';
      document.body.appendChild(link);
      link.click();
      link.remove();
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    if (failed) {
      messageApi.error(
        t('referenceDownloadFailed', { defaultValue: '{{count}} image(s) could not be downloaded.', count: failed })
      );
    }
  };

  const cutSelection = () => {
    const movable = selectedItems.filter(item => !isLocked(item));
    if (!movable.length) {
      deleteSelection();
      return;
    }
    clipboardRef.current = movable;
    copyToSystemClipboard(movable);
    deleteSelection();
  };

  /** Adds copies of `source` next to the originals and selects them. */
  const addCopies = (source: IReferenceItem[]) => {
    if (!source.length) return;
    const offset = 24 / viewRef.current.scale;
    const zBase = zRange().max + 1;
    const copies = sortForDisplay(source).map((item, index) => ({
      ...item,
      id: newId(),
      x: item.x + offset,
      y: item.y + offset,
      z_index: zBase + index,
      data: { ...item.data, locked: undefined },
    }));
    record();
    void addItems(copies);
    setSelectedIds(copies.map(item => item.id));
    // Pasting again steps further instead of stacking exactly on top.
    clipboardRef.current = clipboardRef.current === source ? copies : clipboardRef.current;
  };

  const pasteItems = () => addCopies(clipboardRef.current);
  const pasteItemsRef = useRef(pasteItems);
  useEffect(() => {
    pasteItemsRef.current = pasteItems;
  });
  const duplicateSelection = () => addCopies(selectedItems);

  const toggleLock = () => {
    if (!selectedItems.length) return;
    const shouldLock = selectedItems.some(item => !isLocked(item));
    record();
    patchItems(
      selectedItems.map(item => ({ id: item.id, data: { ...item.data, locked: shouldLock || undefined } }))
    );
  };

  // ---- Export --------------------------------------------------------------

  // Shares the board's image cache, queue and retries, so a big board exports without overloading the server.
  const getImageBlob = (imageId: string) => loadBoardImageBlob(projectId as string, imageId);

  const runExport = async (kind: 'png' | 'zip') => {
    if (!itemsRef.current.length || isExporting) return;
    if (kind === 'zip') {
      // The server builds and streams the file, so it goes straight to disk whatever the size of the videos.
      projectReferenceBoardApiService.downloadArchive(projectId as string);
      messageApi.info(
        t('referenceExportStarted', {
          defaultValue: 'The board file is downloading. With large videos it can take a while.',
        }),
        6
      );
      return;
    }
    setIsExporting(true);
    const key = 'reference-export';
    messageApi.open({
      key,
      type: 'loading',
      duration: 0,
      content: t('referenceExporting', { defaultValue: 'Preparing export…' }),
    });
    try {
      const blob = await renderBoardToPng(itemsRef.current, {
        getImage: getImageBlob,
        videoLabel: t('referenceVideoLabel', { defaultValue: 'Video' }),
        textColor: token.colorText,
        background: token.colorBgLayout,
        fontFamily: getComputedStyle(document.body).fontFamily || 'sans-serif',
      });
      setExportPreview({ url: URL.createObjectURL(blob), blob });
    } catch (error) {
      logger.error('Reference board export failed', error);
      messageApi.error(t('referenceExportFailed', { defaultValue: 'Could not export the board' }));
    } finally {
      messageApi.destroy(key);
      setIsExporting(false);
    }
  };

  const exportName = () =>
    `${(project?.name || 'project').replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'project'} - reference board`;

  const closeExportPreview = () => {
    if (exportPreview) URL.revokeObjectURL(exportPreview.url);
    setExportPreview(null);
  };

  const patchSelectionData = (change: (item: IReferenceItem) => IReferenceItemData | null) => {
    const patches: IReferenceItemPatch[] = [];
    selectedItems.forEach(item => {
      const data = isLocked(item) ? null : change(item);
      if (data) patches.push({ id: item.id, data: { ...item.data, ...data } });
    });
    if (!patches.length) return;
    record();
    patchItems(patches);
  };

  const applyColor = (color: string) =>
    patchSelectionData(item => {
      if (item.type === 'image' || item.type === 'video') return null;
      if (item.type === 'line' || item.type === 'draw') return { stroke: color };
      if (item.type === 'text') return { color };
      return { fill: color };
    });

  const scaleFont = (factor: number) =>
    patchSelectionData(item =>
      TEXT_TYPES.includes(item.type)
        ? { font_size: Math.max(1, (item.data.font_size ?? 16) * factor) }
        : null
    );

  /** Pen and line width, in screen pixels at the current zoom. */
  const applyStrokeWidth = (width: number) =>
    patchSelectionData(item =>
      item.type === 'line' || item.type === 'draw' ? { stroke_width: width / viewRef.current.scale } : null
    );

  const applyAlign = (align: 'left' | 'center' | 'right') =>
    patchSelectionData(item => (FITTED_TEXT_TYPES.includes(item.type) ? { align } : null));

  const applyFillOpacity = (opacity: number) =>
    patchSelectionData(item =>
      FILL_TYPES.includes(item.type) ? { fill_opacity: opacity >= 1 ? undefined : opacity } : null
    );

  /** Outline of text, notes, shapes and frames; turning it on gives it a visible width at this zoom. */
  const applyBorder = (change: { style?: ReferenceBorderStyle; color?: string; width?: number }) =>
    patchSelectionData(item => {
      if (!BORDER_TYPES.includes(item.type)) return null;
      const current = resolveBorder(item);
      const style = change.style ?? (current.style === 'none' ? 'solid' : current.style);
      const hasWidth = item.data.stroke_width !== undefined;
      return {
        border_style: style,
        ...(change.color ? { stroke: change.color } : {}),
        ...(change.width !== undefined
          ? { stroke_width: change.width / viewRef.current.scale }
          : style !== 'none' && !hasWidth
            ? { stroke_width: 2 / viewRef.current.scale }
            : {}),
      };
    });

  const reorderSelection = (toFront: boolean) => {
    const { min, max } = zRange();
    record();
    patchItems(
      selectedItems.map((item, index) => ({
        id: item.id,
        z_index: toFront ? max + 1 + index : min - selectedItems.length + index,
      }))
    );
  };

  const commitText = useCallback(
    (id: string, text: string) => {
      setEditingId(null);
      // What somebody else changed on this item while it was edited goes in first; the text on top.
      releaseHeld([id]);
      const item = itemsRef.current.find(i => i.id === id);
      if (!item) return;
      if (item.type === 'text' && !text.trim()) {
        record();
        removeItems([id]);
        setSelectedIds(prev => prev.filter(selected => selected !== id));
        return;
      }
      if (text !== (item.data.text ?? '')) {
        record();
        patchItems([{ id, ...grownTextBox(item, text), data: { ...item.data, text } }]);
      }
    },
    [itemsRef, patchItems, record, releaseHeld, removeItems]
  );

  /** Lays the selected images out in tidy rows, keeping their proportions. */
  const arrangeSelection = () => {
    const images = selectedItems.filter(item => item.type === 'image' && !isLocked(item));
    const bounds = getBounds(images);
    if (images.length < 2 || !bounds) return;
    const heights = images.map(item => item.height).sort((a, b) => a - b);
    const rowHeight = heights[Math.floor(heights.length / 2)];
    const area = images.reduce((sum, item) => sum + item.width * item.height, 0);
    // Keep the current spread when the images are already side by side;
    // otherwise aim for a block about 16:9.
    const width = Math.max(bounds.width, Math.sqrt((area * 16) / 9));
    // Reading order: top to bottom, then left to right.
    const ordered = [...images].sort((a, b) =>
      Math.abs(a.y - b.y) > rowHeight / 2 ? a.y - b.y : a.x - b.x
    );
    const patches = computePackPatches(ordered, { x: bounds.x, y: bounds.y, width }, {
      rowHeight,
      gap: rowHeight * 0.05,
    });
    record();
    patchItems(patches);
  };

  const addTemplate = () => {
    const template = buildTemplateItems(project?.name ?? '');
    // Keep what is already on the board: the template goes to its right.
    const existing = getBounds(itemsRef.current);
    const dx = existing ? existing.x + existing.width + 400 : 0;
    const dy = existing ? existing.y : 0;
    const { min, max } = zRange();
    record();
    void addItems(
      template.map(item => ({
        ...item,
        x: item.x + dx,
        y: item.y + dy,
        z_index: item.type === 'frame' ? min - 1 : max + item.z_index,
      }))
    );
    setTimeout(fitToContent, 0);
    setIsTemplatesOpen(false);
  };

  /** Saves the board, or the selection, as a template for the whole team. */
  const saveAsTemplate = async (choice: ISaveTemplateChoice) => {
    if (!projectId || isSavingTemplate) return;
    const source =
      choice.scope === 'selection' ? selectionForTemplate(itemsRef.current, selectedIds) : itemsRef.current;
    if (!source.length) {
      messageApi.info(t('referenceTemplateNothing', { defaultValue: 'There is nothing to save as a template.' }));
      return;
    }
    setIsSavingTemplate(true);
    try {
      // A small picture of what is saved; a template without one still works.
      let thumbnail: string | undefined;
      try {
        const picture = await renderBoardToPng(source, {
          getImage: getImageBlob,
          videoLabel: t('referenceVideoLabel', { defaultValue: 'Video' }),
          textColor: token.colorText,
          background: token.colorBgLayout,
          fontFamily: getComputedStyle(document.body).fontFamily || 'sans-serif',
        });
        thumbnail = await makeThumbnail(picture, token.colorBgLayout);
      } catch (error) {
        logger.error('Reference board template thumbnail failed', error);
      }
      const res = await projectReferenceBoardApiService.saveTemplate(projectId, {
        name: choice.name,
        description: choice.description,
        items: itemsForTemplate(source),
        include_images: choice.includeImages,
        thumbnail,
      });
      if (!res.done) throw new Error(res.message || 'Save failed');
      messageApi.success(
        t('referenceTemplateSaved', { defaultValue: 'Template “{{name}}” saved for your team', name: choice.name })
      );
      setIsSaveTemplateOpen(false);
      setTemplatesReloadKey(key => key + 1);
    } catch (error) {
      logger.error('Reference board template save failed', error);
      messageApi.error(
        t('referenceTemplateSaveFailed', {
          defaultValue: 'Could not save the template. With many large images or videos, try without images.',
        })
      );
    } finally {
      setIsSavingTemplate(false);
    }
  };

  /** Adds a team template to this board, in the middle of the screen, as one undo step. */
  const insertTeamTemplate = async (template: IReferenceBoardTemplate) => {
    if (!projectId || insertingTemplateId) return;
    setInsertingTemplateId(template.id);
    try {
      const res = await projectReferenceBoardApiService.insertTemplate(projectId, template.id);
      if (!res.done) throw new Error(res.message || 'Insert failed');
      const placed = placeTemplateItems(res.body.items ?? [], viewportCenter(), zRange());
      if (!placed.length) throw new Error('Empty template');
      record();
      for (let i = 0; i < placed.length; i += IMPORT_CHUNK) {
        await addItems(placed.slice(i, i + IMPORT_CHUNK));
      }
      setSelectedIds(placed.map(item => item.id));
      setTool('select');
      setIsTemplatesOpen(false);
      messageApi.success(
        t('referenceTemplateAdded', { defaultValue: 'Template “{{name}}” added to the board', name: template.name })
      );
    } catch (error) {
      logger.error('Reference board template insert failed', error);
      messageApi.error(t('referenceTemplateAddFailed', { defaultValue: 'Could not add the template.' }));
    } finally {
      setInsertingTemplateId(null);
    }
  };

  // ---- Layout actions (one selected layout) ---------------------------------

  const selectedLayout = selectedItems.length === 1 && selectedItems[0].type === 'layout' ? selectedItems[0] : null;
  const selectedLayoutData = selectedLayout ? normalizeLayout(selectedLayout.data.layout) : null;
  const canEditLayout = Boolean(selectedLayout && !isLocked(selectedLayout));

  const changeSelectedLayout = (presetKey: string, rows: number, cols: number) => {
    if (!selectedLayout || !selectedLayoutData || !canEditLayout) return;
    const result = changeLayout(selectedLayoutData, presetKey, { rows, cols });
    saveLayout(selectedLayout, result.layout, popOutItems(selectedLayout, result.overflow));
    setActiveSlot(null);
    setSlotEdit(null);
  };

  const setLayoutSpacing = (change: ILayoutSpacing) => {
    if (!selectedLayout || !selectedLayoutData || !canEditLayout) return;
    const toBoard = (value: number | undefined, current: number) => (value === undefined ? current : value / viewRef.current.scale);
    saveLayout(selectedLayout, {
      ...selectedLayoutData,
      gap: toBoard(change.gap, selectedLayoutData.gap),
      padding: toBoard(change.padding, selectedLayoutData.padding),
      radius: toBoard(change.radius, selectedLayoutData.radius),
    });
  };

  const addLayoutTrack = (axis: 'row' | 'col') => {
    if (!selectedLayout || !selectedLayoutData || !canEditLayout) return;
    const count = axis === 'row' ? selectedLayoutData.rows.length : selectedLayoutData.cols.length;
    saveLayout(selectedLayout, addGridTrack(selectedLayoutData, axis, count));
  };

  /** Removes the row or column of the picked slot, or the last one; its pictures go next to the layout. */
  const removeLayoutTrack = (axis: 'row' | 'col') => {
    if (!selectedLayout || !selectedLayoutData || !canEditLayout) return;
    const cols = selectedLayoutData.cols.length;
    const last = (axis === 'row' ? selectedLayoutData.rows.length : cols) - 1;
    const picked = activeSlotNow ? (axis === 'row' ? Math.floor(activeSlotNow.index / cols) : activeSlotNow.index % cols) : last;
    const result = removeGridTrack(selectedLayoutData, axis, picked);
    saveLayout(selectedLayout, result.layout, popOutItems(selectedLayout, result.overflow));
    setActiveSlot(null);
    setSlotEdit(null);
  };

  const toggleLayoutCaptions = () => {
    if (!selectedLayout || !selectedLayoutData || !canEditLayout) return;
    const { captions, ...rest } = selectedLayoutData;
    saveLayout(selectedLayout, captions ? rest : { ...rest, captions: true });
  };

  /** Changes the picked slot; `change` returns its new content. */
  const changeActiveSlot = (change: (slot: IReferenceLayoutSlot) => IReferenceLayoutSlot, extra: IReferenceItem[] = []) => {
    if (!selectedLayout || !selectedLayoutData || !canEditLayout || !activeSlotNow) return;
    const slot = selectedLayoutData.slots[activeSlotNow.index];
    if (!slot) return;
    saveLayout(selectedLayout, setSlot(selectedLayoutData, activeSlotNow.index, change(slot)), extra);
  };

  const toggleSlotFit = () =>
    changeActiveSlot(slot => ({ ...slot, fit: slot.fit === 'contain' ? undefined : 'contain', zoom: undefined, ox: undefined, oy: undefined }));

  const clearActiveSlot = () => {
    setSlotEdit(null);
    changeActiveSlot(emptiedSlot);
  };

  const popOutActiveSlot = () => {
    if (!selectedLayout || !selectedLayoutData || !activeSlotNow) return;
    setSlotEdit(null);
    changeActiveSlot(emptiedSlot, popOutItems(selectedLayout, [selectedLayoutData.slots[activeSlotNow.index]]));
  };

  const setSlotCaption = (text: string) =>
    changeActiveSlot(slot => {
      const { caption: _previous, ...rest } = slot;
      return text.trim() ? { ...rest, caption: text.trim() } : rest;
    });

  // ---- Comments --------------------------------------------------------------

  const commentAction = async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (error) {
      logger.error('Reference comment action failed', error);
      messageApi.error(t('referenceCommentError', { defaultValue: 'Could not update the comment' }));
      throw error;
    }
  };

  const focusThread = (id: string, x: number, y: number) => {
    const el = containerRef.current;
    if (!el) return;
    const scale = viewRef.current.scale;
    setView({ scale, x: el.clientWidth / 2 - x * scale, y: el.clientHeight / 2 - y * scale });
    setActiveCommentId(id);
    setIsCommentListOpen(false);
  };

  const zoomFromCenter = (factor: number) => {
    const el = containerRef.current;
    if (!el) return;
    setView(v => zoomAt(v, factor, el.clientWidth / 2, el.clientHeight / 2));
  };

  const pickTool = (next: Tool) => {
    setTool(next);
    // A drawing or creation tool works on top of items: nothing stays selected to be dragged.
    if (!ITEM_TOOLS.includes(next)) setSelectedIds([]);
    if (next !== 'eraser') setEraserAt(null);
    containerRef.current?.focus({ preventScroll: true });
  };

  // ---- Render --------------------------------------------------------------

  if (board.isLoading && !hasFittedRef.current) {
    return <Skeleton active paragraph={{ rows: 10 }} style={{ marginTop: 16 }} />;
  }

  if (board.hasError) {
    return (
      <Result
        status="error"
        title={t('referenceLoadError', { defaultValue: 'Could not load the reference board' })}
        extra={
          <Button type="primary" onClick={() => void reload()}>
            {t('referenceRetry', { defaultValue: 'Retry' })}
          </Button>
        }
      />
    );
  }

  if (!projectId) return null;

  const px = 1 / view.scale; // one screen pixel in board units
  let grid = 24 * view.scale;
  while (grid < 16) grid *= 2;
  while (grid > 48) grid /= 2;

  const single = selectedItems.length === 1 ? selectedItems[0] : null;
  // Several items selected: one box around those that can be resized, scaled from its corners.
  const groupBox =
    selectedItems.length > 1 && !selectedItems.some(item => item.id === editingId)
      ? groupResizeBox(selectedItems)
      : null;
  const firstSelected = selectedItems[0];
  const palette =
    !firstSelected || firstSelected.type === 'image' || firstSelected.type === 'video'
      ? []
      : firstSelected.type === 'note'
        ? NOTE_COLORS
        : firstSelected.type === 'line' || firstSelected.type === 'draw' || firstSelected.type === 'text'
          ? STROKE_COLORS
          : FILL_COLORS;
  const hasTextSelection = selectedItems.some(item => TEXT_TYPES.includes(item.type));
  // What the selection toolbar offers, and the current value of the first item it applies to.
  const strokeItem = selectedItems.find(item => item.type === 'line' || item.type === 'draw');
  const alignItem = selectedItems.find(item => FITTED_TEXT_TYPES.includes(item.type));
  const fillItem = selectedItems.find(item => FILL_TYPES.includes(item.type));
  const borderItem = selectedItems.find(item => BORDER_TYPES.includes(item.type));
  const borderNow = borderItem ? resolveBorder(borderItem) : null;
  const toScreenPx = (width: number | undefined, fallback: number) => Math.round((width ?? fallback) * view.scale);
  // Only Select shows handles: with any other tool a press draws or creates on top of items.
  const showsHandles = tool === 'select';
  // The colour the active tool will draw or write with, picked before using it.
  const toolColorKey = STROKE_TOOLS.includes(tool) ? 'strokeColor' : tool === 'text' ? 'textColor' : null;

  // What a layout shows for the slot that is picked, being placed, or about to receive a picture.
  const layoutUiCache: Record<string, ILayoutUi> = {};
  const layoutUiFor = (id: string): ILayoutUi | undefined => {
    const isSelected = showsHandles && selectedIds.length === 1 && selectedIds[0] === id;
    const drop = dropSlot?.itemId === id ? dropSlot.index : null;
    if (!isSelected && drop === null) return undefined;
    layoutUiCache[id] ??= {
      activeSlot: isSelected && activeSlotNow?.itemId === id ? activeSlotNow.index : null,
      editSlot: isSelected && slotEdit?.itemId === id ? slotEdit.index : null,
      dropSlot: drop,
      px,
      accent: token.colorPrimary,
    };
    return layoutUiCache[id];
  };

  // The picture of the slot under the pointer (or the picked one) shows who put it there.
  const labelSlot = hoveredSlot && tool === 'select' ? hoveredSlot : activeSlotNow;
  const labelHost = labelSlot ? items.find(item => item.id === labelSlot.itemId && item.type === 'layout') : undefined;
  const labelSlotData = labelHost && labelSlot ? normalizeLayout(labelHost.data.layout).slots[labelSlot.index] : undefined;
  const labelRect = labelHost && labelSlot ? slotPictureRect(labelHost, labelSlot.index) : null;
  const slotLabelItem: IReferenceItem | null =
    labelHost && labelSlot && labelRect && isSlotFilled(labelSlotData) && labelSlotData?.by_name !== undefined && !slotEdit
      ? {
          id: `${labelHost.id}:${labelSlot.index}`,
          type: 'image',
          x: labelHost.x + labelRect.x,
          y: labelHost.y + labelRect.y,
          width: labelRect.width,
          height: labelRect.height,
          z_index: 0,
          data: {},
          created_by: labelSlotData?.by ?? null,
          created_by_name: labelSlotData?.by_name ?? null,
          created_by_avatar: labelSlotData?.by_avatar ?? null,
          created_at: labelSlotData?.at,
        }
      : null;

  // Dividers between the tracks of the one selected layout: dragging one changes the proportions.
  const layoutDividers: { key: string; style: { left: number; top: number; width: number; height: number; cursor: string } }[] = [];
  if (selectedLayout && selectedLayoutData && canEditLayout && showsHandles && !slotEdit) {
    const hit = 8 * px;
    const addDividers = (axis: 'row' | 'col') => {
      const tracks = axis === 'row' ? selectedLayoutData.rows : selectedLayoutData.cols;
      const side = axis === 'row' ? selectedLayout.height : selectedLayout.width;
      const spans = trackSpans(tracks, side, selectedLayoutData.gap, selectedLayoutData.padding);
      spans.slice(0, -1).forEach((span, index) => {
        const middle = span.start + span.size + selectedLayoutData.gap / 2;
        layoutDividers.push({
          key: `${axis}:${index}`,
          style:
            axis === 'col'
              ? { left: selectedLayout.x + middle - hit / 2, top: selectedLayout.y, width: hit, height: selectedLayout.height, cursor: 'col-resize' }
              : { left: selectedLayout.x, top: selectedLayout.y + middle - hit / 2, width: selectedLayout.width, height: hit, cursor: 'row-resize' },
        });
      });
    };
    addDividers('col');
    addDividers('row');
  }

  const layoutToolLabel = t('referenceToolLayout', { defaultValue: 'Image layout (G)' });

  const tools: { key: Tool; icon: ReactNode; label: string }[] = [
    { key: 'select', icon: <SelectOutlined />, label: t('referenceToolSelect', { defaultValue: 'Select' }) },
    { key: 'hand', icon: <DragOutlined />, label: t('referenceToolHand', { defaultValue: 'Move the board' }) },
    { key: 'text', icon: <FontSizeOutlined />, label: t('referenceToolText', { defaultValue: 'Text' }) },
    { key: 'note', icon: <FileTextOutlined />, label: t('referenceToolNote', { defaultValue: 'Sticky note' }) },
    { key: 'shape', icon: <BorderOutlined />, label: t('referenceToolShape', { defaultValue: 'Box' }) },
    { key: 'ellipse', icon: <ShapeIcon kind="ellipse" />, label: t('referenceToolEllipse', { defaultValue: 'Ellipse' }) },
    { key: 'diamond', icon: <ShapeIcon kind="diamond" />, label: t('referenceToolDiamond', { defaultValue: 'Diamond' }) },
    { key: 'frame', icon: <BorderOuterOutlined />, label: t('referenceToolFrame', { defaultValue: 'Frame' }) },
    { key: 'line', icon: <LineOutlined />, label: t('referenceToolLine', { defaultValue: 'Line' }) },
    { key: 'arrow', icon: <ArrowRightOutlined />, label: t('referenceToolArrow', { defaultValue: 'Arrow' }) },
    { key: 'draw', icon: <HighlightOutlined />, label: t('referenceToolDraw', { defaultValue: 'Pen' }) },
    { key: 'eraser', icon: <EraserIcon />, label: t('referenceToolEraser', { defaultValue: 'Eraser' }) },
    { key: 'comment', icon: <CommentOutlined />, label: t('referenceToolComment', { defaultValue: 'Comment' }) },
  ];

  const hasSelection = selectedItems.length > 0;
  const isSelectionLocked = hasSelection && selectedItems.every(isLocked);
  const lockLabel = isSelectionLocked
    ? t('referenceUnlock', { defaultValue: 'Unlock' })
    : t('referenceLock', { defaultValue: 'Lock' });
  const check = (isOn: boolean) => (isOn ? <CheckOutlined /> : <span style={{ width: 14, display: 'inline-block' }} />);

  const menuActions: Record<string, () => void> = {
    'export-png': () => void runExport('png'),
    'export-zip': () => void runExport('zip'),
    import: () => importInputRef.current?.click(),
    template: () => setIsTemplatesOpen(true),
    'save-template': () => setIsSaveTemplateOpen(true),
    undo: () => stepHistory('undo'),
    redo: () => stepHistory('redo'),
    copy: copySelection,
    cut: cutSelection,
    paste: pasteItems,
    duplicate: duplicateSelection,
    'select-all': selectAll,
    lock: toggleLock,
    delete: deleteSelection,
    download: () => void downloadSelection(),
    'zoom-in': () => zoomFromCenter(1.3),
    'zoom-out': () => zoomFromCenter(1 / 1.3),
    'zoom-100': () => zoomFromCenter(1 / viewRef.current.scale),
    fit: fitToContent,
    grid: () => updatePrefs({ showGrid: !prefs.showGrid }),
    snap: () => updatePrefs({ snap: !prefs.snap }),
    resolved: () => setShouldShowResolved(value => !value),
  };

  const menuItems: MenuProps['items'] = [
    {
      key: 'board',
      label: t('referenceMenuBoard', { defaultValue: 'Board' }),
      children: [
        { key: 'export-png', disabled: !items.length, label: t('referenceExportPng', { defaultValue: 'Export as image (PNG)' }) },
        { key: 'export-zip', disabled: !items.length, label: t('referenceExportZip', { defaultValue: 'Export board file (.zip)' }) },
        { type: 'divider' },
        { key: 'import', label: t('referenceImportHint', { defaultValue: 'Import a board export (.zip)' }) },
        { key: 'template', label: t('referenceTemplate', { defaultValue: 'Add template' }) },
        {
          key: 'save-template',
          disabled: !items.length,
          label: t('referenceTemplateSaveTitle', { defaultValue: 'Save as template' }),
        },
      ],
    },
    {
      key: 'edit',
      label: t('referenceMenuEdit', { defaultValue: 'Edit' }),
      children: [
        { key: 'undo', disabled: !history.canUndo(), label: t('referenceUndo', { defaultValue: 'Undo (Ctrl+Z)' }) },
        { key: 'redo', disabled: !history.canRedo(), label: t('referenceRedo', { defaultValue: 'Redo (Ctrl+Shift+Z)' }) },
        { type: 'divider' },
        { key: 'copy', disabled: !hasSelection, label: t('referenceCopy', { defaultValue: 'Copy (Ctrl+C)' }) },
        { key: 'cut', disabled: !hasSelection, label: t('referenceCut', { defaultValue: 'Cut (Ctrl+X)' }) },
        { key: 'paste', disabled: !clipboardRef.current.length, label: t('referencePaste', { defaultValue: 'Paste (Ctrl+V)' }) },
        { key: 'duplicate', disabled: !hasSelection, label: t('referenceDuplicate', { defaultValue: 'Duplicate (Ctrl+D)' }) },
        { key: 'select-all', disabled: !items.length, label: t('referenceSelectAll', { defaultValue: 'Select all (Ctrl+A)' }) },
        { type: 'divider' },
        {
          key: 'download',
          disabled: !hasDownloadable,
          label: t('referenceDownloadSelected', { defaultValue: 'Download selected images' }),
        },
        { key: 'lock', disabled: !hasSelection, label: lockLabel },
        { key: 'delete', disabled: !hasSelection, danger: true, label: t('referenceDeleteKey', { defaultValue: 'Delete (Del)' }) },
      ],
    },
    {
      key: 'view',
      label: t('referenceMenuView', { defaultValue: 'View' }),
      children: [
        { key: 'zoom-in', label: t('referenceZoomIn', { defaultValue: 'Zoom in' }) },
        { key: 'zoom-out', label: t('referenceZoomOut', { defaultValue: 'Zoom out' }) },
        { key: 'zoom-100', label: t('referenceZoomActual', { defaultValue: 'Zoom to 100%' }) },
        { key: 'fit', label: t('referenceFit', { defaultValue: 'Fit to screen' }) },
        { type: 'divider' },
        { key: 'grid', icon: check(prefs.showGrid), label: t('referenceShowGrid', { defaultValue: 'Show grid' }) },
        { key: 'snap', icon: check(prefs.snap), label: t('referenceSnap', { defaultValue: 'Snap to items' }) },
        { key: 'resolved', icon: check(shouldShowResolved), label: t('referenceShowResolved', { defaultValue: 'Show resolved' }) },
      ],
    },
  ];

  const panelStyle = {
    position: 'absolute',
    zIndex: 4,
    padding: 4,
    borderRadius: 8,
    background: token.colorBgElevated,
    border: `1px solid ${token.colorBorderSecondary}`,
    boxShadow: token.boxShadowSecondary,
  } as const;

  const alignLabels = {
    left: t('referenceAlignLeft', { defaultValue: 'Align left' }),
    center: t('referenceAlignCenter', { defaultValue: 'Align center' }),
    right: t('referenceAlignRight', { defaultValue: 'Align right' }),
  };

  // The tool options and selection toolbar sit centred below the board header, so a long one
  // (many controls) never covers the board menu.
  const contextBarStyle = {
    ...panelStyle,
    left: '50%',
    top: 60,
    transform: 'translateX(-50%)',
    maxWidth: 'calc(100% - 140px)',
  } as const;

  const dividerStyle = { width: 1, alignSelf: 'stretch', margin: '2px 4px', background: token.colorBorderSecondary } as const;

  /** Buttons that each show a line of one width (screen px); `active` is the current one. */
  const strokeWidthButtons = (active: number, onPick: (width: number) => void) =>
    STROKE_WIDTHS.map(width => {
      const label = t('referenceStrokeWidthValue', { defaultValue: '{{width}} px', width });
      return (
        <Tooltip key={width} title={label}>
          <Button
            type={active === width ? 'primary' : 'text'}
            ghost={active === width}
            size="small"
            aria-label={label}
            aria-pressed={active === width}
            onClick={() => onPick(width)}
            style={{ width: 28, padding: 0 }}
          >
            <span
              aria-hidden
              style={{ display: 'block', width: 16, height: Math.min(width, 10), borderRadius: 5, background: 'currentColor', margin: '0 auto' }}
            />
          </Button>
        </Tooltip>
      );
    });

  const swatchStyle = (color: string, isActive = false) =>
    ({
      width: 20,
      height: 20,
      borderRadius: '50%',
      border: `1px solid ${token.colorBorder}`,
      background: color,
      cursor: 'pointer',
      padding: 0,
      // A ring in the page colour then one in the accent colour, so it shows on any swatch.
      boxShadow: isActive ? `0 0 0 2px ${token.colorBgElevated}, 0 0 0 4px ${token.colorPrimary}` : undefined,
    }) as const;

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      role="application"
      aria-label={t('referenceBoardLabel', { defaultValue: 'Project reference board' })}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      // Nothing on the board is dragged natively (pictures, selected text): see handlePointerCancel.
      onDragStart={e => e.preventDefault()}
      onPointerOver={e => {
        const itemElement = (e.target as HTMLElement).closest('[data-item-id]');
        setHoveredId(itemElement ? itemElement.getAttribute('data-item-id') : null);
        const slot = slotOfTarget(e.target as HTMLElement);
        setHoveredSlot(prev => (prev?.itemId === slot?.itemId && prev?.index === slot?.index ? prev : slot));
      }}
      onPointerLeave={() => {
        setHoveredId(null);
        setHoveredSlot(null);
        setEraserAt(null);
        presence.hideCursor();
      }}
      onKeyDown={handleKeyDown}
      onKeyUp={e => {
        if (e.key === ' ') isSpaceDownRef.current = false;
      }}
      onDrop={handleDrop}
      onDragOver={e => e.preventDefault()}
      onContextMenu={e => e.preventDefault()}
      onClick={e => {
        // After a toolbar button, give the keyboard back to the board (Delete, Ctrl+Z…).
        const target = e.target as HTMLElement;
        if (e.currentTarget.contains(target) && target.closest('[data-board-ui]')) {
          containerRef.current?.focus({ preventScroll: true });
        }
      }}
      style={{
        position: 'relative',
        marginTop: 12,
        height: 'calc(100vh - 230px)',
        minHeight: 420,
        overflow: 'hidden',
        borderRadius: 8,
        border: `1px solid ${token.colorBorderSecondary}`,
        background: token.colorBgLayout,
        backgroundImage: prefs.showGrid
          ? `radial-gradient(${token.colorBorder} 1px, transparent 1px)`
          : undefined,
        backgroundSize: `${grid}px ${grid}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
        outline: 'none',
        touchAction: 'none',
        cursor: tool === 'hand' ? 'grab' : tool === 'select' ? 'default' : tool === 'eraser' ? 'none' : 'crosshair',
      }}
    >
      {messageContext}

      {/* Board content, in board coordinates */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          transformOrigin: '0 0',
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
          // No text selection on the board: a press inside one would start a native drag.
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
      >
        {sortedItems.map(item => (
          <BoardItemView
            key={item.id}
            item={item}
            projectId={projectId}
            isEditing={editingId === item.id}
            imageAlt={t('referenceImageAlt', { defaultValue: 'Reference image' })}
            defaultColor={token.colorText}
            onCommitText={commitText}
            isInteractive={tool === 'select'}
            layoutUi={item.type === 'layout' ? layoutUiFor(item.id) : undefined}
            onAddToSlot={item.type === 'layout' ? openSlotPicker : undefined}
          />
        ))}

        {slotLabelItem && (
          <BoardUploaderLabel key={`slot-uploader-${slotLabelItem.id}`} item={slotLabelItem} scale={view.scale} currentUser={currentUser} />
        )}

        {uploaderLabelItems.map(item => (
          <BoardUploaderLabel key={`uploader-${item.id}`} item={item} scale={view.scale} currentUser={currentUser} />
        ))}

        {selectedItems.map(item => (
          <div
            key={`sel-${item.id}`}
            style={{
              position: 'absolute',
              left: item.x - px,
              top: item.y - px,
              width: Math.max(item.width, px) + 2 * px,
              height: Math.max(item.height, px) + 2 * px,
              border: `${1.5 * px}px ${isLocked(item) ? 'dashed' : 'solid'} ${
                isLocked(item) ? token.colorTextTertiary : token.colorPrimary
              }`,
              boxSizing: 'border-box',
              pointerEvents: 'none',
            }}
          />
        ))}

        {layoutDividers.map(divider => (
          <div
            key={`divider-${divider.key}`}
            data-layout-divider={divider.key}
            style={{ position: 'absolute', ...divider.style, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <span
              style={{
                width: divider.style.cursor === 'col-resize' ? 3 * px : 22 * px,
                height: divider.style.cursor === 'col-resize' ? 22 * px : 3 * px,
                borderRadius: 2 * px,
                background: token.colorPrimary,
                opacity: 0.85,
              }}
            />
          </div>
        ))}

        {/* Side handles first, so the corners lie on top where they meet on a small item. */}
        {single &&
          showsHandles &&
          !isLocked(single) &&
          editingId !== single.id &&
          hasSideHandles(single) &&
          SIDE_HANDLES.filter(handle =>
            handle === 'e' || handle === 'w'
              ? single.height * view.scale >= MIN_SIDE_HANDLE_PX
              : single.width * view.scale >= MIN_SIDE_HANDLE_PX
          ).map(handle => {
            const isHorizontal = handle === 'e' || handle === 'w';
            return (
              <div
                key={handle}
                data-handle={handle}
                style={{
                  position: 'absolute',
                  left:
                    (isHorizontal ? (handle === 'w' ? single.x : single.x + single.width) : single.x + single.width / 2) -
                    (isHorizontal ? 3 : 8) * px,
                  top:
                    (isHorizontal ? single.y + single.height / 2 : handle === 'n' ? single.y : single.y + single.height) -
                    (isHorizontal ? 8 : 3) * px,
                  width: (isHorizontal ? 6 : 16) * px,
                  height: (isHorizontal ? 16 : 6) * px,
                  borderRadius: 3 * px,
                  background: token.colorBgContainer,
                  border: `${1.5 * px}px solid ${token.colorPrimary}`,
                  boxSizing: 'border-box',
                  cursor: isHorizontal ? 'ew-resize' : 'ns-resize',
                }}
              />
            );
          })}

        {single &&
          showsHandles &&
          !isLocked(single) &&
          editingId !== single.id &&
          !isStraightLine(single) &&
          HANDLES.map(handle => (
            <div
              key={handle}
              data-handle={handle}
              style={{
                position: 'absolute',
                left: (handle.includes('w') ? single.x : single.x + single.width) - 5 * px,
                top: (handle.includes('n') ? single.y : single.y + single.height) - 5 * px,
                width: 10 * px,
                height: 10 * px,
                background: token.colorBgContainer,
                border: `${1.5 * px}px solid ${token.colorPrimary}`,
                boxSizing: 'border-box',
                cursor: handle === 'nw' || handle === 'se' ? 'nwse-resize' : 'nesw-resize',
              }}
            />
          ))}

        {/* A straight line or arrow is changed from its two ends (Shift keeps it at 45° steps). */}
        {single &&
          showsHandles &&
          !isLocked(single) &&
          isStraightLine(single) &&
          worldPoints(single).map((point, index) => (
            <div
              key={`end-${index}`}
              data-endpoint={index}
              style={{
                position: 'absolute',
                left: point.x - 6 * px,
                top: point.y - 6 * px,
                width: 12 * px,
                height: 12 * px,
                borderRadius: '50%',
                background: token.colorBgContainer,
                border: `${1.5 * px}px solid ${token.colorPrimary}`,
                boxSizing: 'border-box',
                cursor: 'move',
              }}
            />
          ))}

        {groupBox && (
          <div
            data-group-box
            style={{
              position: 'absolute',
              left: groupBox.x - 4 * px,
              top: groupBox.y - 4 * px,
              width: groupBox.width + 8 * px,
              height: groupBox.height + 8 * px,
              border: `${px}px solid ${token.colorPrimary}`,
              boxSizing: 'border-box',
              pointerEvents: 'none',
            }}
          />
        )}

        {groupBox &&
          showsHandles &&
          HANDLES.map(handle => (
            <div
              key={`group-${handle}`}
              data-handle={handle}
              style={{
                position: 'absolute',
                left: (handle.includes('w') ? groupBox.x - 4 * px : groupBox.x + groupBox.width + 4 * px) - 5 * px,
                top: (handle.includes('n') ? groupBox.y - 4 * px : groupBox.y + groupBox.height + 4 * px) - 5 * px,
                width: 10 * px,
                height: 10 * px,
                background: token.colorBgContainer,
                border: `${1.5 * px}px solid ${token.colorPrimary}`,
                boxSizing: 'border-box',
                cursor: handle === 'nw' || handle === 'se' ? 'nwse-resize' : 'nesw-resize',
              }}
            />
          ))}

        {guides.map((guide, index) => (
          <div
            key={`guide-${index}`}
            style={{
              position: 'absolute',
              left: guide.axis === 'x' ? guide.pos : guide.from,
              top: guide.axis === 'x' ? guide.from : guide.pos,
              width: guide.axis === 'x' ? px : guide.to - guide.from,
              height: guide.axis === 'x' ? guide.to - guide.from : px,
              background: token.colorError,
              pointerEvents: 'none',
            }}
          />
        ))}

        {draftRect && (
          <div
            style={{
              position: 'absolute',
              left: draftRect.x,
              top: draftRect.y,
              width: draftRect.width,
              height: draftRect.height,
              border: `${px}px dashed ${token.colorPrimary}`,
              background: token.colorPrimaryBg,
              opacity: 0.6,
              boxSizing: 'border-box',
              pointerEvents: 'none',
            }}
          />
        )}

        {draftPoints && (
          <svg width={1} height={1} style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }}>
            <path
              d={smoothPathFromPoints(draftPoints, 1, 1)}
              fill="none"
              stroke={prefs.strokeColor ?? token.colorText}
              strokeWidth={(tool === 'draw' ? prefs.penWidth : prefs.lineWidth) * px}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </div>

      {!items.length && (
        <Flex
          vertical
          align="center"
          justify="center"
          gap={4}
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none', textAlign: 'center', padding: 24 }}
        >
          <Typography.Title level={5} style={{ margin: 0 }}>
            {t('referenceEmptyTitle', { defaultValue: 'This project’s reference board is empty' })}
          </Typography.Title>
          <Typography.Text type="secondary">
            {t('referenceEmptyHint', {
              defaultValue: 'Drop or paste images here, or use the tools on the left to add notes, text and comments.',
            })}
          </Typography.Text>
        </Flex>
      )}

      <BoardCommentsLayer
        threads={visibleThreads}
        view={view}
        activeId={activeCommentId}
        draft={commentDraft}
        currentUserId={currentUserId}
        canModerate={canModerate}
        onOpen={setActiveCommentId}
        onCancelDraft={() => setCommentDraft(null)}
        onCreate={(body, position, parentId) =>
          commentAction(async () => {
            const created = await board.addComment(body, position, parentId);
            if (created && !parentId) {
              setCommentDraft(null);
              setActiveCommentId(created.id);
            }
          })
        }
        onResolve={(id, isResolved) =>
          commentAction(async () => {
            await board.setCommentResolved(id, isResolved);
            if (isResolved && !shouldShowResolved) setActiveCommentId(null);
          })
        }
        onDelete={id => commentAction(() => board.removeComment(id))}
      />

      <BoardCursorsLayer cursors={presence.cursors} view={view} />

      {tool === 'eraser' && eraserAt && (
        <div
          aria-hidden
          data-eraser-cursor
          style={{
            position: 'absolute',
            left: eraserAt.x - ERASER_RADIUS,
            top: eraserAt.y - ERASER_RADIUS,
            width: ERASER_RADIUS * 2,
            height: ERASER_RADIUS * 2,
            borderRadius: '50%',
            border: `1.5px solid ${token.colorText}`,
            background: token.colorFillTertiary,
            boxSizing: 'border-box',
            pointerEvents: 'none',
            zIndex: 5,
          }}
        />
      )}

      {/* Tools */}
      <Flex
        vertical
        wrap="wrap"
        gap={2}
        data-board-ui
        style={{ ...panelStyle, left: 12, top: 12, maxHeight: 'calc(100% - 24px)' }}
      >
        {tools.map(entry => (
          <Tooltip key={entry.key} title={entry.label} placement="right">
            <Button
              type={tool === entry.key ? 'primary' : 'text'}
              icon={entry.icon}
              aria-label={entry.label}
              aria-pressed={tool === entry.key}
              onClick={() => pickTool(entry.key)}
            />
          </Tooltip>
        ))}
        <Popover
          trigger="click"
          placement="rightTop"
          open={isLayoutPickerOpen}
          onOpenChange={setIsLayoutPickerOpen}
          content={<BoardLayoutPicker onPick={addLayout} />}
        >
          <Tooltip title={layoutToolLabel} placement="right">
            <Button
              type={isLayoutPickerOpen ? 'primary' : 'text'}
              icon={<AppstoreOutlined />}
              aria-label={layoutToolLabel}
              aria-expanded={isLayoutPickerOpen}
            />
          </Tooltip>
        </Popover>
        <Tooltip title={t('referenceToolImage', { defaultValue: 'Add images' })} placement="right">
          <Button
            type="text"
            icon={<PictureOutlined />}
            aria-label={t('referenceToolImage', { defaultValue: 'Add images' })}
            onClick={() => imageInputRef.current?.click()}
          />
        </Tooltip>
        <Tooltip
          title={t('referenceToolVideo', { defaultValue: 'Add videos (MP4, WEBM or MOV)' })}
          placement="right"
        >
          <Button
            type="text"
            icon={<VideoCameraOutlined />}
            aria-label={t('referenceToolVideo', { defaultValue: 'Add videos (MP4, WEBM or MOV)' })}
            onClick={() => videoInputRef.current?.click()}
          />
        </Tooltip>
      </Flex>

      {/* Board actions */}
      <Flex gap={4} align="center" data-board-ui style={{ ...panelStyle, right: 12, top: 12 }}>
        <BoardPresenceAvatars peers={presence.peers} currentUserId={currentUserId} />
        <Dropdown
          trigger={['click']}
          menu={{
            items: menuItems,
            onClick: ({ key }) => {
              menuActions[key]?.();
              containerRef.current?.focus({ preventScroll: true });
            },
          }}
        >
          <Button
            type="text"
            icon={<MoreOutlined />}
            aria-label={t('referenceMenu', { defaultValue: 'Board menu' })}
          >
            {t('referenceMenuShort', { defaultValue: 'Menu' })}
          </Button>
        </Dropdown>
        <Badge count={openThreadCount} size="small" offset={[-4, 4]}>
          <Button type="text" icon={<CommentOutlined />} onClick={() => setIsCommentListOpen(true)}>
            {t('referenceComments', { defaultValue: 'Comments' })}
          </Button>
        </Badge>
        <Tooltip
          title={t('referenceTemplatePickHint', {
            defaultValue: 'Add the standard sections or one of your team’s saved templates',
          })}
        >
          <Button type="text" icon={<AppstoreAddOutlined />} onClick={() => setIsTemplatesOpen(true)}>
            {t('referenceTemplate', { defaultValue: 'Add template' })}
          </Button>
        </Tooltip>
        <Tooltip title={t('referenceImportHint', { defaultValue: 'Import a board export (.zip)' })}>
          <Button type="text" icon={<ImportOutlined />} onClick={() => importInputRef.current?.click()}>
            {t('referenceImport', { defaultValue: 'Import' })}
          </Button>
        </Tooltip>
      </Flex>

      {/* Colour of the active tool: picked before drawing or writing */}
      {toolColorKey && !editingId && (
        <Flex
          gap={4}
          align="center"
          data-board-ui
          role="group"
          aria-label={tools.find(entry => entry.key === tool)?.label}
          style={contextBarStyle}
          wrap="wrap"
        >
          {STROKE_COLORS.map(color => {
            const isActive = prefs[toolColorKey] === color;
            return (
              <button
                key={color}
                type="button"
                aria-label={t('referenceColor', { defaultValue: 'Color {{color}}', color })}
                aria-pressed={isActive}
                // Picking the active colour again goes back to the default one.
                onClick={() => updatePrefs({ [toolColorKey]: isActive ? null : color })}
                style={swatchStyle(color, isActive)}
              />
            );
          })}
          {STROKE_TOOLS.includes(tool) && (
            <>
              <span style={dividerStyle} />
              {strokeWidthButtons(tool === 'draw' ? prefs.penWidth : prefs.lineWidth, width =>
                updatePrefs(tool === 'draw' ? { penWidth: width } : { lineWidth: width })
              )}
            </>
          )}
        </Flex>
      )}

      {/* Selection actions */}
      {selectedItems.length > 0 && !editingId && !toolColorKey && (
        <Flex
          gap={4}
          align="center"
          data-board-ui
          style={contextBarStyle}
          wrap="wrap"
        >
          {palette.map(color => (
            <button
              key={color}
              type="button"
              aria-label={t('referenceColor', { defaultValue: 'Color {{color}}', color })}
              onClick={() => applyColor(color)}
              style={swatchStyle(color)}
            />
          ))}
          {selectedItems.some(item => item.type === 'layout') && (
            <Tooltip title={t('referenceLayoutNoBackground', { defaultValue: 'No background' })}>
              <button
                type="button"
                aria-label={t('referenceLayoutNoBackground', { defaultValue: 'No background' })}
                onClick={() => applyColor('transparent')}
                style={{
                  ...swatchStyle('transparent'),
                  // A red stroke across an empty swatch: "none".
                  backgroundImage: `linear-gradient(to top right, transparent calc(50% - 1px), ${token.colorError} calc(50% - 1px), ${token.colorError} calc(50% + 1px), transparent calc(50% + 1px))`,
                }}
              />
            </Tooltip>
          )}
          {selectedLayout && selectedLayoutData && canEditLayout && (
            <BoardLayoutToolbar
              layout={selectedLayoutData}
              scale={view.scale}
              activeSlot={activeSlotNow?.index ?? null}
              isEditingSlot={Boolean(slotEdit && activeSlotNow && slotEdit.itemId === activeSlotNow.itemId && slotEdit.index === activeSlotNow.index)}
              onChangeLayout={changeSelectedLayout}
              onSpacing={setLayoutSpacing}
              onAddTrack={addLayoutTrack}
              onRemoveTrack={removeLayoutTrack}
              onToggleCaptions={toggleLayoutCaptions}
              onSlotAdd={() => activeSlotNow && openSlotPicker(activeSlotNow.itemId, activeSlotNow.index)}
              onSlotFit={toggleSlotFit}
              onSlotEdit={isOn => setSlotEdit(isOn ? activeSlotNow : null)}
              onSlotZoom={zoomSlot}
              onSlotCaption={setSlotCaption}
              onSlotClear={clearActiveSlot}
              onSlotPopOut={popOutActiveSlot}
            />
          )}
          {hasTextSelection && (
            <>
              <Tooltip title={t('referenceFontSmaller', { defaultValue: 'Smaller text' })}>
                <Button type="text" size="small" onClick={() => scaleFont(1 / 1.25)}>
                  A−
                </Button>
              </Tooltip>
              <Tooltip title={t('referenceFontLarger', { defaultValue: 'Larger text' })}>
                <Button type="text" size="small" onClick={() => scaleFont(1.25)}>
                  A+
                </Button>
              </Tooltip>
            </>
          )}
          {alignItem && (
            <>
              {(['left', 'center', 'right'] as const).map(align => {
                const label = alignLabels[align];
                return (
                  <Tooltip key={align} title={label}>
                    <Button
                      type={resolveAlign(alignItem) === align ? 'primary' : 'text'}
                      ghost={resolveAlign(alignItem) === align}
                      size="small"
                      icon={align === 'left' ? <AlignLeftOutlined /> : align === 'center' ? <AlignCenterOutlined /> : <AlignRightOutlined />}
                      aria-label={label}
                      aria-pressed={resolveAlign(alignItem) === align}
                      onClick={() => applyAlign(align)}
                    />
                  </Tooltip>
                );
              })}
            </>
          )}
          {strokeItem && (
            <Popover
              trigger="click"
              placement="bottom"
              content={
                <Flex gap={4} align="center" data-board-ui>
                  {strokeWidthButtons(toScreenPx(strokeItem.data.stroke_width, 2), applyStrokeWidth)}
                </Flex>
              }
            >
              <Tooltip title={t('referenceStrokeWidth', { defaultValue: 'Line width' })}>
                <Button
                  type="text"
                  size="small"
                  icon={<StrokeWidthIcon />}
                  aria-label={t('referenceStrokeWidth', { defaultValue: 'Line width' })}
                />
              </Tooltip>
            </Popover>
          )}
          {fillItem && (
            <Popover
              trigger="click"
              placement="bottom"
              content={
                <Flex gap={4} align="center" wrap="wrap" data-board-ui style={{ maxWidth: 260 }}>
                  {FILL_OPACITIES.map(opacity => {
                    const isActive = (fillItem.data.fill_opacity ?? 1) === opacity;
                    return (
                      <Button
                        key={opacity}
                        size="small"
                        type={isActive ? 'primary' : 'default'}
                        aria-pressed={isActive}
                        onClick={() => applyFillOpacity(opacity)}
                      >
                        {t('referenceOpacityValue', { defaultValue: '{{value}}%', value: Math.round(opacity * 100) })}
                      </Button>
                    );
                  })}
                </Flex>
              }
            >
              <Tooltip title={t('referenceFillOpacity', { defaultValue: 'Fill opacity' })}>
                <Button
                  type="text"
                  size="small"
                  icon={<BgColorsOutlined />}
                  aria-label={t('referenceFillOpacity', { defaultValue: 'Fill opacity' })}
                />
              </Tooltip>
            </Popover>
          )}
          {borderItem && borderNow && (
            <Popover
              trigger="click"
              placement="bottom"
              content={
                <Flex vertical gap={8} data-board-ui style={{ minWidth: 220 }}>
                  <Segmented
                    size="small"
                    block
                    value={borderNow.style}
                    onChange={value => applyBorder({ style: value as ReferenceBorderStyle })}
                    options={[
                      { value: 'none', label: t('referenceBorderNone', { defaultValue: 'None' }) },
                      { value: 'solid', label: t('referenceBorderSolid', { defaultValue: 'Solid' }) },
                      { value: 'dashed', label: t('referenceBorderDashed', { defaultValue: 'Dashed' }) },
                    ]}
                  />
                  <Flex gap={4} wrap="wrap">
                    {STROKE_COLORS.map(color => {
                      const isActive = borderNow.style !== 'none' && borderNow.color === color;
                      return (
                        <button
                          key={color}
                          type="button"
                          aria-label={t('referenceBorderColor', { defaultValue: 'Border color {{color}}', color })}
                          aria-pressed={isActive}
                          onClick={() => applyBorder({ color })}
                          style={swatchStyle(color, isActive)}
                        />
                      );
                    })}
                  </Flex>
                  <Flex gap={4} wrap="wrap" role="group" aria-label={t('referenceBorderWidth', { defaultValue: 'Border width' })}>
                    {BORDER_WIDTHS.map(width => {
                      const isActive = borderNow.style !== 'none' && Math.round(borderNow.width * view.scale) === width;
                      return (
                        <Button
                          key={width}
                          size="small"
                          type={isActive ? 'primary' : 'default'}
                          aria-pressed={isActive}
                          onClick={() => applyBorder({ width })}
                        >
                          {t('referenceStrokeWidthValue', { defaultValue: '{{width}} px', width })}
                        </Button>
                      );
                    })}
                  </Flex>
                </Flex>
              }
            >
              <Tooltip title={t('referenceBorder', { defaultValue: 'Border' })}>
                <Button
                  type="text"
                  size="small"
                  icon={<BorderOutlined />}
                  aria-label={t('referenceBorder', { defaultValue: 'Border' })}
                />
              </Tooltip>
            </Popover>
          )}
          {selectedItems.filter(item => item.type === 'image').length > 1 && (
            <Tooltip title={t('referenceArrange', { defaultValue: 'Arrange images in a grid' })}>
              <Button
                type="text"
                size="small"
                icon={<TableOutlined />}
                aria-label={t('referenceArrange', { defaultValue: 'Arrange images in a grid' })}
                onClick={arrangeSelection}
              />
            </Tooltip>
          )}
          <Tooltip title={lockLabel}>
            <Button
              type="text"
              size="small"
              icon={isSelectionLocked ? <UnlockOutlined /> : <LockOutlined />}
              aria-label={lockLabel}
              onClick={toggleLock}
            />
          </Tooltip>
          <Tooltip title={t('referenceBringFront', { defaultValue: 'Bring to front' })}>
            <Button
              type="text"
              size="small"
              icon={<VerticalAlignTopOutlined />}
              aria-label={t('referenceBringFront', { defaultValue: 'Bring to front' })}
              onClick={() => reorderSelection(true)}
            />
          </Tooltip>
          <Tooltip title={t('referenceSendBack', { defaultValue: 'Send to back' })}>
            <Button
              type="text"
              size="small"
              icon={<VerticalAlignBottomOutlined />}
              aria-label={t('referenceSendBack', { defaultValue: 'Send to back' })}
              onClick={() => reorderSelection(false)}
            />
          </Tooltip>
          {hasDownloadable && (
            <Tooltip title={t('referenceDownload', { defaultValue: 'Download' })}>
              <Button
                type="text"
                size="small"
                icon={<DownloadOutlined />}
                aria-label={t('referenceDownload', { defaultValue: 'Download' })}
                onClick={() => void downloadSelection()}
              />
            </Tooltip>
          )}
          <Tooltip title={t('referenceDelete', { defaultValue: 'Delete' })}>
            <Button
              type="text"
              size="small"
              danger
              icon={<DeleteOutlined />}
              aria-label={t('referenceDelete', { defaultValue: 'Delete' })}
              onClick={deleteSelection}
            />
          </Tooltip>
        </Flex>
      )}

      {/* Zoom */}
      <Flex gap={2} align="center" data-board-ui style={{ ...panelStyle, right: 12, bottom: 12 }}>
        <Tooltip title={t('referenceUndo', { defaultValue: 'Undo (Ctrl+Z)' })}>
          <Button
            type="text"
            icon={<UndoOutlined />}
            disabled={!history.canUndo()}
            aria-label={t('referenceUndo', { defaultValue: 'Undo (Ctrl+Z)' })}
            onClick={() => stepHistory('undo')}
          />
        </Tooltip>
        <Tooltip title={t('referenceRedo', { defaultValue: 'Redo (Ctrl+Shift+Z)' })}>
          <Button
            type="text"
            icon={<RedoOutlined />}
            disabled={!history.canRedo()}
            aria-label={t('referenceRedo', { defaultValue: 'Redo (Ctrl+Shift+Z)' })}
            onClick={() => stepHistory('redo')}
          />
        </Tooltip>
        <Button
          type="text"
          icon={<ZoomOutOutlined />}
          aria-label={t('referenceZoomOut', { defaultValue: 'Zoom out' })}
          onClick={() => zoomFromCenter(1 / 1.3)}
        />
        <Typography.Text style={{ minWidth: 48, textAlign: 'center', fontSize: 12 }}>
          {view.scale < 0.1 ? (view.scale * 100).toFixed(1) : Math.round(view.scale * 100)}%
        </Typography.Text>
        <Button
          type="text"
          icon={<ZoomInOutlined />}
          aria-label={t('referenceZoomIn', { defaultValue: 'Zoom in' })}
          onClick={() => zoomFromCenter(1.3)}
        />
        <Tooltip title={t('referenceFit', { defaultValue: 'Fit to screen' })}>
          <Button
            type="text"
            icon={<ExpandOutlined />}
            aria-label={t('referenceFit', { defaultValue: 'Fit to screen' })}
            onClick={fitToContent}
          />
        </Tooltip>
      </Flex>

      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        hidden
        onChange={e => {
          void addImages(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept={VIDEO_ACCEPT}
        multiple
        hidden
        onChange={e => {
          void addImages(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      <input
        ref={slotInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        multiple
        hidden
        data-slot-input
        onChange={e => {
          const target = slotTargetRef.current;
          slotTargetRef.current = null;
          void addImages(Array.from(e.target.files ?? []), undefined, target ?? undefined);
          e.target.value = '';
        }}
      />
      <input
        ref={importInputRef}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={e => {
          const file = e.target.files?.[0];
          if (file) void importArchive(file);
          e.target.value = '';
        }}
      />

      <BoardTemplatesDialog
        open={isTemplatesOpen}
        projectId={projectId}
        reloadKey={templatesReloadKey}
        insertingId={insertingTemplateId}
        onClose={() => setIsTemplatesOpen(false)}
        onInsertBuiltIn={addTemplate}
        onInsert={template => void insertTeamTemplate(template)}
      />
      <BoardSaveTemplateDialog
        open={isSaveTemplateOpen}
        selectedCount={selectedItems.length}
        isSaving={isSavingTemplate}
        onCancel={() => setIsSaveTemplateOpen(false)}
        onSave={choice => void saveAsTemplate(choice)}
      />

      <Modal
        open={Boolean(importProgress)}
        title={t('referenceImporting', { defaultValue: 'Importing board…' })}
        footer={null}
        closable={false}
        maskClosable={false}
      >
        <Progress
          percent={
            importProgress?.total
              ? Math.round((importProgress.done / importProgress.total) * 100)
              : 100
          }
          status="active"
        />
        <Typography.Text type="secondary">
          {t('referenceImportProgress', {
            defaultValue: '{{done}} of {{total}} images uploaded',
            done: importProgress?.done ?? 0,
            total: importProgress?.total ?? 0,
          })}
        </Typography.Text>
      </Modal>

      <Modal
        open={Boolean(exportPreview)}
        title={t('referenceExportTitle', { defaultValue: 'Board image' })}
        width={760}
        onCancel={closeExportPreview}
        footer={
          <Flex justify="flex-end" gap={8}>
            <Button onClick={closeExportPreview}>{t('referenceClose', { defaultValue: 'Close' })}</Button>
            <Button
              type="primary"
              onClick={() => exportPreview && downloadBlob(exportPreview.blob, `${exportName()}.png`)}
            >
              {t('referenceDownload', { defaultValue: 'Download PNG' })}
            </Button>
          </Flex>
        }
      >
        {exportPreview && (
          <img
            src={exportPreview.url}
            alt={t('referenceExportTitle', { defaultValue: 'Board image' })}
            style={{
              display: 'block',
              maxWidth: '100%',
              maxHeight: '60vh',
              margin: '0 auto',
              border: `1px solid ${token.colorBorderSecondary}`,
            }}
          />
        )}
      </Modal>

      <Drawer
        open={isCommentListOpen}
        onClose={() => setIsCommentListOpen(false)}
        title={t('referenceComments', { defaultValue: 'Comments' })}
        width={360}
        extra={
          <Flex align="center" gap={8}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('referenceShowResolved', { defaultValue: 'Show resolved' })}
            </Typography.Text>
            <Switch size="small" checked={shouldShowResolved} onChange={setShouldShowResolved} />
          </Flex>
        }
      >
        {!visibleThreads.length ? (
          <Typography.Text type="secondary">
            {t('referenceNoComments', {
              defaultValue: 'No comments yet. Pick the comment tool and click anywhere on the board.',
            })}
          </Typography.Text>
        ) : (
          <Flex vertical gap={8}>
            {visibleThreads.map(({ root, replies }) => (
              <button
                key={root.id}
                type="button"
                onClick={() => focusThread(root.id, root.x, root.y)}
                style={{
                  textAlign: 'start',
                  padding: 10,
                  borderRadius: 8,
                  border: `1px solid ${token.colorBorderSecondary}`,
                  background: token.colorBgContainer,
                  color: token.colorText,
                  cursor: 'pointer',
                  opacity: root.is_resolved ? 0.6 : 1,
                }}
              >
                <Typography.Text strong>{root.author_name}</Typography.Text>
                <Typography.Paragraph ellipsis={{ rows: 2 }} style={{ margin: 0 }}>
                  {root.body}
                </Typography.Paragraph>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {t('referenceReplyCount', { defaultValue: '{{count}} replies', count: replies.length })}
                  {root.is_resolved && ` · ${t('referenceResolved', { defaultValue: 'Resolved' })}`}
                </Typography.Text>
              </button>
            ))}
          </Flex>
        )}
      </Drawer>
    </div>
  );

};

/**
 * A text item grows downwards when its new text no longer fits at the size it is shown at, so
 * typing more lines does not make the text shrink. Other items keep their box (their text is fitted).
 */
const grownTextBox = (item: IReferenceItem, text: string): Pick<IReferenceItemPatch, 'height'> => {
  if (item.type !== 'text' || !text) return {};
  const measure = getTextMeasurer(Boolean(item.data.bold));
  if (!measure) return {};
  const area = textArea(item);
  const shownSize = displayFontSize(item, measure);
  const needed = textHeight(text, shownSize, area.width, measure) + (item.height - area.height);
  return needed > item.height ? { height: needed } : {};
};

const createBoxItem = (
  type: BoxTool,
  rect: IRect,
  scale: number,
  z: { min: number; max: number },
  frameLabel: string
): IReferenceItem => {
  const fontSize = Math.max(1, Math.round((16 / scale) * 100) / 100);
  const outline: IReferenceItemData = {
    text: '',
    fill: '#ffffff',
    stroke: '#595959',
    stroke_width: 2 / scale,
    font_size: fontSize,
  };
  const data: Record<BoxTool, IReferenceItemData> = {
    text: { text: '', font_size: fontSize },
    note: { text: '', fill: NOTE_COLORS[0], font_size: fontSize },
    shape: outline,
    ellipse: { ...outline, shape: 'ellipse' },
    diamond: { ...outline, shape: 'diamond' },
    frame: { text: frameLabel, fill: '#ffffff', font_size: fontSize },
  };
  return {
    id: newId(),
    type: type === 'ellipse' || type === 'diamond' ? 'shape' : type,
    ...rect,
    // Frames sit behind the things placed on them.
    z_index: type === 'frame' ? z.min - 1 : z.max + 1,
    data: data[type],
  };
};

/** Eraser icon (Ant Design has none). */
const EraserIcon = () => (
  <span role="img" aria-hidden className="anticon">
    <svg width="1em" height="1em" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round">
      <path d="M9.6 2.4 L14 6.8 L7.6 13.2 H4.4 L2 10.8 Z" />
      <path d="M6 6 L10.4 10.4" />
      <path d="M7.6 13.2 H14" strokeLinecap="round" />
    </svg>
  </span>
);

/** Three lines of growing thickness, for the line width control. */
const StrokeWidthIcon = () => (
  <span role="img" aria-hidden className="anticon">
    <svg width="1em" height="1em" viewBox="0 0 16 16" fill="currentColor">
      <rect x="2" y="3" width="12" height="1" rx="0.5" />
      <rect x="2" y="7" width="12" height="2" rx="1" />
      <rect x="2" y="11.5" width="12" height="3" rx="1.5" />
    </svg>
  </span>
);

/** Small outline icons for the shape tools that Ant Design has no icon for. */
const ShapeIcon = ({ kind }: { kind: 'ellipse' | 'diamond' }) => (
  <span role="img" className="anticon">
    <svg width="1em" height="1em" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
      {kind === 'ellipse' ? (
        <ellipse cx="8" cy="8" rx="6.5" ry="5" />
      ) : (
        <polygon points="8,1.5 14.5,8 8,14.5 1.5,8" strokeLinejoin="round" />
      )}
    </svg>
  </span>
);

export default ProjectViewReference;
