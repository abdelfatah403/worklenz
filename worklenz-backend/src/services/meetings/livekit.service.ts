import {
  AccessToken,
  ParticipantInfo,
  RoomServiceClient,
  TrackSource,
  TrackType,
  VideoGrant,
} from "livekit-server-sdk";
import { log_error } from "../../shared/utils";

export interface ILiveKitTokenParams {
  roomName: string;
  userId: string;
  clientInstanceId?: string | null;
  userName: string;
  userEmail?: string | null;
  avatarUrl?: string | null;
  isAdmin: boolean;
  ttlSeconds: number;
  /**
   * What a non-host may publish (the host's room settings). Left out, everything is allowed.
   * The host always may publish everything.
   */
  publishSources?: PublishSource[];
}

/** Track kinds a participant may publish; the host's room settings narrow this for everyone else. */
export type PublishSource = "camera" | "microphone" | "screen_share" | "screen_share_audio";

export const ALL_PUBLISH_SOURCES: PublishSource[] = ["camera", "microphone", "screen_share", "screen_share_audio"];

const TRACK_SOURCE: Record<PublishSource, TrackSource> = {
  camera: TrackSource.CAMERA,
  microphone: TrackSource.MICROPHONE,
  screen_share: TrackSource.SCREEN_SHARE,
  screen_share_audio: TrackSource.SCREEN_SHARE_AUDIO,
};

const PLACEHOLDER_VALUES = new Set([
  "",
  "your_livekit_api_key",
  "your_livekit_api_secret",
  "wss://your-project.livekit.cloud",
]);

const cleanEnv = (value?: string): string => {
  const trimmed = (value || "").trim();
  return PLACEHOLDER_VALUES.has(trimmed) ? "" : trimmed;
};

export default class LiveKitService {
  public static getWsUrl(): string {
    const raw = cleanEnv(process.env.LIVEKIT_URL);
    if (!raw) return "";
    if (raw.startsWith("https://")) {
      return `wss://${raw.slice("https://".length)}`;
    }
    if (raw.startsWith("http://")) {
      return `ws://${raw.slice("http://".length)}`;
    }
    return raw;
  }

  public static getHttpUrl(): string {
    const raw = cleanEnv(process.env.LIVEKIT_URL);
    if (!raw) return "";
    if (raw.startsWith("wss://")) {
      return `https://${raw.slice("wss://".length)}`;
    }
    if (raw.startsWith("ws://")) {
      return `http://${raw.slice("ws://".length)}`;
    }
    return raw;
  }

  public static getApiKey(): string {
    return cleanEnv(process.env.LIVEKIT_API_KEY);
  }

  public static getApiSecret(): string {
    return cleanEnv(process.env.LIVEKIT_API_SECRET);
  }

  public static isConfigured(): boolean {
    return Boolean(this.getWsUrl() && this.getApiKey() && this.getApiSecret());
  }

  private static getRoomServiceClient(): RoomServiceClient | null {
    if (!this.isConfigured()) return null;
    return new RoomServiceClient(
      this.getHttpUrl(),
      this.getApiKey(),
      this.getApiSecret()
    );
  }

  public static async generateRoomToken(params: ILiveKitTokenParams): Promise<string> {
    const apiKey = this.getApiKey();
    const apiSecret = this.getApiSecret();
    if (!apiKey || !apiSecret) {
      throw new Error("LiveKit credentials are not configured");
    }

    const boundedTtlSeconds = Math.max(10, Math.floor(params.ttlSeconds));

    const sanitizedInstance = (params.clientInstanceId || "")
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .slice(0, 24);
    const participantIdentity = sanitizedInstance
      ? `${params.userId}:${sanitizedInstance}`
      : params.userId;

    const token = new AccessToken(apiKey, apiSecret, {
      identity: participantIdentity,
      name: params.userName || params.userEmail || "Participant",
      ttl: boundedTtlSeconds,
      metadata: JSON.stringify({
        userId: params.userId,
        name: params.userName,
        avatarUrl: params.avatarUrl || null,
        isAdmin: params.isAdmin,
      }),
    });

    const grant: VideoGrant = {
      room: params.roomName,
      roomJoin: true,
      roomAdmin: params.isAdmin,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    };
    if (!params.isAdmin && params.publishSources) {
      grant.canPublishSources = params.publishSources.map(source => TRACK_SOURCE[source]);
    }

    token.addGrant(grant);
    return await token.toJwt();
  }

  public static async ensureRoom(roomName: string, durationMinutes: number): Promise<void> {
    const client = this.getRoomServiceClient();
    if (!client) return;
    try {
      await client.createRoom({
        name: roomName,
        emptyTimeout: Math.max(300, durationMinutes * 60),
      });
    } catch (error) {
      // LiveKit also auto-creates rooms when the first participant joins if unreachable at creation time
      log_error(error);
    }
  }

  public static async deleteRoom(roomName: string): Promise<void> {
    const client = this.getRoomServiceClient();
    if (!client) return;
    try {
      await client.deleteRoom(roomName);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      if (message.includes("not found") || message.includes("not_found") || message.includes("404")) {
        return;
      }
      log_error(error);
    }
  }

  /**
   * A participant identity is `userId` or `userId:clientInstanceId` (see generateRoomToken),
   * so one user may have several live connections (e.g. phone + laptop).
   */
  private static identityBelongsToUser(identity: string, userId: string): boolean {
    return identity === userId || identity.startsWith(`${userId}:`);
  }

  /**
   * Mutes every published microphone track in the room except those owned by `exceptUserId`.
   * Returns the number of tracks that were muted.
   */
  public static async muteAllParticipants(roomName: string, exceptUserId: string): Promise<number> {
    const client = this.getRoomServiceClient();
    if (!client) return 0;

    let participants: ParticipantInfo[] = [];
    try {
      participants = await client.listParticipants(roomName);
    } catch (error: unknown) {
      if (this.isNotFoundError(error)) return 0;
      log_error(error);
      throw error;
    }

    const targets = participants
      .filter(participant => !this.identityBelongsToUser(participant.identity, exceptUserId))
      .flatMap(participant =>
        participant.tracks
          .filter(track => track.type === TrackType.AUDIO && track.source === TrackSource.MICROPHONE && !track.muted)
          .map(track => ({ identity: participant.identity, trackSid: track.sid }))
      );

    const results = await Promise.allSettled(
      targets.map(target =>
        client.mutePublishedTrack(roomName, target.identity, target.trackSid, true)
      )
    );

    results.forEach(result => {
      if (result.status === "rejected") log_error(result.reason);
    });

    return results.filter(result => result.status === "fulfilled").length;
  }

  /**
   * Mutes one user's microphone, camera or screen share on every connection they have in the room.
   * They can turn a microphone or camera back on themselves; it only stops what is live now.
   */
  public static async muteParticipantSource(
    roomName: string,
    userId: string,
    source: "microphone" | "camera" | "screen"
  ): Promise<number> {
    const client = this.getRoomServiceClient();
    if (!client) return 0;

    let participants: ParticipantInfo[] = [];
    try {
      participants = await client.listParticipants(roomName);
    } catch (error: unknown) {
      if (this.isNotFoundError(error)) return 0;
      log_error(error);
      throw error;
    }

    const wanted =
      source === "microphone" ? [TrackSource.MICROPHONE] : source === "camera" ? [TrackSource.CAMERA] : [TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO];
    const targets = participants
      .filter(participant => this.identityBelongsToUser(participant.identity, userId))
      .flatMap(participant =>
        participant.tracks
          .filter(track => wanted.includes(track.source) && !track.muted)
          .map(track => ({ identity: participant.identity, trackSid: track.sid }))
      );

    const results = await Promise.allSettled(
      targets.map(target => client.mutePublishedTrack(roomName, target.identity, target.trackSid, true))
    );
    results.forEach(result => {
      if (result.status === "rejected") log_error(result.reason);
    });
    return results.filter(result => result.status === "fulfilled").length;
  }

  /**
   * Changes what people already in the room may publish. LiveKit stops any track they lose the
   * right to. `onlyUserId` targets one person (the host letting someone talk); otherwise everyone
   * except the host. Returns how many connections were updated.
   */
  public static async setPublishSources(
    roomName: string,
    sources: PublishSource[],
    target: { exceptUserId: string } | { onlyUserId: string }
  ): Promise<number> {
    const client = this.getRoomServiceClient();
    if (!client) return 0;

    let participants: ParticipantInfo[] = [];
    try {
      participants = await client.listParticipants(roomName);
    } catch (error: unknown) {
      if (this.isNotFoundError(error)) return 0;
      log_error(error);
      throw error;
    }

    const chosen = participants.filter(participant =>
      "onlyUserId" in target
        ? this.identityBelongsToUser(participant.identity, target.onlyUserId)
        : !this.identityBelongsToUser(participant.identity, target.exceptUserId)
    );
    const results = await Promise.allSettled(
      chosen.map(participant =>
        client.updateParticipant(roomName, participant.identity, undefined, {
          canSubscribe: participant.permission?.canSubscribe ?? true,
          canPublish: true,
          canPublishData: participant.permission?.canPublishData ?? true,
          canPublishSources: sources.map(source => TRACK_SOURCE[source]),
        })
      )
    );
    results.forEach(result => {
      if (result.status === "rejected") log_error(result.reason);
    });
    return results.filter(result => result.status === "fulfilled").length;
  }

  /** Disconnects every live connection that belongs to the given user. */
  public static async removeParticipantsByUserId(roomName: string, userId: string): Promise<void> {
    const client = this.getRoomServiceClient();
    if (!client) return;

    try {
      const participants = await client.listParticipants(roomName);
      await Promise.all(
        participants
          .filter(participant => this.identityBelongsToUser(participant.identity, userId))
          .map(participant => client.removeParticipant(roomName, participant.identity))
      );
    } catch (error: unknown) {
      if (this.isNotFoundError(error)) return;
      log_error(error);
    }
  }

  private static isNotFoundError(error: unknown): boolean {
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    return message.includes("not found") || message.includes("not_found") || message.includes("404");
  }

  public static async removeParticipant(roomName: string, identity: string): Promise<void> {
    const client = this.getRoomServiceClient();
    if (!client) return;
    try {
      await client.removeParticipant(roomName, identity);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message.toLowerCase() : "";
      if (message.includes("not found") || message.includes("not_found") || message.includes("404")) {
        return;
      }
      log_error(error);
    }
  }
}
