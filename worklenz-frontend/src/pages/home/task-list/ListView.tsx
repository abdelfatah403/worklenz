import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useGetTaskStatsQuery } from '@/api/home-page/home-page.api.service';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { setHomeTasksConfig } from '@/features/home-page/home-page.slice';
import { selectHomeTabs, type HomeAssignedGroup } from '@/features/home-page/homePreferences.slice';
import { Dropdown } from '@/shared/antd-imports';
import PillToggle from '../PillToggle';
import { HOME_TIME_ZONE } from '../home-widgets/homeDates';
import { getHomeTabDefinition, getVisibleTabs, type HomePriorityTab } from '../home-layout/homeTabs';

interface ListViewProps {
  refetch: () => void;
  /** Counts cover every task in a tab, so they are left off while the list is filtered. */
  hasCounts: boolean;
  groups: { value: HomeAssignedGroup; label: string }[];
  groupBy: HomeAssignedGroup;
  onGroupByChange: (groupBy: HomeAssignedGroup) => void;
}

/** The tabs of the Priorities list: pills where there is room, one dropdown where there is not. */
const ListView = ({ refetch, hasCounts, groups, groupBy, onGroupByChange }: ListViewProps) => {
  const { t } = useTranslation('home');
  const dispatch = useAppDispatch();

  const { homeTasksConfig } = useAppSelector(state => state.homePageReducer);
  const tabs = useAppSelector(selectHomeTabs);
  const { data } = useGetTaskStatsQuery({ group_by: homeTasksConfig.tasks_group_by, time_zone: HOME_TIME_ZONE });
  const stats = data?.body;

  const counts: Partial<Record<HomePriorityTab, number>> =
    stats && hasCounts
      ? {
          All: stats.open,
          Today: stats.today,
          Overdue: stats.overdue,
          Upcoming: stats.upcoming,
          NoDueDate: stats.no_due_date,
        }
      : {};

  // Only the tabs the user has left switched on, in their chosen order (see the Customize dialog).
  const options = getVisibleTabs(tabs).map(id => {
    const { labelKey, labelDefault } = getHomeTabDefinition(id);
    const count = counts[id];
    return {
      value: id,
      name: t(labelKey, { defaultValue: labelDefault }),
      label: (
        <>
          {t(labelKey, { defaultValue: labelDefault })}
          {count ? <small className="home-tasks__count">{count}</small> : null}
        </>
      ),
    };
  });
  const current = (homeTasksConfig.current_tab as HomePriorityTab) || 'All';

  const handleChange = (tab: HomePriorityTab) => {
    dispatch(setHomeTasksConfig({ ...homeTasksConfig, current_tab: tab }));
    refetch();
  };

  return (
    <>
      <PillToggle<HomePriorityTab>
        variant="soft"
        className="home-tasks__pills"
        value={current}
        options={options}
        ariaLabel={t('tasks.tabsLabel', { defaultValue: 'Filter tasks' })}
        onChange={handleChange}
      />
      <Dropdown
        trigger={['click']}
        menu={{
          selectedKeys: [current, `group:${groupBy}`],
          items: [
            ...options.map(({ value, label }) => ({ key: value as string, label })),
            { type: 'divider' },
            ...groups.map(({ value, label }) => ({ key: `group:${value}`, label })),
          ],
          onClick: ({ key }) =>
            key.startsWith('group:')
              ? onGroupByChange(Number(key.slice('group:'.length)) as HomeAssignedGroup)
              : handleChange(key as HomePriorityTab),
        }}
      >
        <button type="button" className="home-tasks__select home-tasks__tab-select">
          {options.find(option => option.value === current)?.name}
          {groupBy !== 0 && (
            <span className="home-tasks__by-me">· {groups.find(({ value }) => value === groupBy)?.label}</span>
          )}
          <ChevronDown size={16} aria-hidden />
        </button>
      </Dropdown>
    </>
  );
};

export default ListView;
