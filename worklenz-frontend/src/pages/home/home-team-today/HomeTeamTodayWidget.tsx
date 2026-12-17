import React from 'react';
import dayjs from 'dayjs';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useGetHomeTeamTodayQuery } from '@/api/home-page/home-page.api.service';
import CustomAvatar from '@/components/CustomAvatar';
import { useAuthService } from '@/hooks/useAuth';
import { Button } from '@/shared/antd-imports';
import type { IHomeTeammate } from '@/types/home/home-page.types';
import { isTeamLeadRole, ROLE_NAMES } from '@/types/roles/role.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { getSessionRoleName } from '@/utils/role-permissions.utils';
import { HomeWidgetCard, WidgetEmpty, WidgetError, WidgetLoading } from '../home-widgets/HomeWidgetCard';
import { formatDay, formatSecondsAsHM, HOME_TIME_ZONE } from '../home-widgets/homeDates';
import { useOpenHomeTask } from '../home-widgets/useOpenHomeTask';
import { WIDGET_DATA_ATTRIBUTE } from '../home-widgets/widgetInteraction';

const MY_TEAM_PATH = '/worklenz/home/my-team';
/** Other people's timers send no event here, so the list asks again now and then. */
const REFRESH_MS = 60_000;

/**
 * The user's teammates today: who is working on what, who is behind and who is off. The server
 * leaves out timers and late tasks for people whose work the user may not see.
 */
const HomeTeamTodayWidget: React.FC = () => {
  const { t } = useTranslation('home');
  const navigate = useNavigate();
  const role = getSessionRoleName(useAuthService().getCurrentSession());
  // Members have no My Team page, so don't point them at it.
  const canViewTeam = role === ROLE_NAMES.OWNER || role === ROLE_NAMES.ADMIN || isTeamLeadRole(role);
  const { data, isError, refetch } = useGetHomeTeamTodayQuery(
    { time_zone: HOME_TIME_ZONE },
    { refetchOnMountOrArgChange: 30, pollingInterval: REFRESH_MS }
  );
  const people = data?.body;

  return (
    <HomeWidgetCard
      title={t('teamToday.title', { defaultValue: 'Team today' })}
      extra={
        canViewTeam && (
          <Button type="link" size="small" onClick={() => navigate(MY_TEAM_PATH)}>
            {t('teamToday.viewTeam', { defaultValue: 'My team' })}
          </Button>
        )
      }
    >
      {!data && !isError && <WidgetLoading shape="people" />}
      {!data && isError && <WidgetError onRetry={refetch} />}
      {people?.length === 0 && (
        <WidgetEmpty text={t('teamToday.empty', { defaultValue: 'No one else works with you on a project yet.' })} />
      )}
      {people && people.length > 0 && (
        <ul className="home-list home-people" {...{ [WIDGET_DATA_ATTRIBUTE]: '' }}>
          {people.map(person => (
            <TeammateRow key={person.team_member_id} person={person} />
          ))}
        </ul>
      )}
    </HomeWidgetCard>
  );
};

const TeammateRow: React.FC<{ person: IHomeTeammate }> = ({ person }) => {
  const { t } = useTranslation('home');
  const openTask = useOpenHomeTask();
  const { timer, off_until: offUntil, late, due_today: dueToday } = person;

  const renderDoing = () => {
    if (timer) {
      return (
        <button type="button" onClick={() => openTask(timer.task_id, timer.project_id)}>
          {decodeHtmlEntities(timer.task_name)}
        </button>
      );
    }
    if (offUntil) {
      const back = dayjs(offUntil).add(1, 'day').format('YYYY-MM-DD');
      return t('teamToday.back', { defaultValue: 'Back {{day}}', day: formatDay(back) });
    }
    if (dueToday > 0) return t('teamToday.due', { defaultValue: '{{count}} tasks due today', count: dueToday });
    return t('teamToday.nothingDue', { defaultValue: 'Nothing due today' });
  };

  const renderState = () => {
    if (timer) {
      const seconds = Math.max(0, dayjs().diff(timer.started_at, 'second'));
      return <b className="home-people__live">{formatSecondsAsHM(seconds)}</b>;
    }
    if (offUntil) return t('teamToday.timeOff', { defaultValue: 'Time off' });
    if (late) return <b className="is-late">{t('projectsWidget.late', { defaultValue: '{{number}} late', number: late })}</b>;
    return null;
  };

  return (
    <li>
      <CustomAvatar avatarName={person.name} avatarUrl={person.avatar_url ?? undefined} size={34} />
      <div className="home-people__main">
        <b>{person.name}</b>
        <span>{renderDoing()}</span>
      </div>
      <span className="home-people__state">{renderState()}</span>
    </li>
  );
};

export default HomeTeamTodayWidget;
