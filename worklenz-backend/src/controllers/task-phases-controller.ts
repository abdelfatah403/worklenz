import {IWorkLenzRequest} from "../interfaces/worklenz-request";
import {IWorkLenzResponse} from "../interfaces/worklenz-response";

import db from "../config/db";
import {ServerResponse} from "../models/server-response";
import WorklenzControllerBase from "./worklenz-controller-base";
import HandleExceptions from "../decorators/handle-exceptions";
import {TASK_STATUS_COLOR_ALPHA} from "../shared/constants";
import {IO} from "../shared/io";
import {isValidUuid} from "../shared/validation-helpers";
import {buildPhaseVisibilityFilter, resolvePhaseVisibility} from "../shared/phase-visibility";
import {SocketEvents} from "../socket.io/events";
import {buildPhaseOwnerIdSql, PHASE_ASSIGNEES_ORDER_SQL} from "../shared/phase-owner";
import {
  completeSprintRecord,
  getSprintLengthDays,
  startSprintRecord,
  tryStartNextSprintAfterCompletion,
} from "../shared/sprint-lifecycle";

export default class TaskPhasesController extends WorklenzControllerBase {
  private static readonly DEFAULT_PHASE_COLOR = "#fbc84c";
  private static readonly SPRINT_GOAL_MAX_LENGTH = 500;
  private static readonly PHASE_RETURNING_COLUMNS =
    "id, name, color_code, start_date, end_date, sprint_status, sprint_goal, sort_index";

  /**
   * The assignee columns of a phase payload for the `project_phases` row aliased `phaseAlias`:
   * `default_assignee_ids`, `default_assignees` (each with `is_owner`, the owner first) and
   * `owner_team_member_id`. Phases that only have the legacy single `default_assignee_id` (no row in
   * `project_phase_assignees`) list that person, never as an owner.
   */
  private static buildPhaseAssigneeColumnsSql(phaseAlias: string): string {
    return `
        COALESCE(
          (
            SELECT ARRAY_AGG(ppa.team_member_id ORDER BY ${PHASE_ASSIGNEES_ORDER_SQL})
            FROM project_phase_assignees ppa
            WHERE ppa.phase_id = ${phaseAlias}.id
          ),
          CASE WHEN ${phaseAlias}.default_assignee_id IS NOT NULL THEN ARRAY[${phaseAlias}.default_assignee_id] ELSE ARRAY[]::UUID[] END
        ) AS default_assignee_ids,
        COALESCE(
          (
            SELECT JSON_AGG(
              JSON_BUILD_OBJECT(
                'id', ppa.team_member_id,
                'name', COALESCE(tmiv.name, ''),
                'avatar_url', tmiv.avatar_url,
                'is_owner', ppa.is_owner
              )
              ORDER BY ${PHASE_ASSIGNEES_ORDER_SQL}
            )
            FROM project_phase_assignees ppa
            LEFT JOIN team_member_info_view tmiv ON tmiv.team_member_id = ppa.team_member_id
            WHERE ppa.phase_id = ${phaseAlias}.id
          ),
          CASE
            WHEN ${phaseAlias}.default_assignee_id IS NOT NULL THEN (
              SELECT JSON_BUILD_ARRAY(
                JSON_BUILD_OBJECT(
                  'id', ${phaseAlias}.default_assignee_id,
                  'name', COALESCE(tmiv.name, ''),
                  'avatar_url', tmiv.avatar_url,
                  'is_owner', FALSE
                )
              )
              FROM team_member_info_view tmiv
              WHERE tmiv.team_member_id = ${phaseAlias}.default_assignee_id
              LIMIT 1
            )
            ELSE '[]'::JSON
          END
        ) AS default_assignees,
        ${buildPhaseOwnerIdSql(`${phaseAlias}.id`)} AS owner_team_member_id`;
  }

  /** RETURNING list shared by the phase assignee and phase owner updates. */
  private static readonly PHASE_ASSIGNEES_RETURNING_SQL = `
          project_phases.id,
          project_phases.name,
          project_phases.color_code,
          project_phases.default_assignee_id,
          (SELECT tmiv.name
             FROM team_member_info_view tmiv
            WHERE tmiv.team_member_id = project_phases.default_assignee_id
            LIMIT 1) AS default_assignee_name,
          (SELECT tmiv.avatar_url
             FROM team_member_info_view tmiv
            WHERE tmiv.team_member_id = project_phases.default_assignee_id
            LIMIT 1) AS default_assignee_avatar_url,
          ${TaskPhasesController.buildPhaseAssigneeColumnsSql("project_phases")}`;

  /** Normalizes an optional sprint goal: trimmed text, or null when empty. */
  private static parseSprintGoal(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }

  @HandleExceptions()
  public static async create(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    if (!req.query.id)
      return res.status(400).send(new ServerResponse(false, null, "Invalid request"));

    // Use custom name if provided, otherwise use default naming pattern
    const phaseName = req.body.name?.trim() || 
      `Untitled Phase (${(await db.query("SELECT COUNT(*) FROM project_phases WHERE project_id = $1", [req.query.id])).rows[0].count + 1})`;

    const sprintGoal = this.parseSprintGoal(req.body.sprint_goal);
    if (sprintGoal && sprintGoal.length > this.SPRINT_GOAL_MAX_LENGTH) {
      return res.status(400).send(new ServerResponse(false, null, "Sprint goal is too long"));
    }

    const q = `
        INSERT INTO project_phases (name, color_code, project_id, sort_index, start_date, end_date, sprint_status, sprint_goal)
        VALUES (
                $1,
                $2,
                $3,
                (SELECT COUNT(*) FROM project_phases WHERE project_id = $3) + 1,
                $4::TIMESTAMPTZ,
                $5::TIMESTAMPTZ,
                COALESCE(NULLIF($6::TEXT, ''), 'planned'),
                $7)
        RETURNING ${this.PHASE_RETURNING_COLUMNS};
    `;

    req.body.color_code = this.DEFAULT_PHASE_COLOR;

    const sprintStatus =
      req.body.sprint_status === "active" || req.body.sprint_status === "completed"
        ? req.body.sprint_status
        : "planned";

    const result = await db.query(q, [
      phaseName,
      req.body.color_code,
      req.query.id,
      req.body.start_date || null,
      req.body.end_date || null,
      sprintStatus,
      sprintGoal,
    ]);
    const [data] = result.rows;

    // Return the stored color with alpha appended — same as the GET endpoint —
    // so the modal and the task list always show the same color for a new phase.
    data.color_code = data.color_code + TASK_STATUS_COLOR_ALPHA;

    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async get(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    // Members only see phases where they have tasks; Team Leads those where they or their team do.
    // Phase-only assignees (not project members) see exactly the phases they are assigned to.
    const visibility = await resolvePhaseVisibility(req.user, req.query.id as string);
    const visibilityFilter = buildPhaseVisibilityFilter(visibility, "pp.id", "$2");
    const visibilityClause = visibilityFilter.clause;

    const q = `
      SELECT
        pp.id,
        pp.name,
        pp.color_code,
        pp.default_assignee_id,
        pp.start_date,
        pp.end_date,
        pp.sprint_status,
        pp.sprint_goal,
        (SELECT COUNT(*) FROM task_phase WHERE phase_id = pp.id) AS usage,
        -- Issues moved into the active sprint after it started (scope change)
        CASE
          WHEN pp.sprint_status = 'active' AND pp.start_date IS NOT NULL THEN (
            SELECT COUNT(DISTINCT tp.task_id)
            FROM task_phase tp
            INNER JOIN tasks t ON t.id = tp.task_id AND t.archived IS FALSE
            WHERE tp.phase_id = pp.id
              AND EXISTS (
                SELECT 1
                FROM task_activity_logs tal
                WHERE tal.task_id = tp.task_id
                  AND tal.attribute_type = 'phase'
                  AND tal.new_value = pp.id::TEXT
                  AND tal.created_at > pp.start_date
              )
          )
          ELSE 0
        END::INT AS scope_added_count,
        sprint_metrics.issue_count,
        sprint_metrics.done_issue_count,
        sprint_metrics.total_points,
        sprint_metrics.done_points,
        sprint_metrics.blocked_issue_count,
        sprint_metrics.high_priority_open_count,
        (SELECT tmiv.name
           FROM team_member_info_view tmiv
          WHERE tmiv.team_member_id = pp.default_assignee_id
          LIMIT 1) AS default_assignee_name,
        (SELECT tmiv.avatar_url
           FROM team_member_info_view tmiv
          WHERE tmiv.team_member_id = pp.default_assignee_id
          LIMIT 1) AS default_assignee_avatar_url,
        ${this.buildPhaseAssigneeColumnsSql("pp").trimStart()}
      FROM project_phases pp
      -- Active sprint health metrics. "Blocked" is the status seeded for software projects;
      -- high priority means task_priorities.value >= 2 (High, Critical).
      LEFT JOIN LATERAL (
        SELECT
          COUNT(*)::INT AS issue_count,
          COUNT(*) FILTER (WHERE stsc.is_done IS TRUE)::INT AS done_issue_count,
          COALESCE(SUM(t.story_points), 0)::FLOAT AS total_points,
          COALESCE(SUM(t.story_points) FILTER (WHERE stsc.is_done IS TRUE), 0)::FLOAT AS done_points,
          COUNT(*) FILTER (WHERE LOWER(ts.name) = 'blocked')::INT AS blocked_issue_count,
          COUNT(*) FILTER (WHERE tpr.value >= 2 AND stsc.is_done IS NOT TRUE)::INT AS high_priority_open_count
        FROM task_phase tp
        INNER JOIN tasks t ON t.id = tp.task_id AND t.archived IS FALSE
        LEFT JOIN task_statuses ts ON ts.id = t.status_id
        LEFT JOIN sys_task_status_categories stsc ON stsc.id = ts.category_id
        LEFT JOIN task_priorities tpr ON tpr.id = t.priority_id
        WHERE tp.phase_id = pp.id
          AND pp.sprint_status = 'active'
      ) sprint_metrics ON TRUE
      WHERE pp.project_id = $1
        ${visibilityClause}
      ORDER BY
        CASE COALESCE(pp.sprint_status, 'planned')
          WHEN 'active' THEN 0
          WHEN 'planned' THEN 1
          WHEN 'completed' THEN 2
          ELSE 3
        END,
        pp.sort_index DESC;
    `;
    const params: unknown[] = [req.query.id];
    if (visibilityFilter.value) params.push(visibilityFilter.value);
    const result = await db.query(q, params);

    for (const phase of result.rows)
      phase.color_code = phase.color_code + TASK_STATUS_COLOR_ALPHA;

    return res.status(200).send(new ServerResponse(true, result.rows));
  }

  /**
   * People who can be assigned to a phase of the project: every active, non-guest member of the
   * project's team (Owners, Admins, Team Leads and Members), not only project members.
   * `is_project_member` tells the UI who would get phase-only access (they are not project members).
   */
  @HandleExceptions()
  public static async getAssigneeCandidates(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const projectId = req.query.id as string;
    if (!projectId || !isValidUuid(projectId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid request"));
    }

    const q = `
      SELECT tm.id,
             tmiv.name,
             tmiv.email,
             tmiv.avatar_url,
             r.name AS role_name,
             (tm.user_id IS NULL) AS pending_invitation,
             EXISTS (
               SELECT 1 FROM project_members pm
               WHERE pm.project_id = p.id
                 AND pm.team_member_id = tm.id
             ) AS is_project_member
      FROM projects p
      JOIN team_members tm ON tm.team_id = p.team_id
      LEFT JOIN roles r ON r.id = tm.role_id
      LEFT JOIN team_member_info_view tmiv ON tmiv.team_member_id = tm.id
      WHERE p.id = $1
        AND p.team_id = $2
        AND COALESCE(tm.active, FALSE) = TRUE
        AND COALESCE(tm.is_guest, FALSE) = FALSE
      ORDER BY LOWER(COALESCE(tmiv.name, tmiv.email, '')) ASC;
    `;
    const result = await db.query(q, [projectId, req.user?.team_id ?? null]);
    return res.status(200).send(new ServerResponse(true, result.rows));
  }

  @HandleExceptions()
  public static async updateDefaultAssignee(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const phaseId = req.params.id;
    const projectId = req.query.id as string;

    // Support both multi-assignee `default_assignee_ids: string[]` and legacy `default_assignee_id: string | null`
    let assigneeIds: string[] = [];
    if (Array.isArray(req.body.default_assignee_ids)) {
      const seen = new Set<string>();
      for (const rawId of req.body.default_assignee_ids) {
        if (typeof rawId !== "string" || !rawId.trim() || !isValidUuid(rawId.trim())) {
          return res.status(400).send(new ServerResponse(false, null, "Invalid phase assignee"));
        }
        const trimmed = rawId.trim();
        if (!seen.has(trimmed)) {
          seen.add(trimmed);
          assigneeIds.push(trimmed);
        }
      }
    } else {
      const defaultAssigneeId = typeof req.body.default_assignee_id === "string"
        ? req.body.default_assignee_id.trim() || null
        : req.body.default_assignee_id || null;

      if (defaultAssigneeId && !isValidUuid(defaultAssigneeId)) {
        return res.status(400).send(new ServerResponse(false, null, "Invalid phase assignee"));
      }
      if (defaultAssigneeId) {
        assigneeIds = [defaultAssigneeId];
      }
    }

    // Validate phase belongs to project and phase_assignees_enabled is ON
    const validateQ = `
      SELECT pp.id, p.team_id
      FROM project_phases pp
      JOIN projects p ON p.id = pp.project_id
      WHERE pp.id = $1
        AND pp.project_id = $2
        AND p.phase_assignees_enabled IS TRUE
      LIMIT 1;
    `;
    const validateRes = await db.query(validateQ, [phaseId, projectId]);
    if (validateRes.rows.length === 0) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid phase assignee"));
    }

    const teamId = validateRes.rows[0].team_id;

    // A phase can be assigned to any active, non-guest member of the project's team, not only to
    // project members: someone who is not a project member gets phase-only access (they see only
    // the phases they are assigned to). They are NOT added to the project members.
    // Someone already on the phase who no longer qualifies (deactivated, made a guest, removed
    // from the team) is dropped quietly instead of failing the whole save, so a stale name on the
    // phase can never block editing it. New ids must qualify.
    if (assigneeIds.length > 0) {
      const validMembersRes = await db.query(
        `SELECT tm.id AS team_member_id,
                (
                  COALESCE(tm.active, FALSE) = TRUE
                  AND COALESCE(tm.is_guest, FALSE) = FALSE
                ) AS is_eligible,
                EXISTS (
                  SELECT 1 FROM project_phase_assignees ppa
                  WHERE ppa.phase_id = $3 AND ppa.team_member_id = tm.id
                ) OR EXISTS (
                  SELECT 1 FROM project_phases pp
                  WHERE pp.id = $3 AND pp.default_assignee_id = tm.id
                ) AS is_current
         FROM team_members tm
         WHERE tm.team_id = $1
           AND tm.id = ANY($2::UUID[])`,
        [teamId, assigneeIds, phaseId]
      );
      const rows = validMembersRes.rows as Array<{
        team_member_id: string;
        is_eligible: boolean;
        is_current: boolean;
      }>;
      const byId = new Map(rows.map((row) => [row.team_member_id, row]));
      const kept: string[] = [];
      for (const id of assigneeIds) {
        const row = byId.get(id);
        if (row?.is_eligible) {
          kept.push(id);
        } else if (!row?.is_current) {
          // Unknown, from another team, a guest or inactive, and not already on the phase.
          return res.status(400).send(new ServerResponse(false, null, "Invalid phase assignee"));
        }
      }
      assigneeIds = kept;
    }

    const primaryAssigneeId = assigneeIds[0] || null;

    const client = await db.connect();
    try {
      await client.query("BEGIN");

      // Only the people taken off the phase are deleted: everyone who stays keeps their row, so the
      // phase owner (is_owner) and the order people were added in survive an edit of the list.
      // Taking the owner off the phase deletes their row, which clears the ownership (nobody is promoted).
      await client.query(
        `DELETE FROM project_phase_assignees
         WHERE phase_id = $1
           AND NOT (team_member_id = ANY($2::UUID[]));`,
        [phaseId, assigneeIds]
      );

      for (const memberId of assigneeIds) {
        await client.query(
          `INSERT INTO project_phase_assignees (phase_id, team_member_id)
           VALUES ($1, $2)
           ON CONFLICT (phase_id, team_member_id) DO NOTHING;`,
          [phaseId, memberId]
        );
      }

      const updateQ = `
        UPDATE project_phases
        SET default_assignee_id = $3
        WHERE id = $1
          AND project_id = $2
        RETURNING ${this.PHASE_ASSIGNEES_RETURNING_SQL};
      `;

      const result = await client.query(updateQ, [phaseId, projectId, primaryAssigneeId]);
      await client.query("COMMIT");

      const [data] = result.rows;
      if (!data) {
        return res.status(400).send(new ServerResponse(false, null, "Invalid phase assignee"));
      }

      if (data?.color_code) {
        data.color_code = data.color_code + TASK_STATUS_COLOR_ALPHA;
      }

      return res.status(200).send(new ServerResponse(true, data));
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Sets or clears the owner of a phase: `owner_team_member_id` is one of the phase's assignees, or
   * null to leave the phase without an owner. A phase has at most one owner; choosing another assignee
   * moves the ownership. `add_as_assignee: true` also accepts an eligible team member who is not on the
   * phase yet and adds them to it. Ownership is a label (no extra permission). Same permission as
   * editing the phase's assignees.
   */
  @HandleExceptions()
  public static async updateOwner(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const phaseId = req.params.id;
    const projectId = req.query.id as string;
    const invalid = () => res.status(400).send(new ServerResponse(false, null, "Invalid phase owner"));

    if (!isValidUuid(phaseId) || !projectId || !isValidUuid(projectId)) return invalid();
    if (!Object.prototype.hasOwnProperty.call(req.body ?? {}, "owner_team_member_id")) return invalid();

    const rawOwnerId: unknown = req.body.owner_team_member_id;
    let ownerId: string | null = null;
    if (rawOwnerId !== null && rawOwnerId !== "") {
      if (typeof rawOwnerId !== "string" || !isValidUuid(rawOwnerId.trim())) return invalid();
      ownerId = rawOwnerId.trim();
    }
    const addAsAssignee = req.body.add_as_assignee === true;

    const client = await db.connect();
    try {
      await client.query("BEGIN");

      // Locks the phase so two people choosing an owner at the same time cannot both win.
      const phaseRes = await client.query(
        `SELECT pp.id, pp.default_assignee_id, p.team_id
         FROM project_phases pp
         JOIN projects p ON p.id = pp.project_id
         WHERE pp.id = $1
           AND pp.project_id = $2
           AND p.phase_assignees_enabled IS TRUE
         FOR UPDATE OF pp;`,
        [phaseId, projectId]
      );
      const [phase] = phaseRes.rows as Array<{ id: string; default_assignee_id: string | null; team_id: string }>;
      if (!phase) {
        await client.query("ROLLBACK");
        return invalid();
      }

      if (ownerId) {
        // The owner is one of the phase's assignees (junction row, or the legacy single assignee of a
        // phase that has no junction row yet) and still an active, non-guest member of the team.
        // With add_as_assignee, an eligible person who is not on the phase yet is added to it and made
        // its owner in one step (Project Settings > Phase owners, for a phase without assignees).
        const assigneeRes = await client.query(
          `SELECT tm.id,
                  (
                    EXISTS (
                      SELECT 1 FROM project_phase_assignees ppa
                      WHERE ppa.phase_id = $1 AND ppa.team_member_id = tm.id
                    )
                    OR EXISTS (
                      SELECT 1 FROM project_phases pp
                      WHERE pp.id = $1 AND pp.default_assignee_id = tm.id
                    )
                  ) AS is_assignee
           FROM team_members tm
           WHERE tm.id = $2
             AND tm.team_id = $3
             AND COALESCE(tm.active, FALSE) = TRUE
             AND COALESCE(tm.is_guest, FALSE) = FALSE;`,
          [phaseId, ownerId, phase.team_id]
        );
        const [candidate] = assigneeRes.rows as Array<{ id: string; is_assignee: boolean }>;
        if (!candidate || (!candidate.is_assignee && !addAsAssignee)) {
          await client.query("ROLLBACK");
          return res.status(400).send(new ServerResponse(false, null, "The phase owner must be one of the phase assignees"));
        }
      }

      // The previous owner (if any) loses the flag first: the unique index allows one owner per phase.
      await client.query(
        `UPDATE project_phase_assignees
         SET is_owner = FALSE
         WHERE phase_id = $1
           AND is_owner IS TRUE
           AND team_member_id IS DISTINCT FROM $2::UUID;`,
        [phaseId, ownerId]
      );

      if (ownerId) {
        // Upsert: a phase that only has the legacy single assignee, or a person added through
        // add_as_assignee, gets its junction row here.
        await client.query(
          `INSERT INTO project_phase_assignees (phase_id, team_member_id, is_owner)
           VALUES ($1, $2, TRUE)
           ON CONFLICT (phase_id, team_member_id) DO UPDATE SET is_owner = TRUE;`,
          [phaseId, ownerId]
        );
      }

      // The legacy single assignee is only filled in when the phase has none (a first assignee added
      // through add_as_assignee); otherwise it is left alone, as is everything else about the phase.
      const result = await client.query(
        `UPDATE project_phases
         SET default_assignee_id = COALESCE(default_assignee_id, $3::UUID)
         WHERE id = $1
           AND project_id = $2
         RETURNING ${this.PHASE_ASSIGNEES_RETURNING_SQL};`,
        [phaseId, projectId, ownerId]
      );
      await client.query("COMMIT");

      const [data] = result.rows;
      if (!data) return invalid();
      if (data.color_code) data.color_code = data.color_code + TASK_STATUS_COLOR_ALPHA;

      return res.status(200).send(new ServerResponse(true, data));
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  @HandleExceptions()
  public static async update(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const hasOwn = (key: string) => Object.prototype.hasOwnProperty.call(req.body, key);
    const hasDates = hasOwn("start_date") || hasOwn("end_date");
    const hasGoal = hasOwn("sprint_goal");

    if (hasDates && req.body.start_date && req.body.end_date
      && new Date(req.body.end_date).getTime() < new Date(req.body.start_date).getTime()) {
      return res.status(400).send(new ServerResponse(false, null, "End date cannot be before start date"));
    }

    const sprintGoal = this.parseSprintGoal(req.body.sprint_goal);
    if (sprintGoal && sprintGoal.length > this.SPRINT_GOAL_MAX_LENGTH) {
      return res.status(400).send(new ServerResponse(false, null, "Sprint goal is too long"));
    }

    const q = `
      UPDATE project_phases
      SET name = COALESCE(NULLIF(TRIM($3), ''), name),
          start_date = CASE WHEN $4::BOOLEAN THEN $5::TIMESTAMPTZ ELSE start_date END,
          end_date = CASE WHEN $4::BOOLEAN THEN $6::TIMESTAMPTZ ELSE end_date END,
          sprint_goal = CASE WHEN $7::BOOLEAN THEN $8 ELSE sprint_goal END
      WHERE id = $1
        AND project_id = $2
      RETURNING ${this.PHASE_RETURNING_COLUMNS};
    `;

    const result = await db.query(q, [
      req.params.id,
      req.query.id,
      typeof req.body.name === "string" ? req.body.name : "",
      hasDates,
      req.body.start_date || null,
      req.body.end_date || null,
      hasGoal,
      sprintGoal,
    ]);
    const [data] = result.rows;

    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async updateColor(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    // Sanitize color code to ensure it matches the database constraint
    let colorCode = req.body.color_code || this.DEFAULT_PHASE_COLOR;
    
    // Extract only the hex color part (first 7 characters: #RRGGBB)
    // This removes any alpha channel or extra characters
    if (colorCode.startsWith('#')) {
      colorCode = colorCode.substring(0, 7);
    }
    
    // Validate the color format matches #RRGGBB or #RGB
    const hexColorRegex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
    
    if (!hexColorRegex.test(colorCode)) {
      // If invalid, use default color
      colorCode = this.DEFAULT_PHASE_COLOR;
    }
    
    // Convert to lowercase to ensure consistency
    colorCode = colorCode.toLowerCase();

    const q = `
      UPDATE project_phases SET color_code = $3 WHERE id = $1 AND project_id = $2 RETURNING id, name, color_code;
    `;

    const result = await db.query(q, [req.params.id, req.query.id, colorCode]);
    const [data] = result.rows;

    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async updateLabel(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const q = `
        UPDATE projects
        SET phase_label = $2
        WHERE id = $1;
    `;
    const result = await db.query(q, [req.params.id, req.body.name.trim()]);
    const [data] = result.rows;
    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async updateSprintSettings(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const autoArchive = req.body?.auto_archive_on_sprint_complete;
    const autoSchedule = req.body?.auto_start_complete_sprints;
    const isOptionalBoolean = (value: unknown) => value === undefined || typeof value === "boolean";
    if (!isOptionalBoolean(autoArchive) || !isOptionalBoolean(autoSchedule)
      || (autoArchive === undefined && autoSchedule === undefined)) {
      return res.status(400).send(new ServerResponse(
        false,
        null,
        "auto_archive_on_sprint_complete and auto_start_complete_sprints must be booleans"
      ));
    }

    const q = `
        UPDATE projects
        SET auto_archive_on_sprint_complete = COALESCE($2, auto_archive_on_sprint_complete),
            auto_start_complete_sprints = COALESCE($4, auto_start_complete_sprints)
        WHERE id = $1
          AND team_id = $3
          AND project_type = 'software'
        RETURNING id, auto_archive_on_sprint_complete, auto_start_complete_sprints;
    `;
    const result = await db.query(q, [
      req.params.id,
      autoArchive ?? null,
      req.user?.team_id,
      autoSchedule ?? null,
    ]);
    const [data] = result.rows;
    if (!data) {
      return res.status(404).send(new ServerResponse(false, null, "Software project not found"));
    }
    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async updateSortOrder (req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const body = {
      phases: req.body.phases.reverse(),
      project_id: req.body.project_id
    };

    const q = `SELECT handle_phase_sort_order($1);`;
    const result = await db.query(q, [JSON.stringify(body)]);
    const [data] = result.rows;

    // ST-5: Log phase reorder to audit trail
    await this.logPhaseReorder(req, body);

    return res.status(200).send(new ServerResponse(true, data));
  }

  private static async logPhaseReorder(req: IWorkLenzRequest, body: any): Promise<void> {
    try {
      const projectId = body.project_id;
      const userId = (req as any).user?.id;
      const teamId = (req as any).user?.team_id;

      if (!projectId || !userId || !teamId) {
        console.warn('ST-5: Missing required fields for phase reorder logging');
        return;
      }

      // Get old phase order before update (phases in body are already reversed for display)
      const oldOrderQuery = `
        SELECT json_agg(json_build_object(
          'id', id,
          'name', name,
          'sort_index', sort_index
        ) ORDER BY sort_index DESC) as phases
        FROM project_phases
        WHERE project_id = $1;
      `;
      const oldOrderResult = await db.query(oldOrderQuery, [projectId]);
      const oldPhases = oldOrderResult.rows[0]?.phases || [];

      // New phases are already in body.phases
      const newPhases = body.phases.map((p: any) => ({
        id: p.id,
        name: p.name,
        sort_index: p.sort_index
      }));

      // Get project name for better readability
      const projectNameQuery = `SELECT name FROM projects WHERE id = $1`;
      const projectNameResult = await db.query(projectNameQuery, [projectId]);
      const projectName = projectNameResult.rows[0]?.name || 'Unknown Project';

      // Get user name for the log
      const userNameQuery = `SELECT name FROM users WHERE id = $1`;
      const userNameResult = await db.query(userNameQuery, [userId]);
      const userName = userNameResult.rows[0]?.name || 'Unknown User';

      // Create audit log entry
      const auditLogQuery = `
        INSERT INTO project_logs (team_id, project_id, description, created_at)
        VALUES ($1, $2, $3, NOW());
      `;

      const description = JSON.stringify({
        action: 'PHASE_REORDER',
        user: userName,
        user_id: userId,
        project: projectName,
        timestamp: new Date().toISOString(),
        old_order: oldPhases,
        new_order: newPhases,
        change_summary: `Phases reordered by ${userName}`
      });

      await db.query(auditLogQuery, [teamId, projectId, description]);
      console.log(`[ST-5] Phase reorder logged for project ${projectId} by user ${userId}`);
    } catch (err) {
      console.error('[ST-5] Error logging phase reorder:', err);
      // Don't throw - logging failure shouldn't block the reorder operation
    }
  }

  @HandleExceptions()
  public static async startSprint(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    if (!req.query.id) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid request"));
    }

    const result = await startSprintRecord(req.query.id as string, req.params.id);
    if (!result.ok) {
      return res.status(400).send(new ServerResponse(false, null, result.error));
    }

    IO.emitToProjectRoom(req.query.id as string, SocketEvents.PROJECT_SPRINTS_UPDATED);
    const data = result.data;
    data.color_code = data.color_code + TASK_STATUS_COLOR_ALPHA;
    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async completeSprint(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    if (!req.query.id) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid request"));
    }

    const projectId = req.query.id as string;
    const phaseId = req.params.id;
    // destination: null/'backlog' → remove phase assignment; UUID → move to that planned sprint
    const destinationRaw = (req.body?.destination_phase_id ?? "backlog") as string;
    const destinationPhaseId =
      !destinationRaw || destinationRaw === "backlog" || destinationRaw === "Unmapped"
        ? null
        : destinationRaw;

    const result = await completeSprintRecord(projectId, phaseId, destinationPhaseId);
    if (!result.ok) {
      return res.status(400).send(new ServerResponse(false, null, result.error));
    }

    const {phase, archivedCount, movedCount, plannedLengthDays} = result.data;

    const startedSprint = await tryStartNextSprintAfterCompletion(
      projectId, destinationPhaseId, plannedLengthDays ?? getSprintLengthDays(phase)
    );
    if (startedSprint) startedSprint.color_code = startedSprint.color_code + TASK_STATUS_COLOR_ALPHA;

    IO.emitToProjectRoom(projectId, SocketEvents.PROJECT_SPRINTS_UPDATED);
    phase.color_code = phase.color_code + TASK_STATUS_COLOR_ALPHA;
    return res.status(200).send(
      new ServerResponse(true, {
        ...phase,
        archived_count: archivedCount,
        moved_count: movedCount,
        destination_phase_id: destinationPhaseId,
        started_sprint: startedSprint,
      })
    );
  }

  @HandleExceptions()
  public static async deleteById(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const q = `
      DELETE
      FROM project_phases
      WHERE id = $1
        AND project_id = $2
      RETURNING id
    `;
    const result = await db.query(q, [req.params.id, req.query.id]);
    return res.status(200).send(new ServerResponse(true, result.rows[0]));
  }
}
