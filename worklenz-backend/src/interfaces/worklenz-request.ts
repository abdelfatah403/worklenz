import { Request, Express } from "express";
import { IPassportSession } from "./passport-session";
import { IProjectAccess } from "../shared/project-access.types";
import { IMcpAuth } from "../mcp/types";

export interface IMemberScope {
  memberIds: string[];
}
export interface IProjectFileMeta {
  extension: string;
  cleanFileName: string;
}

export interface IReportScope {
  /** API-key requests may read every team in the instance. */
  allTeams: true;
}

export interface IWorkLenzRequest extends Request {
  user?: IPassportSession;
  /** Set only by the Worklenz Report API-key middleware (server-to-server access). */
  reportScope?: IReportScope;
  /** Set only for requests authenticated with an MCP bearer token. */
  mcpAuth?: IMcpAuth;
  memberScope?: IMemberScope;
  file?: Express.Multer.File;
  projectFileMeta?: IProjectFileMeta;
  /** Per-request cache for getProjectAccessForRequest (keyed by project id). */
  projectAccessCache?: Map<string, IProjectAccess>;
  /**
   * Set for guests on Planner routes who lack "View all projects".
   * Team-wide Planner responses must omit every other project.
   */
  plannerVisibleProjectIds?: string[];
  /**
   * "View as": the real (Owner/Admin) user while `user` is the member being viewed as
   * (middlewares/view-as-middleware.ts). Undefined outside View as.
   */
  viewAsActor?: IPassportSession;
}
