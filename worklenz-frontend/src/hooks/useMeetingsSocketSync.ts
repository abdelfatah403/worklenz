import { useEffect } from 'react';
import { useSocket } from '@/socket/socketContext';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { meetingsApi } from '@/api/meetings/meetings.api.service';

const MEETING_SOCKET_EVENTS = [
  'meetings:created',
  'meetings:updated',
  'meetings:deleted',
  'meetings:expired',
  'meetings:join-request',
  'meetings:join-response',
] as const;

export const useMeetingsSocketSync = (): void => {
  const { socket, connected } = useSocket();
  const dispatch = useAppDispatch();

  useEffect(() => {
    if (!socket) return;

    const handleMeetingEvent = () => {
      dispatch(
        meetingsApi.util.invalidateTags(['Meetings', 'MeetingDetail', 'MeetingRequests'])
      );
    };

    MEETING_SOCKET_EVENTS.forEach(eventName => {
      socket.on(eventName, handleMeetingEvent);
    });

    return () => {
      MEETING_SOCKET_EVENTS.forEach(eventName => {
        socket.removeListener(eventName, handleMeetingEvent);
      });
    };
  }, [socket, connected, dispatch]);
};
