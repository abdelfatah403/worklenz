import db from "../config/db";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import HandleExceptions from "../decorators/handle-exceptions";
import WorklenzControllerBase from "./worklenz-controller-base";
import { canManageWaymarkAccess, hasWaymarkAccess } from "../shared/waymark/waymark-access";
import { WAYMARK_ID_RE } from "../shared/waymark/waymark-board";

const MAX_ACCESS_MEMBERS = 500;

/** The list of people who may use the Waymark tab. Everyone may ask about themselves; the Owner and Admins edit the list. */
export default class WaymarkAccessController extends WorklenzControllerBase {
  @HandleExceptions()
  public static async me(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const canManage = canManageWaymarkAccess(req.user);
    const body: Record<string, unknown> = {
      allowed: await hasWaymarkAccess(req.user),
      can_manage: canManage,
    };
    if (canManage) {
      const result = await db.query(
        `SELECT tm.id, u.name, u.email
           FROM waymark_access wa
           JOIN team_members tm ON tm.id = wa.team_member_id
           JOIN users u ON u.id = tm.user_id
          WHERE wa.team_id = $1
          ORDER BY u.name`,
        [req.user?.team_id]
      );
      body.members = result.rows;
    }
    return res.status(200).send(new ServerResponse(true, body));
  }

  @HandleExceptions()
  public static async update(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    if (!canManageWaymarkAccess(req.user)) {
      return res.status(403).send(new ServerResponse(false, null, "Only an Owner or Admin can change who uses Waymark."));
    }
    const ids: unknown = req.body?.team_member_ids;
    if (!Array.isArray(ids) || ids.length > MAX_ACCESS_MEMBERS || !ids.every(id => typeof id === "string" && WAYMARK_ID_RE.test(id))) {
      return res.status(400).send(new ServerResponse(false, null, "Send team_member_ids as a list of member IDs."));
    }
    const teamId = req.user?.team_id;
    const memberIds = [...new Set(ids as string[])];

    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      // Only members of this team can be listed.
      const valid = await client.query(
        "SELECT id FROM team_members WHERE team_id = $1 AND id = ANY($2::uuid[]) AND active IS TRUE",
        [teamId, memberIds]
      );
      const validIds = valid.rows.map((row: { id: string }) => row.id);
      await client.query(
        "DELETE FROM waymark_access WHERE team_id = $1 AND NOT (team_member_id = ANY($2::uuid[]))",
        [teamId, validIds]
      );
      await client.query(
        `INSERT INTO waymark_access (team_member_id, team_id, granted_by)
         SELECT m, $1, $3 FROM UNNEST($2::uuid[]) AS m
         ON CONFLICT (team_member_id) DO NOTHING`,
        [teamId, validIds, req.user?.id]
      );
      await client.query("COMMIT");
      return res.status(200).send(new ServerResponse(true, { team_member_ids: validIds }));
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
