import React from 'react';
import { AlarmClock, Folder, MessageCircle, SquareCheck, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Switch } from '@/shared/antd-imports';
import type {
  NotificationChannel,
  NotificationKind,
  NotificationPreferences,
} from '@/types/settings/notifications.types';
import './notification-kinds.css';

interface Row {
  kind: NotificationKind;
  title: string;
  hint?: string;
  /** Some kinds are never sent by email. */
  hasEmail?: boolean;
}

interface NotificationKindsProps {
  preferences: NotificationPreferences;
  /** Email as a whole is on. */
  isEmailOn: boolean;
  disabled: boolean;
  onChange: (kind: NotificationKind, channel: NotificationChannel, isEnabled: boolean) => void;
}

/** Every kind of notification, by what it is about, with a switch for the app and one for email. */
export const NotificationKinds: React.FC<NotificationKindsProps> = ({ preferences, isEmailOn, disabled, onChange }) => {
  const { t } = useTranslation('settings/notifications');
  const appLabel = t('kinds.inApp', { defaultValue: 'In the app' });
  const emailLabel = t('channelEmail', { defaultValue: 'Email' });

  const sections: { key: string; icon: LucideIcon; title: string; rows: Row[] }[] = [
    {
      key: 'chats',
      icon: MessageCircle,
      title: t('kinds.chats', { defaultValue: 'Chats' }),
      rows: [
        {
          kind: 'chatMentions',
          title: t('kinds.chatMentions', { defaultValue: 'Mentions' }),
          hint: t('kinds.chatMentionsHint', { defaultValue: 'Someone mentions you in any chat, even a muted one' }),
        },
        { kind: 'chatDirect', title: t('kinds.chatDirect', { defaultValue: 'Personal messages' }) },
        { kind: 'chatGroup', title: t('kinds.chatGroup', { defaultValue: 'Group messages' }) },
        {
          kind: 'chatProject',
          title: t('kinds.chatProject', { defaultValue: "Messages in projects I'm in" }),
          hint: t('kinds.chatProjectHint', { defaultValue: 'When off, you still hear about mentions' }),
        },
      ],
    },
    {
      key: 'tasks',
      icon: SquareCheck,
      title: t('kinds.tasks', { defaultValue: 'Tasks' }),
      rows: [
        {
          kind: 'taskAssigned',
          title: t('kinds.taskAssigned', { defaultValue: 'Assigned to me' }),
          hint: t('kinds.taskAssignedHint', { defaultValue: 'Someone gives you a task, or takes you off it' }),
          hasEmail: true,
        },
        {
          kind: 'taskComments',
          title: t('kinds.taskComments', { defaultValue: 'Comments on my tasks' }),
          hint: t('kinds.taskCommentsHint', { defaultValue: "Tasks you're assigned to or a reporter on" }),
          hasEmail: true,
        },
        { kind: 'taskMentions', title: t('kinds.taskMentions', { defaultValue: 'Mentions in comments' }), hasEmail: true },
        {
          kind: 'taskStatus',
          title: t('kinds.taskStatus', { defaultValue: 'Status changes' }),
          hint: t('kinds.taskStatusHint', { defaultValue: "Emails are only for tasks you're a reporter on" }),
          hasEmail: true,
        },
        { kind: 'taskReporter', title: t('kinds.taskReporter', { defaultValue: 'Added as a reporter' }), hasEmail: true },
        {
          kind: 'taskDeadlines',
          title: t('kinds.taskDeadlines', { defaultValue: 'Deadlines' }),
          hint: t('kinds.taskDeadlinesHint', { defaultValue: 'Coming up, due today or late' }),
          hasEmail: true,
        },
      ],
    },
    {
      key: 'projects',
      icon: Folder,
      title: t('kinds.projects', { defaultValue: 'Projects' }),
      rows: [
        {
          kind: 'projectMembership',
          title: t('kinds.projectMembership', { defaultValue: 'Added to or removed from a project' }),
        },
        { kind: 'documentMentions', title: t('kinds.documentMentions', { defaultValue: 'Mentions in documents' }), hasEmail: true },
        {
          kind: 'clientActivity',
          title: t('kinds.clientActivity', { defaultValue: 'Client activity' }),
          hint: t('kinds.clientActivityHint', { defaultValue: 'Comments, approvals and requests from clients' }),
        },
      ],
    },
    {
      key: 'reminders',
      icon: AlarmClock,
      title: t('kinds.reminders', { defaultValue: 'Meetings and reminders' }),
      rows: [
        {
          kind: 'meetings',
          title: t('kinds.meetings', { defaultValue: 'Meetings' }),
          hint: t('kinds.meetingsHint', { defaultValue: 'Invitations, changes and reminders' }),
          hasEmail: true,
        },
        { kind: 'todoReminders', title: t('kinds.todoReminders', { defaultValue: 'My to-do reminders' }), hasEmail: true },
        {
          kind: 'nudges',
          title: t('kinds.nudges', { defaultValue: 'Nudges' }),
          hint: t('kinds.nudgesHint', { defaultValue: 'Someone reminds you about a task they wait for' }),
        },
      ],
    },
  ];

  const renderSwitch = ({ kind, title }: Row, channel: NotificationChannel) => {
    const isBlocked = channel === 'email' && !isEmailOn;
    return (
      <span className="notif-kinds__cell" data-label={channel === 'app' ? appLabel : emailLabel}>
        <Switch
          size="small"
          aria-label={`${title}: ${channel === 'app' ? appLabel : emailLabel}`}
          // Only what was switched off is stored.
          checked={!isBlocked && preferences[kind]?.[channel] !== false}
          disabled={disabled || isBlocked}
          onChange={isEnabled => onChange(kind, channel, isEnabled)}
        />
      </span>
    );
  };

  return (
    <>
      {sections.map(({ key, icon: Icon, title, rows }) => (
        <section key={key} className={`notif-kinds is-${key}`}>
          <header>
            <h3>
              <i aria-hidden>
                <Icon size={17} />
              </i>
              {title}
            </h3>
            <span>{appLabel}</span>
            <span>{emailLabel}</span>
          </header>
          {rows.map(row => (
            <div key={row.kind} className="notif-kinds__row">
              <div>
                {row.title}
                {row.hint && <p>{row.hint}</p>}
              </div>
              {renderSwitch(row, 'app')}
              {row.hasEmail ? (
                renderSwitch(row, 'email')
              ) : (
                <span className="notif-kinds__cell is-none" aria-hidden>
                  –
                </span>
              )}
            </div>
          ))}
        </section>
      ))}
    </>
  );
};
