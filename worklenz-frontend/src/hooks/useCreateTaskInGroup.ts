import { useCallback, useState } from 'react';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import { useAuthService } from '@/hooks/useAuth';
import { IssueType } from '@/types/project/softwareIssue.types';
import { assignTaskToMember } from '@/utils/assign-task-to-member';
import {
  UNMAPPED_PHASE_ID,
  useTaskListMode,
} from '@/features/task-management/task-list-mode-context';

const MAX_NAME_LENGTH = 250;
const RESPONSE_TIMEOUT_MS = 5000;

interface CreateTaskParams {
  name: string;
  projectId: string;
  groupType: string;
  /** The group's status, priority, phase or team member id. */
  groupValue: string;
  /** Software projects only. */
  issueType?: IssueType;
  /** Phase (sprint) for a task created in a group that isn't one. */
  phaseId?: string;
  onCreated?: (task: any) => void;
  /** The server answered, or didn't within a few seconds. */
  onSettled?: () => void;
}

/** Creates a task in a task list group with just a name (the "Add task" inputs). */
const useCreateTaskInGroup = () => {
  const { socket, connected } = useSocket();
  const listMode = useTaskListMode();
  const currentSession = useAuthService().getCurrentSession();
  const [creatingTask, setCreatingTask] = useState(false);

  const createTask = useCallback(
    ({ name, projectId, groupType, groupValue, issueType, phaseId, onCreated, onSettled }: CreateTaskParams) => {
      if (creatingTask || !currentSession) return;
      const taskName = name.trim().substring(0, MAX_NAME_LENGTH);
      if (!taskName) return;
      if (!socket || !connected) {
        console.warn('Socket not connected, unable to create task');
        return;
      }

      const body: any = {
        name: taskName,
        project_id: projectId,
        reporter_id: currentSession.id,
        team_id: currentSession.team_id,
      };
      if (issueType) body.issue_type = issueType;

      // Map grouping type to the field name the backend expects
      switch (groupType) {
        case 'status':
          body.status_id = groupValue;
          break;
        case 'priority':
          body.priority_id = groupValue;
          break;
        case 'phase':
          body.phase_id = groupValue;
          break;
        case 'assignee':
          // Assigned after creation (quick-create does not accept assignees)
          break;
        default:
          body[groupType] = groupValue;
          break;
      }

      if (phaseId && !body.phase_id) body.phase_id = phaseId;

      // Backlog tab: keep newly created issues unassigned to a sprint
      if (listMode === 'backlog' && !body.phase_id) body.phase_id = UNMAPPED_PHASE_ID;

      setCreatingTask(true);
      socket.emit(SocketEvents.QUICK_TASK.toString(), JSON.stringify(body));

      const responseTimeout = setTimeout(() => {
        console.warn('Task creation socket response timeout');
        setCreatingTask(false);
        onSettled?.();
      }, RESPONSE_TIMEOUT_MS);

      socket.once(SocketEvents.QUICK_TASK.toString(), (task: any) => {
        clearTimeout(responseTimeout);
        setCreatingTask(false);

        if (task?.id) {
          if (groupType === 'assignee') {
            assignTaskToMember({
              socket,
              taskId: task.id,
              projectId,
              teamMemberId: groupValue,
              reporterId: currentSession.id,
              teamId: currentSession.team_id,
            });
          }
          // The global socket handler (useTaskSocketHandlers) adds the task to the list
          onCreated?.(task);
        } else if (task?.error) {
          console.error('Error creating task:', task.message);
        } else {
          console.warn('Task creation returned null or invalid response');
        }
        onSettled?.();
      });
    },
    [creatingTask, currentSession, socket, connected, listMode]
  );

  return { createTask, creatingTask };
};

export default useCreateTaskInGroup;
