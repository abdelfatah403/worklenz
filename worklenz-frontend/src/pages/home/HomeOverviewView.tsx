import { useCallback, useEffect, useState } from 'react';
import GreetingWithTime from './GreetingWithTime';
import TasksList from '@/pages/home/task-list/TasksList';
import HomeStatCards from './home-stat-cards/HomeStatCards';
import HomeNeedsYouWidget from './home-needs-you/HomeNeedsYouWidget';
import HomeNextUpWidget from './home-next-up/HomeNextUpWidget';
import HomeProjectsWidget from './home-projects/HomeProjectsWidget';
import HomeTeamTodayWidget from './home-team-today/HomeTeamTodayWidget';
import HomeTimeWidget from './home-time/HomeTimeWidget';
import HomeTodoWidget from './home-todo-widget/HomeTodoWidget';
import HomeWaitingWidget from './home-waiting/HomeWaitingWidget';
import HomeWeekWidget from './home-week/HomeWeekWidget';
import { AddWidgetButton } from './home-widgets/AddWidgetButton';
import { HomeHeaderSection } from './home-widgets/HomeHeaderSection';
import { HomeWidgetBoard } from './home-widgets/HomeWidgetBoard';
import { HomeWidgetDnd } from './home-widgets/HomeWidgetDnd';
import { useHomePeriodMenuItems } from './home-widgets/useHomePeriodMenuItems';
import { useHomePreferencesSync } from './home-layout/useHomePreferencesSync';
import {
  addSection,
  HOME_GREETING_ID,
  HOME_STATS_ID,
  isHeaderVisible,
  isHomeHeaderId,
  removeSection,
  type HomeHeaderId,
  type HomeLayout,
  type HomeSectionId,
  type HomeWidgetId,
} from './home-layout/homeLayout';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useTimerInitialization } from '@/hooks/useTimerInitialization';
import {
  selectHomeLayout,
  setHomeLayout,
  type HomePeriod,
} from '@/features/home-page/homePreferences.slice';
import { useMediaQuery } from 'react-responsive';
import HomeAssistant from './home-assistant/HomeAssistant';
import './home-overview.css';

export type { HomePeriod };

const DESKTOP_MIN_WIDTH = 1024;
/** How long a freshly added widget stays highlighted. */
const JUST_ADDED_HIGHLIGHT_MS = 2000;

const HomeOverviewView: React.FC = () => {
  const dispatch = useAppDispatch();
  const isDesktop = useMediaQuery({ query: `(min-width: ${DESKTOP_MIN_WIDTH}px)` });
  const isReady = useHomePreferencesSync();
  const selections = useAppSelector(state => state.homePreferencesReducer.selections);
  // The saved layout, or the live preview of one while a draft is being previewed.
  const layout = useAppSelector(selectHomeLayout);
  const [justAddedId, setJustAddedId] = useState<HomeWidgetId | null>(null);
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const periodMenuItems = useHomePeriodMenuItems();

  // Seeds redux with any timer already running elsewhere, same as project view — without this the
  // timer buttons would show "not started" until a socket event arrives.
  useTimerInitialization();

  const period = selections.period;

  // Moving, adding and removing widgets on the page are saved straight away, like the period choice.
  const handleLayoutChange = useCallback((next: HomeLayout) => dispatch(setHomeLayout(next)), [dispatch]);

  const handleAddSection = useCallback(
    (id: HomeSectionId) => {
      handleLayoutChange(addSection(layout, id));
      // The header sections have no box to highlight; they simply appear at the top.
      if (!isHomeHeaderId(id)) setJustAddedId(id);
    },
    [handleLayoutChange, layout]
  );

  const handleRemoveHeader = useCallback(
    (id: HomeHeaderId) => handleLayoutChange(removeSection(layout, id)),
    [handleLayoutChange, layout]
  );

  useEffect(() => {
    if (!justAddedId) return;
    const timer = setTimeout(() => setJustAddedId(null), JUST_ADDED_HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [justAddedId]);

  const renderWidgetContent = (id: HomeWidgetId) => {
    switch (id) {
      case 'assistant':
        return <HomeAssistant />;
      case 'week':
        return <HomeWeekWidget />;
      case 'next-up':
        return <HomeNextUpWidget />;
      case 'priorities':
        return <TasksList />;
      case 'projects':
        return <HomeProjectsWidget />;
      case 'needs-you':
        return <HomeNeedsYouWidget />;
      case 'time':
        return <HomeTimeWidget />;
      case 'todo':
        return <HomeTodoWidget />;
      case 'team-today':
        return <HomeTeamTodayWidget />;
      case 'waiting':
        return <HomeWaitingWidget />;
    }
  };

  return (
    <div className={`home-page${themeMode === 'dark' ? ' home-page--dark' : ''}`}>
      {/* One drag context for the whole page, so a widget can be dragged out of the "Add widget"
          menu in the toolbar onto the board below it. It renders no element of its own. */}
      <HomeWidgetDnd
        layout={layout}
        isEnabled={isDesktop}
        onLayoutChange={handleLayoutChange}
        onWidgetAdded={setJustAddedId}
      >
        <header className="home-header">
          {isHeaderVisible(layout, HOME_GREETING_ID) && (
            <HomeHeaderSection id={HOME_GREETING_ID} onRemove={handleRemoveHeader}>
              <GreetingWithTime />
            </HomeHeaderSection>
          )}
          {isHeaderVisible(layout, HOME_STATS_ID) && (
            <HomeHeaderSection id={HOME_STATS_ID} onRemove={handleRemoveHeader} menuItems={periodMenuItems}>
              <HomeStatCards period={period} />
            </HomeHeaderSection>
          )}
          <div className="home-header__add">
            <AddWidgetButton layout={layout} onAdd={handleAddSection} isDragEnabled={isDesktop} />
          </div>
        </header>

        {/* Nothing below renders until the saved layout and pins are loaded (a synchronous read
            today), so the page never flashes the default layout or fires a request with the
            wrong tab. */}
        {isReady && (
          <HomeWidgetBoard
            layout={layout}
            isDesktop={isDesktop}
            onLayoutChange={handleLayoutChange}
            renderWidget={renderWidgetContent}
            justAddedId={justAddedId}
            onAddSection={handleAddSection}
          />
        )}
      </HomeWidgetDnd>
    </div>
  );
};

export default HomeOverviewView;
