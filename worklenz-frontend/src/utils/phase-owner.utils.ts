import { ITaskPhase } from '@/types/tasks/taskPhase.types';

export interface IPhaseAssigneeView {
  id: string;
  name: string;
  avatar_url?: string;
  is_owner: boolean;
}

/** team_members.id of the phase's owner, or null. The owner is always one of the phase's assignees. */
export const getPhaseOwnerId = (phase: ITaskPhase | null | undefined): string | null => {
  if (!phase) return null;
  if (phase.owner_team_member_id) return phase.owner_team_member_id;
  return phase.default_assignees?.find(assignee => assignee.is_owner)?.id ?? null;
};

/** Ids of the phase's assignees (junction list, or the legacy single assignee). */
export const getPhaseAssigneeIds = (phase: ITaskPhase | null | undefined): string[] => {
  if (!phase) return [];
  if (phase.default_assignee_ids && phase.default_assignee_ids.length > 0) {
    return phase.default_assignee_ids;
  }
  return phase.default_assignee_id ? [phase.default_assignee_id] : [];
};

/** Moves the owner to the front and keeps everyone else in their order. Nobody is made an owner here. */
export const sortOwnerFirst = <T extends { id: string }>(items: T[], ownerId: string | null): T[] => {
  if (!ownerId) return items;
  const owner = items.filter(item => item.id === ownerId);
  if (owner.length === 0) return items;
  return [...owner, ...items.filter(item => item.id !== ownerId)];
};

/** The phase's assignees for display: owner first, each flagged with `is_owner`. */
export const getPhaseAssigneeViews = (phase: ITaskPhase | null | undefined): IPhaseAssigneeView[] => {
  if (!phase) return [];
  const ownerId = getPhaseOwnerId(phase);
  let views: IPhaseAssigneeView[] = [];
  if (phase.default_assignees && phase.default_assignees.length > 0) {
    views = phase.default_assignees.map(assignee => ({
      id: assignee.id,
      name: assignee.name || '',
      avatar_url: assignee.avatar_url || undefined,
      is_owner: assignee.id === ownerId,
    }));
  } else if (phase.default_assignee_id) {
    views = [
      {
        id: phase.default_assignee_id,
        name: phase.default_assignee_name || '',
        avatar_url: phase.default_assignee_avatar_url || undefined,
        is_owner: phase.default_assignee_id === ownerId,
      },
    ];
  }
  return sortOwnerFirst(views, ownerId);
};
