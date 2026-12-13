/**
 * This browser's socket on the reference board, sent with every board write so the server does
 * not tell this browser about its own change (see the board's live sync). Null while there is no
 * live connection.
 */
let boardSocketId: string | null = null;

export const BOARD_SOCKET_ID_HEADER = 'X-Board-Socket-Id';

export const setBoardSocketId = (socketId: string | null): void => {
  boardSocketId = socketId;
};

/** Headers for a board write: names this browser's socket when there is one. */
export const boardWriteHeaders = (): Record<string, string> =>
  boardSocketId ? { [BOARD_SOCKET_ID_HEADER]: boardSocketId } : {};
