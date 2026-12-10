import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";

import { ServerResponse } from "../models/server-response";
import HandleExceptions from "../decorators/handle-exceptions";
import WorklenzControllerBase from "./worklenz-controller-base";
import {
  AssignmentOutcome,
  listProjectTeamLeads,
  listTeamLeadProjects,
  setProjectTeamLeads,
  setTeamLeadProjects,
} from "../services/team-lead-assignment-service";

const respondWithOutcome = (res: IWorkLenzResponse, outcome: AssignmentOutcome): IWorkLenzResponse => {
  if (outcome === "ok") return res.status(200).send(new ServerResponse(true, null));
  if (outcome === "not_found") return res.status(404).send(new ServerResponse(false, null, "Not found"));
  return res
    .status(400)
    .send(new ServerResponse(false, null, "The selection contains an item that cannot be assigned."));
};

/**
 * Assigning Team Leads to projects, scoped to the caller's team. Access is enforced by the router: owner/admin
 * everywhere, plus members holding can_assign_project_team_leads on the project routes of projects they can access.
 */
export default class TeamLeadAssignmentController extends WorklenzControllerBase {
  @HandleExceptions()
  public static async getProjectTeamLeads(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const data = await listProjectTeamLeads(req.params.id, req.user?.team_id as string);
    if (!data) return res.status(404).send(new ServerResponse(false, null, "Project not found"));
    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async updateProjectTeamLeads(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const outcome = await setProjectTeamLeads(
      req.params.id,
      req.user?.team_id as string,
      req.user?.id as string,
      req.body?.team_member_ids
    );
    return respondWithOutcome(res, outcome);
  }

  @HandleExceptions()
  public static async getTeamLeadProjects(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const data = await listTeamLeadProjects(req.params.id, req.user?.team_id as string);
    if (!data) return res.status(404).send(new ServerResponse(false, null, "Team Lead not found"));
    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async updateTeamLeadProjects(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const outcome = await setTeamLeadProjects(
      req.params.id,
      req.user?.team_id as string,
      req.user?.id as string,
      req.body?.project_ids
    );
    return respondWithOutcome(res, outcome);
  }
}
