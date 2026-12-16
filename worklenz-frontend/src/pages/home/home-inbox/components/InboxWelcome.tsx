import React from 'react';
import { useTranslation } from 'react-i18next';
import { Folder, User, Users } from 'lucide-react';
import { useAppSelector } from '@/hooks/useAppSelector';
import type { NewChatMode } from './NewChatModal';

interface InboxWelcomeProps {
  userName?: string;
  onStart: (mode: NewChatMode) => void;
}

/** Shown until a chat is opened: a greeting and the ways to start one. */
const InboxWelcome: React.FC<InboxWelcomeProps> = ({ userName, onStart }) => {
  const { t } = useTranslation('home-inbox');
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const firstName = (userName || '').trim().split(/\s+/)[0];

  const actions: { mode: NewChatMode; icon: React.ReactNode; title: string; text: string }[] = [
    {
      mode: 'people',
      icon: <User size={22} strokeWidth={1.75} aria-hidden />,
      title: t('welcome.person', { defaultValue: 'Message a teammate' }),
      text: t('welcome.personText', { defaultValue: 'A private chat between the two of you' }),
    },
    {
      mode: 'group',
      icon: <Users size={22} strokeWidth={1.75} aria-hidden />,
      title: t('welcome.group', { defaultValue: 'Create a group' }),
      text: t('welcome.groupText', { defaultValue: 'Bring several teammates into one chat' }),
    },
    {
      mode: 'project',
      icon: <Folder size={22} strokeWidth={1.75} aria-hidden />,
      title: t('welcome.project', { defaultValue: 'Open a project chat' }),
      text: t('welcome.projectText', { defaultValue: 'Talk with everyone on a project' }),
    },
  ];

  return (
    // The thread's class brings its wallpaper and colours
    <div className={`wl-welcome chat-thread theme-${themeMode}`}>
      <div className="wl-welcome__content">
        <div className="wl-welcome__art" aria-hidden>
          <span className="wl-welcome__bubble">
            <i style={{ width: 120 }} />
            <i style={{ width: 76 }} />
          </span>
          <span className="wl-welcome__bubble wl-welcome__bubble--mine">
            <i style={{ width: 104 }} />
          </span>
          <span className="wl-welcome__bubble wl-welcome__bubble--emoji">👋</span>
        </div>
        <div className="wl-welcome__text">
          <h2>
            {firstName
              ? t('welcome.title', {
                  defaultValue: 'Hi {{name}}, who do you want to talk to?',
                  name: firstName,
                })
              : t('welcome.titleNoName', { defaultValue: 'Who do you want to talk to?' })}
          </h2>
          <p>
            {t('welcome.hint', { defaultValue: 'Pick a chat from the list, or start a new one.' })}
          </p>
        </div>
        <div className="wl-welcome__actions">
          {actions.map(({ mode, icon, title, text }) => (
            <button key={mode} type="button" onClick={() => onStart(mode)}>
              {icon}
              <strong>{title}</strong>
              <span>{text}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};

export default InboxWelcome;
