import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Search } from 'lucide-react';

import { Checkbox, Popover, Skeleton, message } from '@/shared/antd-imports';
import Avatars from '@/components/avatars/avatars';
import AvatarGroup from '@/components/AvatarGroup';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import homePageApi from '@/api/home-page/home-page.api.service';
import { taskReportersApiService } from '@/api/tasks/task-reporters.api.service';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import type { InlineMember } from '@/types/teamMembers/inlineMember.types';
import type { IReporterCandidate, ITaskReporter } from '@/types/tasks/task-reporter.types';
import { applyTaskReporters } from './apply-task-reporters';
import './task-reporters.css';

interface TaskReportersPickerProps {
  taskId: string;
  reporters: ITaskReporter[];
  /** Shows who they are, without a way to change them. */
  disabled?: boolean;
  /** 'list': small avatars that open the picker themselves, like the assignees column. */
  variant?: 'panel' | 'list';
}

const toAvatars = (reporters: ITaskReporter[]) =>
  reporters.map(person => ({ ...person, avatar_url: person.avatar_url || undefined }));

/** The people who follow a task, and the picker that adds or removes them. */
export const TaskReportersPicker: React.FC<TaskReportersPickerProps> = ({
  taskId,
  reporters,
  disabled = false,
  variant = 'panel',
}) => {
  const { t } = useTranslation('task-list-table');
  const isDarkMode = useAppSelector(state => state.themeReducer.mode) === 'dark';
  const [isOpen, setIsOpen] = useState(false);
  const isList = variant === 'list';
  const members = toAvatars(reporters);

  const avatars = isList ? (
    <AvatarGroup members={members} maxCount={3} isDarkMode={isDarkMode} size={24} />
  ) : (
    <Avatars members={members as InlineMember[]} maxCount={6} />
  );
  if (disabled) return reporters.length ? avatars : <span className="task-reporters__none">-</span>;

  const addLabel = t('addReporters', { defaultValue: 'Add reporters' });
  const showPlus = !isList || !reporters.length;

  return (
    <span className="task-reporters" onClick={event => event.stopPropagation()}>
      {!isList && !!reporters.length && avatars}
      <Popover
        trigger="click"
        placement="bottomLeft"
        arrow={false}
        open={isOpen}
        onOpenChange={setIsOpen}
        destroyOnHidden
        styles={{ body: { padding: 8 } }}
        content={<ReporterList taskId={taskId} reporters={reporters} />}
      >
        <button type="button" className={showPlus ? 'task-reporters__add' : 'task-reporters__trigger'} aria-label={addLabel} title={showPlus ? addLabel : reporters.map(person => person.name).join(', ')}>
          {showPlus ? <Plus size={13} aria-hidden /> : avatars}
        </button>
      </Popover>
    </span>
  );
};

/** Mounted while the picker is open, so a row of the list costs nothing until it is clicked. */
const ReporterList: React.FC<{ taskId: string; reporters: ITaskReporter[] }> = ({ taskId, reporters }) => {
  const { t } = useTranslation('task-list-table');
  const dispatch = useAppDispatch();
  const [candidates, setCandidates] = useState<IReporterCandidate[] | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [savingIds, setSavingIds] = useState<string[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let isCurrent = true;
    const focusId = window.setTimeout(() => searchRef.current?.focus(), 60);
    taskReportersApiService
      .get(taskId)
      .then(res => {
        if (!isCurrent) return;
        setCandidates(res.body?.candidates ?? []);
        if (res.body) dispatch(applyTaskReporters(taskId, res.body.reporters));
      })
      .catch(() => isCurrent && setHasFailed(true));
    return () => {
      isCurrent = false;
      window.clearTimeout(focusId);
    };
  }, [taskId, dispatch]);

  const pickedIds = useMemo(() => new Set(reporters.map(person => person.team_member_id)), [reporters]);
  const query = search.trim().toLowerCase();
  const shown = (candidates ?? []).filter(
    person => !query || person.name.toLowerCase().includes(query) || person.email?.toLowerCase().includes(query)
  );

  const toggle = async (person: IReporterCandidate) => {
    const id = person.team_member_id;
    if (savingIds.includes(id)) return;
    const isPicked = pickedIds.has(id);
    setSavingIds(ids => [...ids, id]);
    try {
      const res = await (isPicked ? taskReportersApiService.remove(taskId, id) : taskReportersApiService.add(taskId, id));
      if (!res.done || !res.body) throw new Error(res.message ?? undefined);
      dispatch(applyTaskReporters(taskId, res.body));
      // The My Tasks table shows reporters too.
      dispatch(homePageApi.util.invalidateTags(['myTasks']));
    } catch (error) {
      const text = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
      message.error(text || t('reportersUpdateFailed', { defaultValue: 'Could not change the reporters' }));
    } finally {
      setSavingIds(ids => ids.filter(saving => saving !== id));
    }
  };

  return (
    <div className="task-reporters__pop">
      <label className="task-reporters__search">
        <Search size={14} aria-hidden />
        <input
          ref={searchRef}
          value={search}
          placeholder={t('searchReporters', { defaultValue: 'Search people in this project' })}
          aria-label={t('searchReporters', { defaultValue: 'Search people in this project' })}
          onChange={event => setSearch(event.target.value)}
        />
      </label>
      <div className="task-reporters__list">
        {hasFailed ? (
          <p>{t('reportersLoadFailed', { defaultValue: 'Could not load the people of this project' })}</p>
        ) : !candidates ? (
          <Skeleton active title={false} paragraph={{ rows: 4 }} />
        ) : !shown.length ? (
          <p>{t('noReportersFound', { defaultValue: 'Nobody found' })}</p>
        ) : (
          shown.map(person => {
            const isPicked = pickedIds.has(person.team_member_id);
            return (
              <label key={person.team_member_id} className={`task-reporters__option${isPicked ? ' is-on' : ''}`}>
                <Checkbox
                  checked={isPicked}
                  disabled={savingIds.includes(person.team_member_id)}
                  onChange={() => void toggle(person)}
                />
                <SingleAvatar avatarUrl={person.avatar_url || undefined} name={person.name} email={person.email || undefined} size={24} marginRight={0} />
                <span className="task-reporters__name" title={person.email || undefined}>{person.name}</span>
                {person.is_assignee && <em>{t('assigneeTag', { defaultValue: 'Assignee' })}</em>}
              </label>
            );
          })
        )}
      </div>
      <p className="task-reporters__hint">
        {t('reportersHint', { defaultValue: 'Reporters hear about status changes and comments.' })}
      </p>
    </div>
  );
};
