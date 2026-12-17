import HomeCalendar from '../../../components/calendars/homeCalendar/HomeCalendar';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useEffect, useState } from 'react';
import { setHomeTasksConfig } from '@/features/home-page/home-page.slice';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import dayjs from 'dayjs';
import { useAuthService } from '@/hooks/useAuth';
import '../home-overview.css';
import '../my-tasks/my-tasks.css';
import TimeOffCalendar, { EditableTimeOffEntry } from '@/components/schedule/task-timeline/TimeOffCalendar';

const CalendarView = () => {
  const dispatch = useAppDispatch();
  const { homeTasksConfig } = useAppSelector(state => state.homePageReducer);
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const currentSession = useAuthService().getCurrentSession();
  const [isTimeOffModalVisible, setIsTimeOffModalVisible] = useState(false);
  const [editingTimeOffEntry, setEditingTimeOffEntry] = useState<EditableTimeOffEntry | null>(null);

  useEffect(() => {
    if (!homeTasksConfig.selected_date) {
      dispatch(
        setHomeTasksConfig({
          ...homeTasksConfig,
          selected_date: dayjs(),
        })
      );
    }
  }, [homeTasksConfig.selected_date, dispatch]);

  return (
    <div className={`home-page hcal-page${themeMode === 'dark' ? ' home-page--dark' : ''}`}>
      <HomeCalendar
        onTimeOffClick={entry => {
          setEditingTimeOffEntry(entry);
          setIsTimeOffModalVisible(true);
        }}
        onAddTimeOff={() => {
          setEditingTimeOffEntry(null);
          setIsTimeOffModalVisible(true);
        }}
      />

      <TimeOffCalendar
        members={[
          {
            id: currentSession?.team_member_id || '',
            name: currentSession?.name || '',
            email: currentSession?.email,
          },
        ].filter(member => !!member.id)}
        visible={isTimeOffModalVisible}
        onClose={() => {
          setIsTimeOffModalVisible(false);
          setEditingTimeOffEntry(null);
        }}
        preselectedMemberId={currentSession?.team_member_id || null}
        initialEditingEntry={editingTimeOffEntry}
        dateRange={[
          (homeTasksConfig.selected_date || dayjs()).startOf('month').format('YYYY-MM-DD'),
          (homeTasksConfig.selected_date || dayjs()).endOf('month').format('YYYY-MM-DD'),
        ]}
        showEntriesTable={true}
      />
    </div>
  );
};

export default CalendarView;
