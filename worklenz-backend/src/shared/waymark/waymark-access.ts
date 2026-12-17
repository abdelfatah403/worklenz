import { NextFunction, Request, Response } from "express";

import db from "../../config/db";
import { IWorkLenzRequest } from "../../interfaces/worklenz-request";
import { ServerResponse } from "../../models/server-response";

/**
 * Who may use the Waymark tab: only the team members an Owner or Admin listed in `waymark_access`.
 * Being the Owner or an Admin does not give access to the boards by itself; it only lets you edit the list.
 */
export async function hasWaymarkAccess(
  user: { team_id?: string; team_member_id?: string } | undefined
): Promise<boolean> {
  if (!user?.team_id || !user.team_member_id) return false;
  const result = await db.query(
    "SELECT 1 FROM waymark_access WHERE team_member_id = $1 AND team_id = $2",
    [user.team_member_id, user.team_id]
  );
  return (result.rowCount ?? 0) > 0;
}

export function canManageWaymarkAccess(user: { owner?: boolean; is_admin?: boolean } | undefined): boolean {
  return user?.owner === true || user?.is_admin === true;
}

/** Route guard: the caller must be on the Waymark access list. */
export async function requireWaymarkAccess(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (await hasWaymarkAccess((req as IWorkLenzRequest).user)) {
      next();
      return;
    }
    res.status(403).send(new ServerResponse(false, null, "You do not have access to Waymark."));
  } catch (error) {
    next(error);
  }
}
