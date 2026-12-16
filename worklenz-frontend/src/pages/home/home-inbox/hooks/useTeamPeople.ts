import { useEffect, useState } from 'react';
import { teamChatsApiService } from '@/api/team-chats/team-chats.api.service';
import { ITeamChatPerson } from '@/types/home/team-chat.types';

/** Teammates the user can chat with. Fetched each time `enabled` turns on, so the list is current. */
export const useTeamPeople = (enabled: boolean) => {
  const [people, setPeople] = useState<ITeamChatPerson[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let isCurrent = true;
    setLoading(true);
    teamChatsApiService
      .getPeople()
      .then(res => {
        if (isCurrent && res.done) setPeople(res.body || []);
      })
      .catch(() => {})
      .finally(() => {
        if (isCurrent) setLoading(false);
      });
    return () => {
      isCurrent = false;
    };
  }, [enabled]);

  return { people, loading };
};
