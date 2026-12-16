import type { Modifier } from '@dnd-kit/core';
import { getEventCoordinates } from '@dnd-kit/utilities';

/** Where on the ghost the pointer sits, measured from its top-left corner. */
const GHOST_GRAB = { x: 24, y: 20 };

/** Puts the ghost's grab point under the pointer, whatever the size of whatever was picked up. */
export const snapGhostToPointer: Modifier = ({ activatorEvent, draggingNodeRect, transform }) => {
  const start = activatorEvent ? getEventCoordinates(activatorEvent) : null;
  if (!start || !draggingNodeRect) return transform;
  return {
    ...transform,
    x: transform.x + (start.x - draggingNodeRect.left) - GHOST_GRAB.x,
    y: transform.y + (start.y - draggingNodeRect.top) - GHOST_GRAB.y,
  };
};
