import { IPassportSession } from "../interfaces/passport-session";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { AUDIT_EVENT_TYPE } from "../shared/audit-log-constants";
import { IViewAsSessionState, logViewAsEvent } from "../shared/view-as";
import { actorFromSessionUser, logAuditEvent } from "./audit-log.service";

/**
 * Start / end of a "View as" session (shared/view-as.ts): stored in the admin's server-side session,
 * logged in the server logs and recorded in the workspace Audit Log (Access category).
 */

const recordAudit = (
  actor: IPassportSession,
  eventType: typeof AUDIT_EVENT_TYPE.VIEW_AS_STARTED.id | typeof AUDIT_EVENT_TYPE.VIEW_AS_ENDED.id,
  targetLabel: string,
  description: string
): void => {
  if (!actor.organization_id) return;
  logAuditEvent({
    organizationId: actor.organization_id,
    teamId: actor.team_id || null,
    actor: actorFromSessionUser(actor),
    eventType,
    description,
    newValue: targetLabel,
  });
};

export const startViewAsSession = (
  req: IWorkLenzRequest,
  actor: IPassportSession,
  target: IPassportSession,
  teamMemberId: string
): IViewAsSessionState => {
  const state: IViewAsSessionState = {
    teamMemberId,
    teamId: actor.team_id as string,
    actorUserId: actor.id as string,
    startedAt: new Date().toISOString(),
  };
  if (req.session) req.session.viewAs = state;

  logViewAsEvent("start", {
    actorUserId: actor.id,
    actorName: actor.name ?? null,
    targetUserId: target.id,
    targetTeamMemberId: teamMemberId,
    teamId: state.teamId,
    startedAt: state.startedAt,
  });
  const targetLabel = target.name || target.email || teamMemberId;
  recordAudit(actor, AUDIT_EVENT_TYPE.VIEW_AS_STARTED.id, targetLabel, `Started viewing Worklenz as ${targetLabel} (read-only)`);
  return state;
};

/** Removes the View as state from the session (idempotent) and records the end. */
export const endViewAsSession = (
  req: IWorkLenzRequest,
  actor: IPassportSession | undefined,
  state: IViewAsSessionState | undefined,
  reason: string,
  targetLabel?: string | null
): void => {
  if (req.session) delete req.session.viewAs;
  if (!state) return;

  logViewAsEvent("end", {
    actorUserId: actor?.id ?? state.actorUserId,
    actorName: actor?.name ?? null,
    targetTeamMemberId: state.teamMemberId,
    teamId: state.teamId,
    startedAt: state.startedAt,
    reason,
  });
  if (actor && actor.team_id === state.teamId) {
    const label = targetLabel || state.teamMemberId;
    recordAudit(actor, AUDIT_EVENT_TYPE.VIEW_AS_ENDED.id, label, `Stopped viewing Worklenz as ${label} (${reason})`);
  }
};
