import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import HandleExceptions from "../decorators/handle-exceptions";
import WorklenzControllerBase from "./worklenz-controller-base";
import { MeetingServiceError } from "../services/meetings/meetings.service";
import ScheduledMeetingsService from "../services/meetings/scheduled-meetings.service";
import { ScheduleInputError } from "../services/meetings/scheduled-meeting-rules";

/** Meetings planned for later: schedule, edit, cancel, answer, start; listed for the page and calendar. */
export default class ScheduledMeetingsController extends WorklenzControllerBase {
  private static fail(res: IWorkLenzResponse, error: unknown): IWorkLenzResponse {
    if (error instanceof ScheduleInputError) {
      return res.status(400).send(new ServerResponse(false, { code: error.code }, error.message));
    }
    if (error instanceof MeetingServiceError) {
      return res.status(error.statusCode).send(new ServerResponse(false, { code: error.code }, error.message));
    }
    throw error;
  }

  private static who(req: IWorkLenzRequest): { userId: string; teamId: string } | null {
    const userId = req.user?.id;
    const teamId = req.user?.team_id;
    return userId && teamId ? { userId, teamId } : null;
  }

  @HandleExceptions()
  public static async list(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const me = this.who(req);
    if (!me) return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    const from = typeof req.query.from === "string" ? new Date(req.query.from) : null;
    const to = typeof req.query.to === "string" ? new Date(req.query.to) : null;
    const range =
      from && to && !Number.isNaN(from.getTime()) && !Number.isNaN(to.getTime()) && to > from &&
      to.getTime() - from.getTime() <= 400 * 86400000
        ? { from, to }
        : undefined;
    const meetings = await ScheduledMeetingsService.list(me.teamId, me.userId, range);
    return res.status(200).send(new ServerResponse(true, meetings));
  }

  @HandleExceptions()
  public static async create(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const me = this.who(req);
    if (!me) return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    try {
      const meeting = await ScheduledMeetingsService.create(me.teamId, me.userId, req.body);
      return res.status(200).send(new ServerResponse(true, meeting));
    } catch (error) {
      return this.fail(res, error);
    }
  }

  @HandleExceptions()
  public static async update(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const me = this.who(req);
    if (!me) return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    try {
      const meeting = await ScheduledMeetingsService.update(req.params.id, me.teamId, me.userId, req.body);
      return res.status(200).send(new ServerResponse(true, meeting));
    } catch (error) {
      return this.fail(res, error);
    }
  }

  @HandleExceptions()
  public static async cancel(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const me = this.who(req);
    if (!me) return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    try {
      await ScheduledMeetingsService.cancel(req.params.id, me.userId);
      return res.status(200).send(new ServerResponse(true, null));
    } catch (error) {
      return this.fail(res, error);
    }
  }

  @HandleExceptions()
  public static async respond(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const me = this.who(req);
    if (!me) return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    const response = req.body?.response;
    if (response !== "going" && response !== "not_going") {
      return res.status(400).send(new ServerResponse(false, null, "Invalid response"));
    }
    try {
      const meeting = await ScheduledMeetingsService.respond(req.params.id, me.userId, response);
      return res.status(200).send(new ServerResponse(true, meeting));
    } catch (error) {
      return this.fail(res, error);
    }
  }

  @HandleExceptions()
  public static async start(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const me = this.who(req);
    if (!me) return res.status(401).send(new ServerResponse(false, null, "Unauthorized"));
    try {
      const room = await ScheduledMeetingsService.start(req.params.id, me.teamId, me.userId);
      return res.status(200).send(new ServerResponse(true, room));
    } catch (error) {
      return this.fail(res, error);
    }
  }
}
