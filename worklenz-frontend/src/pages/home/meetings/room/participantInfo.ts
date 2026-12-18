import type { Participant } from 'livekit-client';

export interface IParticipantMetadata {
  userId?: string;
  name?: string;
  avatarUrl?: string | null;
  isAdmin?: boolean;
}

/** The server puts the user's id, name, avatar and admin flag in the LiveKit token's metadata. */
export const parseParticipantMetadata = (participant: Participant): IParticipantMetadata => {
  if (!participant.metadata) return {};
  try {
    return JSON.parse(participant.metadata) as IParticipantMetadata;
  } catch {
    return {};
  }
};

/** Identity is `userId` or `userId:clientInstanceId`; metadata carries the clean id. */
export const resolveUserId = (participant: Participant, metadata = parseParticipantMetadata(participant)): string =>
  metadata.userId || participant.identity.split(':')[0];

export const displayName = (participant: Participant, metadata = parseParticipantMetadata(participant)): string =>
  participant.name || metadata.name || participant.identity.split(':')[0];

export const initials = (name: string): string => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0].charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
  return (first + last).toUpperCase();
};

const COLORS = ['#e8579b', '#13a8a8', '#fa8c16', '#722ed1', '#1677ff', '#52c41a', '#eb2f96', '#2f54eb'];

/** The same colour for the same person on every screen. */
export const personColor = (key: string): string => {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return COLORS[Math.abs(hash) % COLORS.length];
};

/** Columns for n camera tiles: 1, 2, 2, 2, 3, 3, 3, 3, 3, then 4. */
export const gridColumns = (count: number): number => {
  if (count <= 1) return 1;
  if (count <= 4) return 2;
  if (count <= 9) return 3;
  return 4;
};

export const canShareScreenNatively = (): boolean =>
  typeof navigator !== 'undefined' &&
  !!navigator.mediaDevices &&
  typeof navigator.mediaDevices.getDisplayMedia === 'function';
