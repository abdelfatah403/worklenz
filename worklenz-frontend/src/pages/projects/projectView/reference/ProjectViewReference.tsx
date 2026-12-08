import {
  ClipboardEvent,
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
import {
  BorderOuterOutlined,
  BorderOutlined,
  ExpandOutlined,
  FileTextOutlined,
  FontSizeOutlined,
  HighlightOutlined,
  LineOutlined,
  SelectOutlined,
  VerticalAlignBottomOutlined,
  VerticalAlignTopOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons';

import {
  Badge,
  Button,
  CommentOutlined,
  DeleteOutlined,
  DragOutlined,
  Drawer,
  Flex,
  ImportOutlined,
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
  IReferenceItemPatch,
  ReferenceItemType,
} from '@/types/project/reference-board.types';
import logger from '@/utils/errorLogger';
import { BoardItemView } from './BoardItemView';
import { BoardCommentsLayer, buildThreads } from './BoardComments';
import { useReferenceBoard } from './useReferenceBoard';
import {
  FILL_COLORS,
  IRect,
  NOTE_COLORS,
  STROKE_COLORS,
  containsPoint,
  fitView,
  getBounds,
  mimeFromName,
  newId,
  normalizeRect,
  parseBoardArchive,
  pathFromPoints,
  pathItemFromPoints,
  prepareImage,
  rectsIntersect,
  screenToWorld,
  zoomAt,
} from './board-utils';

type Tool = 'select' | 'hand' | 'text' | 'note' | 'shape' | 'frame' | 'line' | 'draw' | 'comment';
type BoxTool = 'text' | 'note' | 'shape' | 'frame';
type Handle = 'nw' | 'ne' | 'sw' | 'se';
type Point = { x: number; y: number };

type DragState =
  | { kind: 'pan'; sx: number; sy: number; view: IBoardView }
  | { kind: 'move'; start: Point; origins: Map<string, Point>; hasMoved: boolean }
  | { kind: 'resize'; start: Point; handle: Handle; item: IReferenceItem }
  | { kind: 'marquee'; start: Point; isAdditive: boolean }
  | { kind: 'create'; tool: BoxTool | 'line'; start: Point }
  | { kind: 'draw'; points: number[][] }
  // Runs on release: focusing an input during the press would lose focus to the board again.
  | { kind: 'release'; run: () => void };

const HANDLES: Handle[] = ['nw', 'ne', 'sw', 'se'];
const TEXT_TYPES: ReferenceItemType[] = ['text', 'note', 'shape', 'frame'];
// Default on-screen size (px) of an item created with a single click.
const DEFAULT_SIZE: Record<BoxTool, [number, number]> = {
  text: [240, 44],
  note: [180, 180],
  shape: [220, 120],
  frame: [640, 420],
};
const IMPORT_CHUNK = 500;

/**
 * Project "Reference" tab: a free-form board (like a whiteboard) where the
 * team collects reference images, notes and drawings and discusses them with
 * pinned comments. Every project has its own board.
 */
const ProjectViewReference = () => {
  const { t } = useTranslation('project-view');
  const { token } = theme.useToken();
  const authService = useAuthService();
  const currentUserId = useMemo(() => authService.getCurrentSession()?.id, [authService]);
  const { projectId, project, refreshTimestamp } = useAppSelector(state => state.projectReducer);
  const canModerate = Boolean(project?.permissions?.settings);

  const [messageApi, messageContext] = message.useMessage();
  const board = useReferenceBoard(
    projectId,
    useCallback(() => {
      messageApi.error(
        t('referenceSaveError', { defaultValue: 'Could not save your change. Reload the board.' })
      );
    }, [messageApi, t])
  );
  const { items, comments, reload, addItems, patchItems, removeItems } = board;

  const containerRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const isSpaceDownRef = useRef(false);
  const hasFittedRef = useRef(false);
  const lastPressRef = useRef<{ id: string; time: number } | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const [view, setView] = useState<IBoardView>({ x: 0, y: 0, scale: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;

  const [tool, setTool] = useState<Tool>('select');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftRect, setDraftRect] = useState<IRect | null>(null);
  const [draftPoints, setDraftPoints] = useState<number[][] | null>(null);
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState<Point | null>(null);
  const [shouldShowResolved, setShouldShowResolved] = useState(false);
  const [isCommentListOpen, setIsCommentListOpen] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    void reload();
  }, [reload, refreshTimestamp]);

  const fitToContent = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    setView(fitView(getBounds(itemsRef.current), el.clientWidth, el.clientHeight));
  }, []);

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
    () =>
      [...items].sort(
        (a, b) =>
          Number(b.type === 'frame') - Number(a.type === 'frame') || a.z_index - b.z_index
      ),
    [items]
  );
  const selectedItems = useMemo(
    () => items.filter(item => selectedIds.includes(item.id)),
    [items, selectedIds]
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

  const zRange = () => {
    const zs = itemsRef.current.map(item => item.z_index);
    return { min: zs.length ? Math.min(...zs) : 0, max: zs.length ? Math.max(...zs) : 0 };
  };

  // ---- Images ------------------------------------------------------------

  const addImages = useCallback(
    async (files: File[], at?: Point) => {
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
      let failed = 0;
      for (const file of images) {
        try {
          const prepared = await prepareImage(file);
          const res = await projectReferenceBoardApiService.uploadImage(projectId, prepared.blob);
          if (!res.done) throw new Error(res.message || 'Upload failed');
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
      if (created.length) {
        void addItems(created);
        setSelectedIds(created.map(item => item.id));
        setTool('select');
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectId, addItems, messageApi, t]
  );

  const handlePaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const files = Array.from(e.clipboardData.files);
    if (files.some(file => file.type.startsWith('image/'))) {
      e.preventDefault();
      void addImages(files);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    void addImages(Array.from(e.dataTransfer.files), eventPoint(e).world);
  };

  // ---- Import ------------------------------------------------------------

  const importArchive = async (file: File) => {
    if (!projectId) return;
    try {
      const archive = parseBoardArchive(await file.arrayBuffer());
      if (!archive.items.length) throw new Error('Empty board');

      // Keep an existing board intact: place the import to its right.
      const existing = getBounds(itemsRef.current);
      const incoming = getBounds(archive.items);
      const dx = existing && incoming ? existing.x + existing.width + 200 - incoming.x : 0;
      const dy = existing && incoming ? existing.y - incoming.y : 0;
      const zBase = zRange().max + 1;

      const imageNames = [...new Set(archive.items.map(item => item.image).filter(Boolean))] as string[];
      setImportProgress({ done: 0, total: imageNames.length });
      const imageIds = new Map<string, string>();
      for (const name of imageNames) {
        const blob = new Blob([archive.files[name] as BlobPart], { type: mimeFromName(name) });
        const res = await projectReferenceBoardApiService.uploadImage(projectId, blob);
        if (!res.done) throw new Error(res.message || `Upload failed: ${name}`);
        imageIds.set(name, res.body.id);
        setImportProgress(p => (p ? { ...p, done: p.done + 1 } : p));
      }

      const newItems: IReferenceItem[] = archive.items.map(({ image, ...item }) => ({
        ...item,
        id: newId(),
        x: item.x + dx,
        y: item.y + dy,
        z_index: item.z_index + zBase,
        data: image ? { ...item.data, image_id: imageIds.get(image) } : item.data,
      }));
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

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    // Drawers and modals are portals: their events bubble here through React only.
    if (!e.currentTarget.contains(target) || target.closest('[data-board-ui]')) return;
    const { sx, sy, world } = eventPoint(e);
    containerRef.current?.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);

    if (e.button === 1 || (e.button === 0 && (tool === 'hand' || isSpaceDownRef.current))) {
      dragRef.current = { kind: 'pan', sx, sy, view: viewRef.current };
      return;
    }
    if (e.button !== 0) return;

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

    if (tool === 'hand') return;

    if (tool !== 'select') {
      dragRef.current = { kind: 'create', tool, start: world };
      return;
    }

    setCommentDraft(null);
    setActiveCommentId(null);

    const handle = target.closest<HTMLElement>('[data-handle]')?.dataset.handle as Handle | undefined;
    if (handle && selectedItems.length === 1) {
      dragRef.current = { kind: 'resize', start: world, handle, item: selectedItems[0] };
      return;
    }

    const itemId = target.closest<HTMLElement>('[data-item-id]')?.dataset.itemId;
    if (!itemId) {
      if (!e.shiftKey) setSelectedIds([]);
      dragRef.current = { kind: 'marquee', start: world, isAdditive: e.shiftKey };
      return;
    }

    // Second quick press on the same item: edit its text.
    const last = lastPressRef.current;
    lastPressRef.current = { id: itemId, time: e.timeStamp };
    const pressed = itemsRef.current.find(item => item.id === itemId);
    if (last?.id === itemId && e.timeStamp - last.time < 400 && pressed && TEXT_TYPES.includes(pressed.type)) {
      setSelectedIds([itemId]);
      dragRef.current = { kind: 'release', run: () => setEditingId(itemId) };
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
          if (containsPoint(frame, item.x + item.width / 2, item.y + item.height / 2)) {
            moving.add(item.id);
          }
        })
      );
    const origins = new Map<string, Point>();
    all.forEach(item => moving.has(item.id) && origins.set(item.id, { x: item.x, y: item.y }));
    dragRef.current = { kind: 'move', start: world, origins, hasMoved: false };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const { sx, sy, world } = eventPoint(e);

    switch (drag.kind) {
      case 'pan':
        setView({ ...drag.view, x: drag.view.x + sx - drag.sx, y: drag.view.y + sy - drag.sy });
        break;
      case 'move': {
        const dx = world.x - drag.start.x;
        const dy = world.y - drag.start.y;
        if (!drag.hasMoved && Math.hypot(dx, dy) * viewRef.current.scale < 3) break;
        drag.hasMoved = true;
        patchItems(
          [...drag.origins].map(([id, origin]) => ({ id, x: origin.x + dx, y: origin.y + dy })),
          false
        );
        break;
      }
      case 'resize':
        patchItems([resizeItem(drag.item, drag.handle, drag.start, world, e.shiftKey)], false);
        break;
      case 'marquee':
      case 'create':
        if (drag.kind === 'create' && drag.tool === 'line') {
          setDraftPoints([
            [drag.start.x, drag.start.y],
            [world.x, world.y],
          ]);
        } else {
          setDraftRect(normalizeRect(drag.start.x, drag.start.y, world.x, world.y));
        }
        break;
      case 'draw':
        drag.points.push([world.x, world.y]);
        setDraftPoints([...drag.points]);
        break;
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    setDraftRect(null);
    setDraftPoints(null);
    if (!drag) return;
    const { world } = eventPoint(e);
    const scale = viewRef.current.scale;

    switch (drag.kind) {
      case 'release':
        drag.run();
        break;
      case 'move':
        if (drag.hasMoved) {
          const dx = world.x - drag.start.x;
          const dy = world.y - drag.start.y;
          patchItems([...drag.origins].map(([id, o]) => ({ id, x: o.x + dx, y: o.y + dy })));
        }
        break;
      case 'resize':
        patchItems([resizeItem(drag.item, drag.handle, drag.start, world, e.shiftKey)]);
        break;
      case 'marquee': {
        const rect = normalizeRect(drag.start.x, drag.start.y, world.x, world.y);
        if (rect.width * scale < 3 && rect.height * scale < 3) break;
        const hit = itemsRef.current.filter(item => rectsIntersect(rect, item)).map(item => item.id);
        setSelectedIds(prev => (drag.isAdditive ? [...new Set([...prev, ...hit])] : hit));
        break;
      }
      case 'draw':
        if (drag.points.length > 1) {
          void addItems([
            pathItemFromPoints('draw', drag.points, { stroke_width: 3 / scale }, zRange().max + 1),
          ]);
        }
        break;
      case 'create': {
        if (drag.tool === 'line') {
          if (Math.hypot(world.x - drag.start.x, world.y - drag.start.y) * scale < 4) break;
          const line = pathItemFromPoints(
            'line',
            [
              [drag.start.x, drag.start.y],
              [world.x, world.y],
            ],
            { stroke_width: 2 / scale },
            zRange().max + 1
          );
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
        void addItems([item]);
        setSelectedIds([item.id]);
        setEditingId(item.id);
        setTool('select');
        break;
      }
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === ' ') {
      isSpaceDownRef.current = true;
      e.preventDefault();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.length) {
      e.preventDefault();
      deleteSelection();
    } else if (e.key === 'Escape') {
      setSelectedIds([]);
      setTool('select');
      setCommentDraft(null);
      setActiveCommentId(null);
    } else if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      setSelectedIds(itemsRef.current.map(item => item.id));
    }
  };

  // ---- Selection actions ---------------------------------------------------

  const deleteSelection = () => {
    removeItems(selectedIds);
    setSelectedIds([]);
  };

  const patchSelectionData = (change: (item: IReferenceItem) => IReferenceItemData | null) => {
    const patches: IReferenceItemPatch[] = [];
    selectedItems.forEach(item => {
      const data = change(item);
      if (data) patches.push({ id: item.id, data: { ...item.data, ...data } });
    });
    patchItems(patches);
  };

  const applyColor = (color: string) =>
    patchSelectionData(item => {
      if (item.type === 'image') return null;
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

  const reorderSelection = (toFront: boolean) => {
    const { min, max } = zRange();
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
      const item = itemsRef.current.find(i => i.id === id);
      if (!item) return;
      if (item.type === 'text' && !text.trim()) {
        removeItems([id]);
        setSelectedIds(prev => prev.filter(selected => selected !== id));
        return;
      }
      if (text !== (item.data.text ?? '')) patchItems([{ id, data: { ...item.data, text } }]);
    },
    [patchItems, removeItems]
  );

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
  const firstSelected = selectedItems[0];
  const palette =
    !firstSelected || firstSelected.type === 'image'
      ? []
      : firstSelected.type === 'note'
        ? NOTE_COLORS
        : firstSelected.type === 'line' || firstSelected.type === 'draw' || firstSelected.type === 'text'
          ? STROKE_COLORS
          : FILL_COLORS;
  const hasTextSelection = selectedItems.some(item => TEXT_TYPES.includes(item.type));

  const tools: { key: Tool; icon: ReactNode; label: string }[] = [
    { key: 'select', icon: <SelectOutlined />, label: t('referenceToolSelect', { defaultValue: 'Select' }) },
    { key: 'hand', icon: <DragOutlined />, label: t('referenceToolHand', { defaultValue: 'Move the board' }) },
    { key: 'text', icon: <FontSizeOutlined />, label: t('referenceToolText', { defaultValue: 'Text' }) },
    { key: 'note', icon: <FileTextOutlined />, label: t('referenceToolNote', { defaultValue: 'Sticky note' }) },
    { key: 'shape', icon: <BorderOutlined />, label: t('referenceToolShape', { defaultValue: 'Box' }) },
    { key: 'frame', icon: <BorderOuterOutlined />, label: t('referenceToolFrame', { defaultValue: 'Frame' }) },
    { key: 'line', icon: <LineOutlined />, label: t('referenceToolLine', { defaultValue: 'Line' }) },
    { key: 'draw', icon: <HighlightOutlined />, label: t('referenceToolDraw', { defaultValue: 'Pen' }) },
    { key: 'comment', icon: <CommentOutlined />, label: t('referenceToolComment', { defaultValue: 'Comment' }) },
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

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      role="application"
      aria-label={t('referenceBoardLabel', { defaultValue: 'Project reference board' })}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onKeyDown={handleKeyDown}
      onKeyUp={e => {
        if (e.key === ' ') isSpaceDownRef.current = false;
      }}
      onPaste={handlePaste}
      onDrop={handleDrop}
      onDragOver={e => e.preventDefault()}
      onContextMenu={e => e.preventDefault()}
      style={{
        position: 'relative',
        marginTop: 12,
        height: 'calc(100vh - 230px)',
        minHeight: 420,
        overflow: 'hidden',
        borderRadius: 8,
        border: `1px solid ${token.colorBorderSecondary}`,
        background: token.colorBgLayout,
        backgroundImage: `radial-gradient(${token.colorBorder} 1px, transparent 1px)`,
        backgroundSize: `${grid}px ${grid}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
        outline: 'none',
        touchAction: 'none',
        cursor: tool === 'hand' ? 'grab' : tool === 'select' ? 'default' : 'crosshair',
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
          />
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
              border: `${1.5 * px}px solid ${token.colorPrimary}`,
              boxSizing: 'border-box',
              pointerEvents: 'none',
            }}
          />
        ))}

        {single &&
          editingId !== single.id &&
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
              d={pathFromPoints(draftPoints, 1, 1)}
              fill="none"
              stroke={token.colorPrimary}
              strokeWidth={2.5 * px}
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

      {/* Tools */}
      <Flex vertical gap={2} data-board-ui style={{ ...panelStyle, left: 12, top: 12 }}>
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
        <Tooltip title={t('referenceToolImage', { defaultValue: 'Add images' })} placement="right">
          <Button
            type="text"
            icon={<PictureOutlined />}
            aria-label={t('referenceToolImage', { defaultValue: 'Add images' })}
            onClick={() => imageInputRef.current?.click()}
          />
        </Tooltip>
      </Flex>

      {/* Board actions */}
      <Flex gap={4} data-board-ui style={{ ...panelStyle, right: 12, top: 12 }}>
        <Badge count={openThreadCount} size="small" offset={[-4, 4]}>
          <Button type="text" icon={<CommentOutlined />} onClick={() => setIsCommentListOpen(true)}>
            {t('referenceComments', { defaultValue: 'Comments' })}
          </Button>
        </Badge>
        <Tooltip title={t('referenceImportHint', { defaultValue: 'Import a board export (.zip)' })}>
          <Button type="text" icon={<ImportOutlined />} onClick={() => importInputRef.current?.click()}>
            {t('referenceImport', { defaultValue: 'Import' })}
          </Button>
        </Tooltip>
      </Flex>

      {/* Selection actions */}
      {selectedItems.length > 0 && !editingId && (
        <Flex
          gap={4}
          align="center"
          data-board-ui
          style={{ ...panelStyle, left: '50%', top: 12, transform: 'translateX(-50%)', maxWidth: '60%' }}
          wrap="wrap"
        >
          {palette.map(color => (
            <button
              key={color}
              type="button"
              aria-label={t('referenceColor', { defaultValue: 'Color {{color}}', color })}
              onClick={() => applyColor(color)}
              style={{
                width: 20,
                height: 20,
                borderRadius: '50%',
                border: `1px solid ${token.colorBorder}`,
                background: color,
                cursor: 'pointer',
                padding: 0,
              }}
            />
          ))}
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

/** New geometry for `item` while one of its corner handles is dragged. */
const resizeItem = (
  item: IReferenceItem,
  handle: Handle,
  start: Point,
  current: Point,
  isShiftDown: boolean
): IReferenceItemPatch => {
  const dx = current.x - start.x;
  const dy = current.y - start.y;
  const min = Math.max(item.width, item.height) * 0.02;
  let width = Math.max(min, handle.includes('e') ? item.width + dx : item.width - dx);
  let height = Math.max(min, handle.includes('s') ? item.height + dy : item.height - dy);

  // Images keep their proportions; hold Shift to do the same for anything else.
  if ((item.type === 'image' || isShiftDown) && item.width > 0 && item.height > 0) {
    const ratio = item.width / item.height;
    if (width / height > ratio) height = width / ratio;
    else width = height * ratio;
  }
  if (item.type === 'line' || item.type === 'draw') {
    if (item.width === 0) width = 0;
    if (item.height === 0) height = 0;
  }

  return {
    id: item.id,
    x: handle.includes('w') ? item.x + item.width - width : item.x,
    y: handle.includes('n') ? item.y + item.height - height : item.y,
    width,
    height,
  };
};

const createBoxItem = (
  type: BoxTool,
  rect: IRect,
  scale: number,
  z: { min: number; max: number },
  frameLabel: string
): IReferenceItem => {
  const fontSize = Math.max(1, Math.round((16 / scale) * 100) / 100);
  const data: Record<BoxTool, IReferenceItemData> = {
    text: { text: '', font_size: fontSize },
    note: { text: '', fill: NOTE_COLORS[0], font_size: fontSize },
    shape: { text: '', fill: '#ffffff', stroke: '#595959', stroke_width: 2 / scale, font_size: fontSize },
    frame: { text: frameLabel, fill: '#ffffff', font_size: fontSize },
  };
  return {
    id: newId(),
    type,
    ...rect,
    // Frames sit behind the things placed on them.
    z_index: type === 'frame' ? z.min - 1 : z.max + 1,
    data: data[type],
  };
};

export default ProjectViewReference;
