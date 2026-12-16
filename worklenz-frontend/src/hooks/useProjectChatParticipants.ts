import { useCallback, useEffect, useState } from 'react';

import { projectCommentsApiService } from '@/api/projects/comments/project-comments.api.service';
import { IProjectChatParticipant } from '@/types/project/projectComments.types';
import logger from '@/utils/errorLogger';

interface UseProjectChatParticipantsResult {
  participants: IProjectChatParticipant[];
  isLoading: boolean;
  refresh: () => Promise<void>;
}

/** The people taking part in a project's chat, for the "@" mention list and the "who is in this chat" list. */
export const useProjectChatParticipants = (
  projectId: string | null | undefined
): UseProjectChatParticipantsResult => {
  const [participants, setParticipants] = useState<IProjectChatParticipant[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const load = useCallback(
    async (isCurrent: () => boolean = () => true) => {
      if (!projectId) {
        setParticipants([]);
        return;
      }
      setIsLoading(true);
      try {
        const response = await projectCommentsApiService.getChatParticipants(projectId);
        if (isCurrent()) setParticipants(response.body ?? []);
      } catch (error) {
        logger.error('Failed to load the project chat participants', error);
        if (isCurrent()) setParticipants([]);
      } finally {
        if (isCurrent()) setIsLoading(false);
      }
    },
    [projectId]
  );

  useEffect(() => {
    let isCurrent = true;
    void load(() => isCurrent);
    return () => {
      isCurrent = false;
    };
  }, [load]);

  const refresh = useCallback(() => load(), [load]);

  return { participants, isLoading, refresh };
};
