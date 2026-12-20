import { useEffect, useRef, useState, type DragEvent, type RefObject } from 'react';
import { getDroppedFiles, getPastedFiles, hasDraggedFiles } from '@/utils/dropped-files';

interface FileDropPasteOptions {
  onFiles: (files: File[]) => void;
  /** Files are not taken right now, such as while a message is being sent. */
  disabled?: boolean;
  /** Also takes a paste while nothing on the page has the cursor. For a chat that fills the page. */
  isPageWide?: boolean;
  /** A part of the area that keeps its own paste, such as a message being edited. */
  ignoreSelector?: string;
}

/**
 * Takes files pasted or dropped on an area. Text is left alone: it goes where it always went.
 * Put `areaRef` and `dropProps` on the area, and show something while `isDragOver`.
 */
export const useFileDropPaste = <T extends HTMLElement = HTMLDivElement>({
  onFiles,
  disabled = false,
  isPageWide = false,
  ignoreSelector,
}: FileDropPasteOptions): {
  areaRef: RefObject<T | null>;
  isDragOver: boolean;
  dropProps: Pick<React.HTMLAttributes<T>, 'onDragEnter' | 'onDragOver' | 'onDragLeave' | 'onDrop'>;
} => {
  const areaRef = useRef<T>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const latest = useRef({ onFiles, disabled });
  latest.current = { onFiles, disabled };
  // A picture dragged from the page itself also counts as a file; it is already here.
  const isOwnDrag = useRef(false);

  useEffect(() => {
    const start = () => {
      isOwnDrag.current = true;
    };
    const end = () => {
      isOwnDrag.current = false;
    };
    document.addEventListener('dragstart', start);
    document.addEventListener('dragend', end);
    return () => {
      document.removeEventListener('dragstart', start);
      document.removeEventListener('dragend', end);
    };
  }, []);

  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const area = areaRef.current;
      const target = event.target as HTMLElement | null;
      if (!area || !target || latest.current.disabled) return;
      const isInside = area.contains(target);
      const isPage = isPageWide && target === document.body && !document.querySelector('.ant-drawer-open');
      if (!isInside && !isPage) return;
      if (ignoreSelector && target.closest?.(ignoreSelector)) return;

      const files = getPastedFiles(event.clipboardData);
      if (files.length === 0) return;
      // Before the text box sees it: some insert the file's name, or nothing, as text.
      event.preventDefault();
      event.stopPropagation();
      latest.current.onFiles(files);
    };
    document.addEventListener('paste', handlePaste, true);
    return () => document.removeEventListener('paste', handlePaste, true);
  }, [isPageWide, ignoreSelector]);

  const takes = (event: DragEvent) => hasDraggedFiles(event.dataTransfer) && !isOwnDrag.current;

  const handleDragOver = (event: DragEvent<T>) => {
    if (!takes(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
    if (!disabled) setIsDragOver(true);
  };

  return {
    areaRef,
    isDragOver: isDragOver && !disabled,
    dropProps: {
      onDragEnter: handleDragOver,
      onDragOver: handleDragOver,
      onDragLeave: event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDragOver(false);
      },
      onDrop: event => {
        setIsDragOver(false);
        if (!takes(event)) return;
        // Otherwise the browser leaves the page to open the file.
        event.preventDefault();
        event.stopPropagation();
        if (disabled) return;
        const files = getDroppedFiles(event.dataTransfer);
        if (files.length > 0) onFiles(files);
      },
    },
  };
};
