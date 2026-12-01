import { AccessToken, RoomServiceClient, VideoGrant } from "livekit-server-sdk";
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
}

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
