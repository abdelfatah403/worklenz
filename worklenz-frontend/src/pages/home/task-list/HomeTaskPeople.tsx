import React from 'react';
import AssigneeSelector from '@/components/AssigneeSelector';
import AvatarGroup from '@/components/AvatarGroup';
import type { IMyTask } from '@/types/home/my-tasks.types';

const AVATAR_SIZE = 26;
const MAX_AVATARS = 3;

/** The server sends these too, but the shared assignee type doesn't list them. */
type Assignee = NonNullable<IMyTask['assignees']>[number] & { avatar_url?: string; color_code?: string };

interface Person {
  team_member_id?: string | null;
  name?: string;
  avatar_url?: string | null;
  color_code?: string;
}

/** The avatars of a task's assignees or reporters. */
export const HomeTaskAvatars: React.FC<{ people: Person[]; isDarkMode: boolean }> = ({ people, isDarkMode }) => (
  <AvatarGroup
    members={people.map(({ team_member_id, name, avatar_url, color_code }) => ({
      team_member_id: team_member_id ?? undefined,
      name,
      avatar_url: avatar_url ?? undefined,
      color_code,
    }))}
    maxCount={MAX_AVATARS}
    size={AVATAR_SIZE}
    isDarkMode={isDarkMode}
  />
);

interface HomeTaskPeopleProps {
  task: IMyTask;
  isDarkMode: boolean;
  /** Shows a button to choose someone when nobody has the task. */
  canAssign: boolean;
}

/** Who a task is assigned to. */
export const HomeTaskPeople: React.FC<HomeTaskPeopleProps> = ({ task, isDarkMode, canAssign }) => {
  const people = (task.assignees ?? []) as Assignee[];
  if (people.length > 0) return <HomeTaskAvatars people={people} isDarkMode={isDarkMode} />;
  if (!canAssign) return null;
  return (
    <AssigneeSelector
      task={task}
      groupId={null}
      isDarkMode={isDarkMode}
      projectIdOverride={task.project_id}
      teamId={task.team_id}
      hideInviteFooter
    />
  );
};
