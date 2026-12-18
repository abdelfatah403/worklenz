import HandleExceptions from "../decorators/handle-exceptions";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import LiveKitService from "../services/meetings/livekit.service";
import MeetingsService, {
  IRoomSettings,
  MeetingServiceError,
  ROOM_SETTING_KEYS,
} from "../services/meetings/meetings.service";
import WorklenzControllerBase from "./worklenz-controller-base";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const isValidUuid = (value: unknown): value is string =>
  typeof value === "string" && UUID_REGEX.test(value);

export default class MeetingsController extends WorklenzControllerBase {
  private static handleServiceError(res: IWorkLenzResponse, error: unknown): IWorkLenzResponse {
    if (error instanceof MeetingServiceError) {
      return res
        .status(error.statusCode)
        .send(new ServerResponse(false, { code: error.code }, error.message));
    }
    throw error;
  }

  @HandleExceptions()
  public static async listMeetings(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const teamId = req.user?.team_id;
    if (!userId || !teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }

    const meetings = await MeetingsService.listMeetings(teamId, userId);
    return res.status(200).send(
      new ServerResponse(true, {
        livekitConfigured: LiveKitService.isConfigured(),
        meetings,
      })
    );
  }

  @HandleExceptions()
  public static async getMeeting(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const teamId = req.user?.team_id;
    const meetingId = req.params.id;
    if (!userId || !teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    if (!isValidUuid(meetingId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid meeting ID"));
    }

    try {
      const detail = await MeetingsService.getMeetingDetail(meetingId, teamId, userId);
      return res.status(200).send(
        new ServerResponse(true, {
          livekitConfigured: LiveKitService.isConfigured(),
          meeting: detail,
        })
      );
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }

  @HandleExceptions()
  public static async createMeeting(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const teamId = req.user?.team_id;
    if (!userId || !teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }

    const { title, description, durationMinutes } = req.body as {
      title?: unknown;
      description?: unknown;
      durationMinutes?: unknown;
    };

    if (typeof title !== "string") {
      return res.status(400).send(new ServerResponse(false, null, "Meeting title is required"));
    }

    try {
      const created = await MeetingsService.createMeeting({
        teamId,
        adminUserId: userId,
        title,
        description: typeof description === "string" ? description : null,
        durationMinutes: Number(durationMinutes ?? 60),
      });
      return res.status(201).send(new ServerResponse(true, created));
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }

  @HandleExceptions()
  public static async deleteMeeting(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const teamId = req.user?.team_id;
    const meetingId = req.params.id;
    if (!userId || !teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    if (!isValidUuid(meetingId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid meeting ID"));
    }

    try {
      await MeetingsService.deleteMeeting(meetingId, teamId, userId);
      return res.status(200).send(new ServerResponse(true, { id: meetingId }));
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }

  @HandleExceptions()
  public static async requestToJoin(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const teamId = req.user?.team_id;
    const meetingId = req.params.id;
    if (!userId || !teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    if (!isValidUuid(meetingId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid meeting ID"));
    }

    try {
      const result = await MeetingsService.requestToJoin(meetingId, teamId, userId);
      return res.status(200).send(new ServerResponse(true, result));
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }

  @HandleExceptions()
  public static async cancelJoinRequest(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const teamId = req.user?.team_id;
    const meetingId = req.params.id;
    if (!userId || !teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    if (!isValidUuid(meetingId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid meeting ID"));
    }

    await MeetingsService.cancelJoinRequest(meetingId, teamId, userId);
    return res.status(200).send(new ServerResponse(true, { cancelled: true }));
  }

  @HandleExceptions()
  public static async listJoinRequests(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const teamId = req.user?.team_id;
    const meetingId = req.params.id;
    if (!userId || !teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    if (!isValidUuid(meetingId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid meeting ID"));
    }

    try {
      const requests = await MeetingsService.listJoinRequests(meetingId, teamId, userId);
      return res.status(200).send(new ServerResponse(true, requests));
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }

  @HandleExceptions()
  public static async respondToJoinRequest(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const teamId = req.user?.team_id;
    const meetingId = req.params.id;
    const requestId = req.params.requestId;
    if (!userId || !teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    if (!isValidUuid(meetingId) || !isValidUuid(requestId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid identifier"));
    }

    const { action } = req.body as { action?: unknown };
    if (action !== "approve" && action !== "reject") {
      return res
        .status(400)
        .send(new ServerResponse(false, null, "Action must be 'approve' or 'reject'"));
    }

    try {
      const updated = await MeetingsService.respondToJoinRequest({
        meetingId,
        requestId,
        teamId,
        adminUserId: userId,
        action,
      });
      return res.status(200).send(new ServerResponse(true, updated));
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }

  @HandleExceptions()
  public static async muteAllParticipants(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const teamId = req.user?.team_id;
    const meetingId = req.params.id;
    if (!userId || !teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    if (!isValidUuid(meetingId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid meeting ID"));
    }

    try {
      const result = await MeetingsService.muteAllParticipants(meetingId, userId);
      return res.status(200).send(new ServerResponse(true, result));
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }

  @HandleExceptions()
  public static async setLocked(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const meetingId = req.params.id;
    if (!userId || !req.user?.team_id) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    if (!isValidUuid(meetingId) || typeof req.body?.locked !== "boolean") {
      return res.status(400).send(new ServerResponse(false, null, "Invalid request"));
    }
    try {
      const result = await MeetingsService.setLocked(meetingId, userId, req.body.locked);
      return res.status(200).send(new ServerResponse(true, result));
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }

  @HandleExceptions()
  public static async setWaitingNote(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const meetingId = req.params.id;
    const note = req.body?.note;
    if (!userId || !req.user?.team_id) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    if (!isValidUuid(meetingId) || (note !== null && note !== undefined && typeof note !== "string")) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid request"));
    }
    try {
      const result = await MeetingsService.setWaitingNote(meetingId, userId, note ?? null);
      return res.status(200).send(new ServerResponse(true, result));
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }

  /** Host: change the room's switches (teammates walk in, unmute, screen share, chat). */
  @HandleExceptions()
  public static async setRoomSettings(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const meetingId = req.params.id;
    if (!userId || !req.user?.team_id) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    const body = req.body ?? {};
    const patch: Partial<IRoomSettings> = {};
    for (const key of ROOM_SETTING_KEYS) {
      if (body[key] === undefined) continue;
      if (typeof body[key] !== "boolean") {
        return res.status(400).send(new ServerResponse(false, null, "Invalid request"));
      }
      patch[key] = body[key];
    }
    if (!isValidUuid(meetingId) || !Object.keys(patch).length) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid request"));
    }
    try {
      const result = await MeetingsService.setRoomSettings(meetingId, userId, patch);
      return res.status(200).send(new ServerResponse(true, result));
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }

  /** Host: let one person talk (or stop them) while unmuting is turned off for the room. */
  @HandleExceptions()
  public static async allowParticipantMic(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const meetingId = req.params.id;
    const targetUserId = req.params.userId;
    if (!userId || !req.user?.team_id) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    if (!isValidUuid(meetingId) || !isValidUuid(targetUserId) || typeof req.body?.allow !== "boolean") {
      return res.status(400).send(new ServerResponse(false, null, "Invalid request"));
    }
    try {
      const result = await MeetingsService.allowParticipantMic({
        meetingId,
        adminUserId: userId,
        targetUserId,
        allow: req.body.allow,
      });
      return res.status(200).send(new ServerResponse(true, result));
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }

  /** Host: give the room more time. */
  @HandleExceptions()
  public static async extendMeeting(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const meetingId = req.params.id;
    if (!userId || !req.user?.team_id) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    const minutes = req.body?.minutes ?? 30;
    if (!isValidUuid(meetingId) || typeof minutes !== "number") {
      return res.status(400).send(new ServerResponse(false, null, "Invalid request"));
    }
    try {
      const result = await MeetingsService.extendMeeting(meetingId, userId, minutes);
      return res.status(200).send(new ServerResponse(true, result));
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }

  @HandleExceptions()
  public static async muteParticipant(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const teamId = req.user?.team_id;
    const meetingId = req.params.id;
    const targetUserId = req.params.userId;
    const source = req.body?.source;
    if (!userId || !teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    if (!isValidUuid(meetingId) || !isValidUuid(targetUserId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid identifier"));
    }
    if (source !== "microphone" && source !== "camera" && source !== "screen") {
      return res.status(400).send(new ServerResponse(false, null, "Invalid source"));
    }

    try {
      const result = await MeetingsService.muteParticipant({ meetingId, adminUserId: userId, targetUserId, source });
      return res.status(200).send(new ServerResponse(true, result));
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }

  @HandleExceptions()
  public static async removeParticipant(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const teamId = req.user?.team_id;
    const meetingId = req.params.id;
    const targetUserId = req.params.userId;
    if (!userId || !teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    if (!isValidUuid(meetingId) || !isValidUuid(targetUserId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid identifier"));
    }

    try {
      const result = await MeetingsService.removeParticipant({
        meetingId,
        teamId,
        adminUserId: userId,
        targetUserId,
      });
      return res.status(200).send(new ServerResponse(true, result));
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }

  @HandleExceptions()
  public static async getMeetingToken(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const teamId = req.user?.team_id;
    const meetingId = req.params.id;
    if (!userId || !teamId) {
      return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    }
    if (!isValidUuid(meetingId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid meeting ID"));
    }

    const { clientInstanceId } = (req.body || {}) as { clientInstanceId?: unknown };

    try {
      const tokenPayload = await MeetingsService.getMeetingToken(meetingId, teamId, {
        id: userId,
        clientInstanceId: typeof clientInstanceId === "string" ? clientInstanceId : null,
        name: req.user?.name,
        email: req.user?.email,
      });
      return res.status(200).send(new ServerResponse(true, tokenPayload));
    } catch (error) {
      return MeetingsController.handleServiceError(res, error);
    }
  }
}
