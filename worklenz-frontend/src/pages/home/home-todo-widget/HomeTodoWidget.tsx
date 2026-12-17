import React, { useState } from 'react';
import dayjs from 'dayjs';
import { Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button, Checkbox, Input, message } from '@/shared/antd-imports';
import homePageApi, {
  useCreatePersonalTaskMutation,
  useGetPersonalTasksQuery,
  useMarkPersonalTaskAsDoneMutation,
} from '@/api/home-page/home-page.api.service';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import type { IMyTask } from '@/types/home/my-tasks.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { HomeWidgetCard, WidgetEmpty, WidgetError, WidgetLoading } from '../home-widgets/HomeWidgetCard';
import { WIDGET_DATA_ATTRIBUTE } from '../home-widgets/widgetInteraction';

const OPEN_LIMIT = 6;
const DONE_LIMIT = 3;
const TODO_PAGE_PATH = '/worklenz/home/todo';

const isDoneToday = (todo: IMyTask): boolean => todo.done && dayjs(todo.updated_at).isSame(dayjs(), 'day');

/**
 * The user's personal to-dos: add one, tick one off. The ones ticked off today stay, crossed out,
 * until the day is over. The full list lives on the To-do page.
 */
export const HomeTodoWidget: React.FC = () => {
  const { t } = useTranslation('home');
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  // To-dos ticked off but not yet done in the server's answer: shown as done at once so the tick feels instant.
  const [completingIds, setCompletingIds] = useState<ReadonlySet<string>>(new Set());

  const { data, isLoading, isError, refetch } = useGetPersonalTasksQuery(undefined, {
    refetchOnMountOrArgChange: 30,
  });
  const [createTodo, { isLoading: isCreating }] = useCreatePersonalTaskMutation();
  const [markDone] = useMarkPersonalTaskAsDoneMutation();

  // Both the To-do page and this widget read the same tag, so they stay in step.
  const reload = () => dispatch(homePageApi.util.invalidateTags(['personalTasks']));

  const todos = data?.body ?? [];
  const isCompleting = (todo: IMyTask) => !todo.done && completingIds.has(todo.id ?? '');
  const openTodos = todos.filter(todo => !todo.done && !isCompleting(todo));
  const doneTodos = todos.filter(todo => isCompleting(todo) || isDoneToday(todo));
  const shownTodos = openTodos.slice(0, OPEN_LIMIT);
  const hiddenCount = openTodos.length - shownTodos.length;
  const total = openTodos.length + doneTodos.length;

  const handleAdd = async () => {
    const trimmed = name.trim();
    if (!trimmed || isCreating) return;
    const newTodo: IMyTask = { name: trimmed, done: false, is_task: false, color_code: '#000', manual_progress: false };
    const result = await createTodo(newTodo);
    if (result.data?.done) {
      setName('');
      reload();
    } else {
      message.error(t('todoWidget.addFailed', { defaultValue: "Couldn't add that to-do. Please try again." }));
    }
  };

  const handleComplete = async (id: string) => {
    setCompletingIds(previous => new Set(previous).add(id));
    const result = await markDone(id);
    if (!result.data?.done) {
      setCompletingIds(previous => {
        const next = new Set(previous);
        next.delete(id);
        return next;
      });
      message.error(t('todoWidget.completeFailed', { defaultValue: "Couldn't update that to-do. Please try again." }));
      return;
    }
    reload();
  };

  return (
    <HomeWidgetCard
      className="home-todo"
      title={t('customize.widgets.todo', { defaultValue: 'My todo list' })}
      extra={
        total > 0 && (
          <span className="home-panel__subtitle">
            {t('todoWidget.progress', { defaultValue: '{{done}} of {{total}}', done: doneTodos.length, total })}
          </span>
        )
      }
    >
      {isLoading && <WidgetLoading shape="checklist" />}
      {isError && !data && <WidgetError onRetry={refetch} />}
      {data && total === 0 && (
        <WidgetEmpty text={t('todoWidget.empty', { defaultValue: "You're all caught up." })} />
      )}
      <div {...{ [WIDGET_DATA_ATTRIBUTE]: '' }}>
        {shownTodos.map(todo => (
          <Checkbox
            key={todo.id}
            className="home-todo__item"
            checked={false}
            onChange={() => handleComplete(todo.id ?? '')}
          >
            {decodeHtmlEntities(todo.name)}
          </Checkbox>
        ))}
        {doneTodos.slice(0, DONE_LIMIT).map(todo => (
          <Checkbox key={todo.id} className="home-todo__item is-done" checked disabled>
            {decodeHtmlEntities(todo.name)}
          </Checkbox>
        ))}

        <Input
          className="home-todo__add"
          variant="borderless"
          prefix={<Plus size={18} aria-hidden />}
          value={name}
          maxLength={200}
          disabled={isCreating}
          placeholder={t('todoWidget.add', { defaultValue: 'Add a to-do' })}
          aria-label={t('todoWidget.addLabel', { defaultValue: 'New to-do' })}
          onChange={event => setName(event.target.value)}
          onPressEnter={handleAdd}
        />

        {shownTodos.length > 0 && (
          <Button type="link" size="small" className="home-todo__all" onClick={() => navigate(TODO_PAGE_PATH)}>
            {hiddenCount > 0
              ? t('todoWidget.viewAllMore', { defaultValue: 'View all ({{remaining}} more)', remaining: hiddenCount })
              : t('todoWidget.viewAll', { defaultValue: 'Open my todo list' })}
          </Button>
        )}
      </div>
    </HomeWidgetCard>
  );
};

export default HomeTodoWidget;
