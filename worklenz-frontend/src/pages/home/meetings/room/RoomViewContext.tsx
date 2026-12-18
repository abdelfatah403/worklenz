import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDataChannel, useLocalParticipant, useRoomContext } from '@livekit/components-react';
import { RemoteParticipant, RoomEvent, type Participant } from 'livekit-client';

import { Modal, notification } from '@/shared/antd-imports';
import { parseParticipantMetadata } from './participantInfo';

/**
 * Messages the room sends over LiveKit's data channel. Spotlight, ask-unmute and lower-hand only
 * count when they come from the host; hands and reactions come from anyone (about themselves).
 */
const TOPIC = 'worklenz.room';
export const REACTIONS = ['👍', '❤️', '😂', '🎉', '👏', '😮'] as const;
const REACTION_MS = 4000;

type RoomSignal =
  | { type: 'spotlight'; identity: string | null }
  | { type: 'ask-unmute' }
  | { type: 'hand'; up: boolean; at: number }
  | { type: 'lower-hand'; identity: string }
  | { type: 'react'; emoji: string };

export interface FloatingReaction {
  id: number;
  identity: string;
  emoji: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

interface RoomView {
  meetingId: string;
  isAdmin: boolean;
  /** Who this person pinned for themselves (wins over the host's spotlight). */
  localPin: string | null;
  /** Who the host put in the spotlight for everyone. */
  spotlight: string | null;
  /** The tile shown big: the local pin, else the host's spotlight. */
  focus: string | null;
  togglePin: (identity: string) => void;
  setSpotlightForAll: (identity: string | null) => void;
  /** People this person silenced on their own screen only. */
  silenced: Set<string>;
  toggleSilenced: (participant: Participant) => void;
  askToUnmute: (participant: Participant) => void;
  /** Raised hands: identity → when it went up. */
  hands: Map<string, number>;
  /** Identities with a hand up, first raised first. */
  handOrder: string[];
  myHandUp: boolean;
  toggleMyHand: () => void;
  lowerHand: (participant: Participant) => void;
  reactions: FloatingReaction[];
  react: (emoji: string) => void;
  modal: ReturnType<typeof Modal.useModal>[0];
}

const RoomViewContext = createContext<RoomView | null>(null);

export const useRoomView = (): RoomView => {
  const value = useContext(RoomViewContext);
  if (!value) throw new Error('useRoomView must be used inside <RoomViewProvider>');
  return value;
};

/** Pins, spotlight, hands, reactions, local mutes and "please unmute". Lives inside <LiveKitRoom>. */
export const RoomViewProvider: React.FC<{ meetingId: string; isAdmin: boolean; children: React.ReactNode }> = ({
  meetingId,
  isAdmin,
  children,
}) => {
  const { t } = useTranslation('meetings');
  const room = useRoomContext();
  const { localParticipant } = useLocalParticipant();
  const [modal, modalHolder] = Modal.useModal();
  const [localPin, setLocalPin] = useState<string | null>(null);
  const [spotlight, setSpotlight] = useState<string | null>(null);
  const [silenced, setSilenced] = useState<Set<string>>(new Set());
  const [hands, setHands] = useState<Map<string, number>>(new Map());
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const reactionId = useRef(0);

  const setHand = useCallback((identity: string, at: number | null) => {
    setHands(prev => {
      if (at === null ? !prev.has(identity) : prev.get(identity) === at) return prev;
      const next = new Map(prev);
      if (at === null) next.delete(identity);
      else next.set(identity, at);
      return next;
    });
  }, []);

  const showReaction = useCallback((identity: string, emoji: string) => {
    const id = ++reactionId.current;
    setReactions(prev => [...prev.slice(-30), { id, identity, emoji }]);
    window.setTimeout(() => setReactions(prev => prev.filter(r => r.id !== id)), REACTION_MS);
  }, []);

  const { send } = useDataChannel(TOPIC, msg => {
    let signal: RoomSignal;
    try {
      signal = JSON.parse(decoder.decode(msg.payload)) as RoomSignal;
    } catch {
      return;
    }
    const from = msg.from;
    if (!from) return;
    const fromHost = !!parseParticipantMetadata(from).isAdmin;

    if (signal.type === 'hand') {
      setHand(from.identity, signal.up ? Number(signal.at) || Date.now() : null);
      return;
    }
    if (signal.type === 'react') {
      if ((REACTIONS as readonly string[]).includes(signal.emoji)) showReaction(from.identity, signal.emoji);
      return;
    }
    // Everything below steers other people, so only the host may send it.
    if (!fromHost) return;
    if (signal.type === 'spotlight') {
      setSpotlight(signal.identity);
    } else if (signal.type === 'lower-hand') {
      setHand(signal.identity, null);
      if (signal.identity === localParticipant.identity) {
        notification.info({ message: t('hostLoweredYourHand'), placement: 'top', duration: 4 });
      }
    } else if (signal.type === 'ask-unmute') {
      const key = `ask-unmute-${Date.now()}`;
      notification.info({
        key,
        message: t('askedToUnmute'),
        placement: 'top',
        duration: 10,
        btn: (
          <button
            type="button"
            className="room-notice-btn"
            onClick={() => {
              void localParticipant.setMicrophoneEnabled(true);
              notification.destroy(key);
            }}
          >
            {t('unmuteMic')}
          </button>
        ),
      });
    }
  });

  const signal = useCallback(
    (payload: RoomSignal, destinationIdentities?: string[]) =>
      send(encoder.encode(JSON.stringify(payload)), { reliable: true, destinationIdentities }),
    [send]
  );

  const myHandAt = hands.get(localParticipant.identity) ?? null;

  // Someone who joins later learns the host's spotlight and who already has a hand up.
  useEffect(() => {
    const onJoin = (participant: RemoteParticipant) => {
      if (isAdmin && spotlight) void signal({ type: 'spotlight', identity: spotlight }, [participant.identity]);
      if (myHandAt) void signal({ type: 'hand', up: true, at: myHandAt }, [participant.identity]);
    };
    room.on(RoomEvent.ParticipantConnected, onJoin);
    return () => {
      room.off(RoomEvent.ParticipantConnected, onJoin);
    };
  }, [isAdmin, myHandAt, room, signal, spotlight]);

  // Someone who leaves stops being in focus and takes their hand down.
  useEffect(() => {
    const onLeave = (participant: RemoteParticipant) => {
      setLocalPin(prev => (prev === participant.identity ? null : prev));
      setSpotlight(prev => (prev === participant.identity ? null : prev));
      setHand(participant.identity, null);
    };
    room.on(RoomEvent.ParticipantDisconnected, onLeave);
    return () => {
      room.off(RoomEvent.ParticipantDisconnected, onLeave);
    };
  }, [room, setHand]);

  const handOrder = useMemo(
    () => [...hands.entries()].sort((a, b) => a[1] - b[1]).map(([identity]) => identity),
    [hands]
  );

  const value = useMemo<RoomView>(
    () => ({
      meetingId,
      isAdmin,
      localPin,
      spotlight,
      focus: localPin ?? spotlight,
      togglePin: identity => setLocalPin(prev => (prev === identity ? null : identity)),
      setSpotlightForAll: identity => {
        setSpotlight(identity);
        void signal({ type: 'spotlight', identity });
      },
      silenced,
      toggleSilenced: participant => {
        if (!(participant instanceof RemoteParticipant)) return;
        setSilenced(prev => {
          const next = new Set(prev);
          if (next.has(participant.identity)) {
            next.delete(participant.identity);
            participant.setVolume(1);
          } else {
            next.add(participant.identity);
            participant.setVolume(0);
          }
          return next;
        });
      },
      askToUnmute: participant => void signal({ type: 'ask-unmute' }, [participant.identity]),
      hands,
      handOrder,
      myHandUp: myHandAt !== null,
      toggleMyHand: () => {
        const at = myHandAt === null ? Date.now() : null;
        setHand(localParticipant.identity, at);
        void signal({ type: 'hand', up: at !== null, at: at ?? 0 });
      },
      lowerHand: participant => {
        setHand(participant.identity, null);
        // Everyone hears it, so every screen takes the hand down.
        void signal({ type: 'lower-hand', identity: participant.identity });
      },
      reactions,
      react: emoji => {
        showReaction(localParticipant.identity, emoji);
        void signal({ type: 'react', emoji });
      },
      modal,
    }),
    [handOrder, hands, isAdmin, localParticipant.identity, localPin, meetingId, modal, myHandAt, reactions, setHand, showReaction, signal, silenced, spotlight]
  );

  return (
    <RoomViewContext.Provider value={value}>
      {modalHolder}
      {children}
    </RoomViewContext.Provider>
  );
};
