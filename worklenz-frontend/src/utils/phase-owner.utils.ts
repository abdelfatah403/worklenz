import { ITaskPhase } from '@/types/tasks/taskPhase.types';

export interface IPhaseAssigneeView {
  id: string;
  name: string;
  avatar_url?: string;
  is_owner: boolean;
}

/** team_members.id of every owner of the phase (a phase can have several). They are all assignees. */
export const getPhaseOwnerIds = (phase: ITaskPhase | null | undefined): string[] => {
  if (!phase) return [];
  if (phase.owner_team_member_ids && phase.owner_team_member_ids.length > 0) {
    return phase.owner_team_member_ids;
  }
  if (phase.owner_team_member_id) return [phase.owner_team_member_id];
  return phase.default_assignees?.filter(assignee => assignee.is_owner).map(assignee => assignee.id) ?? [];
};

/** team_members.id of the phase's first owner, or null. */
export const getPhaseOwnerId = (phase: ITaskPhase | null | undefined): string | null =>
  getPhaseOwnerIds(phase)[0] ?? null;

/** The owners after `memberId` is switched on or off: added at the end, or taken out. */
export const toggleOwnerId = (ownerIds: string[], memberId: string): string[] =>
  ownerIds.includes(memberId) ? ownerIds.filter(id => id !== memberId) : [...ownerIds, memberId];

/** Ids of the phase's assignees (junction list, or the legacy single assignee). */
export const getPhaseAssigneeIds = (phase: ITaskPhase | null | undefined): string[] => {
  if (!phase) return [];
  if (phase.default_assignee_ids && phase.default_assignee_ids.length > 0) {
    return phase.default_assignee_ids;
  }
  return phase.default_assignee_id ? [phase.default_assignee_id] : [];
};

/** Moves the owners to the front and keeps everyone else (and the owners among themselves) in their order. */
export const sortOwnerFirst = <T extends { id: string }>(
  items: T[],
  ownerIds: string | string[] | null
): T[] => {
  const owners = new Set(Array.isArray(ownerIds) ? ownerIds : ownerIds ? [ownerIds] : []);
  if (owners.size === 0) return items;
  const first = items.filter(item => owners.has(item.id));
  if (first.length === 0) return items;
  return [...first, ...items.filter(item => !owners.has(item.id))];
};

/** The phase's assignees for display: owners first, each flagged with `is_owner`. */
export const getPhaseAssigneeViews = (phase: ITaskPhase | null | undefined): IPhaseAssigneeView[] => {
  if (!phase) return [];
  const ownerIds = getPhaseOwnerIds(phase);
  const owners = new Set(ownerIds);
  let views: IPhaseAssigneeView[] = [];
  if (phase.default_assignees && phase.default_assignees.length > 0) {
    views = phase.default_assignees.map(assignee => ({
      id: assignee.id,
      name: assignee.name || '',
      avatar_url: assignee.avatar_url || undefined,
      is_owner: owners.has(assignee.id),
    }));
  } else if (phase.default_assignee_id) {
    views = [
      {
        id: phase.default_assignee_id,
        name: phase.default_assignee_name || '',
        avatar_url: phase.default_assignee_avatar_url || undefined,
        is_owner: owners.has(phase.default_assignee_id),
      },
    ];
  }
  return sortOwnerFirst(views, ownerIds);
};
