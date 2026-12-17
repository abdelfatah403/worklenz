/**
 * Waymark board rules shared by the controller and the tests.
 *
 * `waymark-graph.js` is the board model of the Waymark app itself (the same file the browser
 * uses), so the server accepts and rejects exactly what the app builds. It is plain JavaScript on
 * purpose (copied to the build by `npm run copy:shared`).
 */

export interface IWaymarkBoard {
  version: number;
  title: string;
  nodes: Array<Record<string, unknown>>;
  edges: Array<Record<string, unknown>>;
}

/** Who added a node and who changed it last (names as they were then, to show on the card). */
export interface IWaymarkNodeAuthor {
  createdBy?: string | null;
  createdAt?: string;
  updatedBy?: string | null;
  updatedAt?: string;
}

export type IWaymarkNodeAuthors = Record<string, IWaymarkNodeAuthor>;

export interface IWaymarkRecord {
  id: string;
  revision: number;
  updatedAt: string;
  board: IWaymarkBoard;
  authors: IWaymarkNodeAuthors;
}

/** What makes a node "changed": anything but where it sits or how large it is drawn. */
function nodeContent(node: Record<string, unknown>): string {
  const { x: _x, y: _y, width: _width, height: _height, ...content } = node;
  return JSON.stringify(content);
}

/**
 * Authors after a save: a new node is added by the person saving, a node whose content changed is
 * changed by them, and nodes that are gone are forgotten.
 */
export function nextNodeAuthors(
  previous: IWaymarkBoard | null,
  next: IWaymarkBoard,
  authors: IWaymarkNodeAuthors,
  userName: string | null,
  now = new Date().toISOString()
): IWaymarkNodeAuthors {
  const before = new Map((previous?.nodes ?? []).map(node => [String(node.id), nodeContent(node)]));
  const result: IWaymarkNodeAuthors = {};
  for (const node of next.nodes) {
    const id = String(node.id);
    const known = authors[id];
    if (!before.has(id)) {
      result[id] = known?.createdAt ? known : { createdBy: userName, createdAt: now };
    } else if (before.get(id) !== nodeContent(node)) {
      result[id] = { ...known, updatedBy: userName, updatedAt: now };
    } else if (known) {
      result[id] = known;
    }
  }
  return result;
}

interface IWaymarkGraph {
  readBoard: (data: unknown) => IWaymarkBoard;
  searchResults: (
    projects: Array<{ id: string; board: IWaymarkBoard }>,
    query: string,
    filter: string,
    outcome: string
  ) => unknown;
  statuses: Record<string, unknown>;
  outcomes: Record<string, unknown>;
  portfolioRecord: (catalog: unknown[], layout?: unknown) => Record<string, unknown>;
  patchPortfolio: (record: Record<string, unknown>, changes: unknown) => Record<string, unknown>;
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
export const waymarkGraph: IWaymarkGraph = require("./waymark-graph.js");

/** A board of this size is larger than anything the app builds; the app itself caps requests at 5 MB. */
export const MAX_WAYMARK_BODY_BYTES = 5 * 1024 * 1024;

export const WAYMARK_ID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Reads a board the way the app does; throws with the app's own message when it is not valid. */
export function readWaymarkBoard(data: unknown): IWaymarkBoard {
  return waymarkGraph.readBoard(data);
}

export function toRecord(row: {
  id: string;
  revision: number;
  updated_at: Date | string;
  board: IWaymarkBoard;
  node_authors?: IWaymarkNodeAuthors | null;
}): IWaymarkRecord {
  return {
    id: row.id,
    revision: row.revision,
    updatedAt: new Date(row.updated_at).toISOString(),
    board: row.board,
    authors: row.node_authors ?? {},
  };
}

export function toSummary(record: IWaymarkRecord) {
  return {
    id: record.id,
    revision: record.revision,
    updatedAt: record.updatedAt,
    title: record.board.title,
  };
}
