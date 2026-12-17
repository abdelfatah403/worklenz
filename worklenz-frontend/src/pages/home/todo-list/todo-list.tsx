import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import dayjs from 'dayjs';
import {
  DndContext,
  DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { ArrowUpLeft, ChevronDown, ChevronRight, ListChecks, MoreHorizontal, Plus, Search, Sparkles, Star, Sun, X } from 'lucide-react';

import { Dropdown, Input, Popover, Skeleton, Modal } from '@/shared/antd-imports';
import type { InputRef, MenuProps } from 'antd';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import {
  useCreateTodoListMutation,
  useDeletePersonalTodoMutation,
  useDeleteTodoListMutation,
  useGetPersonalTodosQuery,
  useMovePersonalTodosMutation,
  useRestorePersonalTodoMutation,
  useUpdatePersonalTodoMutation,
  useUpdateTodoListMutation,
} from '@/api/home-page/personal-todos.api.service';
import type { IPersonalTodo, ITodoList, ITodoPatch } from '@/types/home/personal-todos.types';
import type { IMyTask } from '@/types/home/my-tasks.types';
import { fetchTask, setSelectedTaskId, setShowTaskDrawer } from '@/features/task-drawer/task-drawer.slice';
import { setProjectId } from '@/features/project/project.slice';
import HomeAddTaskModal from '../task-list/HomeAddTaskModal';
import TodoAddBox, { TodoAddBoxHandle } from './TodoAddBox';
import TodoRow, { TodoRowActions } from './TodoRow';
import TodoSide from './TodoSide';
import {
  comingUp,
  doneThisWeek,
  fmtDay,
  groupOf,
  groupTodos,
  leftFromLastWeek,
  orderBetween,
  planCandidates,
  streakDays,
  TodoGroupKey,
} from './todo-groups';
import { TODO_LIST_COLORS } from './todo-format';
import '../home-overview.css';
import './todo-list.css';

type Filter = 'all' | 'important' | string;

interface Toast {
  id: number;
  text: string;
  undo?: () => void;
}

const TICK_MS = 420;

const TodoList: React.FC = () => {
  const { t } = useTranslation('home');
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const themeMode = useAppSelector(state => state.themeReducer.mode);

  const { data, isLoading, isError, refetch } = useGetPersonalTodosQuery();
  const [updateTodo] = useUpdatePersonalTodoMutation();
  const [deleteTodo] = useDeletePersonalTodoMutation();
  const [restoreTodo] = useRestorePersonalTodoMutation();
  const [moveTodos] = useMovePersonalTodosMutation();
  const [createList] = useCreateTodoListMutation();
  const [updateList] = useUpdateTodoListMutation();
  const [deleteList] = useDeleteTodoListMutation();
  const [modal, modalHolder] = Modal.useModal();

  const todos = useMemo(() => data?.body?.todos ?? [], [data]);
  const lists = useMemo(() => data?.body?.lists ?? [], [data]);
  const dueTasksToday = data?.body?.due_tasks_today ?? 0;

  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [ticking, setTicking] = useState<Set<string>>(new Set());
  const [showSomeday, setShowSomeday] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [makeTaskFor, setMakeTaskFor] = useState<IPersonalTodo | null>(null);
  const [flashPlan, setFlashPlan] = useState(false);
  const [newListOpen, setNewListOpen] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [newListColor, setNewListColor] = useState(TODO_LIST_COLORS[0]);
  const [renameList, setRenameList] = useState<ITodoList | null>(null);

  const addRef = useRef<TodoAddBoxHandle>(null);
  const searchRef = useRef<InputRef>(null);
  const planRef = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const now = dayjs();
  const today = fmtDay(now);

  // If the selected list is deleted, go back to All.
  useEffect(() => {
    if (filter !== 'all' && filter !== 'important' && lists.length && !lists.some(l => l.id === filter)) setFilter('all');
  }, [filter, lists]);

  // "/" searches, "n" goes to the add box (when not typing somewhere).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (e.key === '/') {
        e.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => searchRef.current?.focus(), 0);
      } else if (e.key === 'n') {
        e.preventDefault();
        addRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const showToast = useCallback((text: string, undo?: () => void) => {
    window.clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), text, undo });
    toastTimer.current = window.setTimeout(() => setToast(null), 5000);
  }, []);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const matches = useCallback(
    (todo: IPersonalTodo) => {
      if (filter === 'important' && !todo.important) return false;
      if (filter !== 'all' && filter !== 'important' && todo.list_id !== filter) return false;
      const q = search.trim().toLowerCase();
      if (q) {
        const hay = `${todo.name} ${todo.notes ?? ''} ${(todo.steps || []).map(s => s.name).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    },
    [filter, search]
  );

  const visible = useMemo(() => todos.filter(matches), [todos, matches]);
  // A to-do being ticked stays in its group until the tick has played.
  const groups = useMemo(
    () => groupTodos(visible.map(td => (ticking.has(td.id) ? { ...td, done: false } : td)), now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visible, ticking, today]
  );
  const doneList = useMemo(() => doneThisWeek(visible, now).filter(td => !ticking.has(td.id)), [visible, ticking, today]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = todos.filter(td => !td.done);
  const overdueAll = open.filter(td => td.due_date && td.due_date < today);
  const doneWeekAll = doneThisWeek(todos, now);
  const counts = {
    all: open.length,
    important: open.filter(td => td.important).length,
    byList: (id: string) => open.filter(td => td.list_id === id).length,
  };

  const plan = useMemo(() => planCandidates(todos, now), [todos, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const upcoming = useMemo(() => comingUp(todos, now), [todos]); // eslint-disable-line react-hooks/exhaustive-deps
  const streak = useMemo(() => streakDays(todos, now), [todos, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const leftovers = useMemo(() => leftFromLastWeek(todos, now), [todos, today]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- actions ---- */

  const patch = useCallback(
    (todo: IPersonalTodo, p: ITodoPatch) => {
      void updateTodo({ id: todo.id, patch: p });
    },
    [updateTodo]
  );

  const toggleDone = useCallback(
    (todo: IPersonalTodo) => {
      if (todo.done) {
        patch(todo, { done: false });
        return;
      }
      if (ticking.has(todo.id)) return;
      setTicking(prev => new Set(prev).add(todo.id));
      if (openId === todo.id) setOpenId(null);
      window.setTimeout(() => {
        void updateTodo({ id: todo.id, patch: { done: true } }).finally(() =>
          setTicking(prev => {
            const next = new Set(prev);
            next.delete(todo.id);
            return next;
          })
        );
        showToast(
          todo.repeat ? t('todoPage.doneToastRepeat', { name: todo.name }) : t('todoPage.doneToast', { name: todo.name }),
          () => void updateTodo({ id: todo.id, patch: { done: false } })
        );
      }, TICK_MS);
    },
    [openId, patch, showToast, t, ticking, updateTodo]
  );

  const remove = useCallback(
    (todo: IPersonalTodo) => {
      if (openId === todo.id) setOpenId(null);
      void deleteTodo(todo.id);
      showToast(t('todoPage.deletedToast', { name: todo.name }), () => void restoreTodo(todo.id));
    },
    [deleteTodo, openId, restoreTodo, showToast, t]
  );

  const openTask = useCallback(
    (todo: IPersonalTodo) => {
      if (!todo.task) return;
      dispatch(setSelectedTaskId(todo.task.id));
      dispatch(fetchTask({ taskId: todo.task.id, projectId: todo.task.project_id }));
      dispatch(setProjectId(todo.task.project_id));
      dispatch(setShowTaskDrawer(true));
    },
    [dispatch]
  );

  const actions: TodoRowActions = useMemo(
    () => ({
      onToggleDone: toggleDone,
      onPatch: patch,
      onDelete: remove,
      onMakeTask: (todo: IPersonalTodo) => setMakeTaskFor(todo),
      onOpenTask: openTask,
    }),
    [openTask, patch, remove, toggleDone]
  );

  const onTaskCreated = (task: IMyTask) => {
    if (makeTaskFor && task?.id) {
      patch(makeTaskFor, { task_id: task.id });
      // The cache learns the task's name and project on the next read.
      window.setTimeout(() => void refetch(), 300);
    }
    setMakeTaskFor(null);
  };

  const moveToToday = (items: IPersonalTodo[]) => {
    if (!items.length) return;
    void moveTodos({ ids: items.map(i => i.id), due_date: today });
  };

  const openFromSide = (todo: IPersonalTodo) => {
    if (filter !== 'all' && !matches(todo)) setFilter('all');
    setSearch('');
    if (!todo.due_date && !todo.pinned) setShowSomeday(true);
    setOpenId(todo.id);
    window.setTimeout(() => {
      document.querySelector(`[data-todo-id="${todo.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 50);
  };

  const goToPlan = () => {
    planRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    setFlashPlan(true);
    window.setTimeout(() => setFlashPlan(false), 1200);
  };

  /* ---- drag and drop ---- */

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const moving = todos.find(td => td.id === active.id);
    const target = todos.find(td => td.id === over.id);
    if (!moving || !target) return;
    const targetGroup = groupOf(target, now);
    const group = groups.find(g => g.key === targetGroup);
    if (!group) return;

    const ids = group.todos.map(td => td.id).filter(id => id !== moving.id);
    const overIndex = ids.indexOf(target.id);
    const fromSameGroup = groupOf(moving, now) === targetGroup;
    const oldIndex = group.todos.findIndex(td => td.id === moving.id);
    // Dropping lower in the same list lands after the target; otherwise before it.
    const insertAt = fromSameGroup && oldIndex < group.todos.findIndex(td => td.id === target.id) ? overIndex + 1 : overIndex;
    const before = group.todos.find(td => td.id === ids[insertAt - 1]);
    const after = group.todos.find(td => td.id === ids[insertAt]);

    const p: ITodoPatch = { sort_order: orderBetween(before?.sort_order, after?.sort_order) };
    if (!fromSameGroup) {
      if (targetGroup === 'pinned') p.pinned = true;
      else {
        if (moving.pinned) p.pinned = false;
        // Dropped into another day's list: take that day (overdue keeps its own date).
        if (targetGroup !== 'overdue') p.due_date = target.due_date;
      }
    }
    patch(moving, p);
  };

  /* ---- lists ---- */

  const addList = async () => {
    const name = newListName.trim();
    if (!name) return;
    const res = await createList({ name, color_code: newListColor }).unwrap().catch(() => null);
    setNewListOpen(false);
    setNewListName('');
    if (res?.body?.id) setFilter(res.body.id);
  };

  const listMenu = (list: ITodoList): MenuProps => ({
    items: [
      { key: 'rename', label: t('todoPage.renameList') },
      {
        key: 'color',
        label: t('todoPage.listColor'),
        children: TODO_LIST_COLORS.map(c => ({
          key: `color:${c}`,
          label: <span className="todo-chip__swatch" style={{ background: c }} aria-label={c} />,
        })),
      },
      { type: 'divider' },
      { key: 'delete', label: t('todoPage.deleteList'), danger: true },
    ],
    onClick: ({ key }) => {
      if (key === 'rename') setRenameList(list);
      else if (key.startsWith('color:')) void updateList({ id: list.id, color_code: key.slice(6) });
      else if (key === 'delete') {
        modal.confirm({
          title: t('todoPage.deleteListTitle', { name: list.name }),
          content: t('todoPage.deleteListBody'),
          okText: t('todoPage.deleteList'),
          okButtonProps: { danger: true },
          cancelText: t('todoPage.cancel'),
          onOk: () => deleteList(list.id).unwrap(),
        });
      }
    },
  });

  /* ---- render ---- */

  const groupTitle = (key: TodoGroupKey) => t(`todoPage.groups.${key}`);
  const showDateIn = (key: TodoGroupKey) => key !== 'today' && key !== 'tomorrow' && key !== 'someday';

  const renderRows = (items: IPersonalTodo[], key: TodoGroupKey | 'done') => (
    <SortableContext items={items.map(i => i.id)} strategy={verticalListSortingStrategy}>
      {items.map(todo => (
        <TodoRow
          key={todo.id}
          todo={todo}
          lists={lists}
          open={openId === todo.id}
          onOpenChange={isOpen => setOpenId(isOpen ? todo.id : null)}
          showDate={key === 'done' || showDateIn(key as TodoGroupKey)}
          ticking={ticking.has(todo.id)}
          draggable={key !== 'done' && !search}
          {...actions}
        />
      ))}
    </SortableContext>
  );

  const filterName =
    filter === 'all' ? '' : filter === 'important' ? t('todoPage.important') : lists.find(l => l.id === filter)?.name ?? '';
  const selectedList = filter !== 'all' && filter !== 'important' ? lists.find(l => l.id === filter) : undefined;
  const hasAny = groups.length > 0 || doneList.length > 0;

  return (
    <div className={`home-page todo-page${themeMode === 'dark' ? ' home-page--dark' : ''}`}>
      {modalHolder}
      <header className="todo-page__head">
        <div>
          <h1 className="todo-page__title">{t('todoPage.title')}</h1>
          <p className="todo-page__sub">
            <b>{open.length}</b> {t('todoPage.toDoCount', { count: open.length })}
            {overdueAll.length ? (
              <>
                {' · '}
                <span className="is-late">{t('todoPage.overdueCount', { count: overdueAll.length })}</span>
              </>
            ) : null}
            {' · '}
            {t('todoPage.doneThisWeekCount', { count: doneWeekAll.length })}
          </p>
        </div>
        <div className="todo-page__head-actions">
          {searchOpen || search ? (
            <Input
              ref={searchRef}
              className="todo-page__search"
              size="middle"
              allowClear
              value={search}
              prefix={<Search size={14} />}
              placeholder={t('todoPage.searchPlaceholder')}
              aria-label={t('todoPage.search')}
              onChange={e => setSearch(e.target.value)}
              onBlur={() => !search && setSearchOpen(false)}
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  setSearch('');
                  setSearchOpen(false);
                  (e.target as HTMLInputElement).blur();
                }
              }}
            />
          ) : (
            <button
              type="button"
              className="todo-page__btn"
              onClick={() => {
                setSearchOpen(true);
                window.setTimeout(() => searchRef.current?.focus(), 0);
              }}
            >
              <Search size={15} /> {t('todoPage.search')} <kbd>/</kbd>
            </button>
          )}
          <button type="button" className="todo-page__btn" onClick={goToPlan}>
            <Sun size={15} /> {t('todoPage.planMyDay')}
          </button>
        </div>
      </header>

      <div className="todo-chips" role="tablist" aria-label={t('todoPage.lists')}>
        <button type="button" role="tab" aria-selected={filter === 'all'} className={`todo-chip${filter === 'all' ? ' is-on' : ''}`} onClick={() => setFilter('all')}>
          {t('todoPage.all')} <em>{counts.all}</em>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'important'}
          className={`todo-chip${filter === 'important' ? ' is-on' : ''}`}
          onClick={() => setFilter('important')}
        >
          <Star size={13} className="todo-chip__star" fill="currentColor" /> {t('todoPage.important')} <em>{counts.important}</em>
        </button>
        {lists.map(list => (
          <Dropdown key={list.id} menu={listMenu(list)} trigger={['contextMenu']}>
            <button
              type="button"
              role="tab"
              aria-selected={filter === list.id}
              className={`todo-chip${filter === list.id ? ' is-on' : ''}`}
              onClick={() => setFilter(list.id)}
            >
              <i className="todo-chip__dot" style={{ background: list.color_code }} />
              {list.name} <em>{counts.byList(list.id)}</em>
            </button>
          </Dropdown>
        ))}
        {selectedList ? (
          <Dropdown menu={listMenu(selectedList)} trigger={['click']}>
            <button type="button" className="todo-chip todo-chip--icon" aria-label={t('todoPage.listOptions')}>
              <MoreHorizontal size={15} />
            </button>
          </Dropdown>
        ) : null}
        <Popover
          open={newListOpen}
          onOpenChange={setNewListOpen}
          trigger="click"
          placement="bottomLeft"
          content={
            <div className="todo-newlist">
              <Input
                autoFocus
                value={newListName}
                maxLength={50}
                placeholder={t('todoPage.listNamePlaceholder')}
                aria-label={t('todoPage.listName')}
                onChange={e => setNewListName(e.target.value)}
                onPressEnter={() => void addList()}
              />
              <div className="todo-newlist__colors">
                {TODO_LIST_COLORS.map(c => (
                  <button
                    key={c}
                    type="button"
                    className={`todo-newlist__color${c === newListColor ? ' is-on' : ''}`}
                    style={{ background: c }}
                    aria-label={c}
                    aria-pressed={c === newListColor}
                    onClick={() => setNewListColor(c)}
                  />
                ))}
              </div>
              <button type="button" className="todo-newlist__add" disabled={!newListName.trim()} onClick={() => void addList()}>
                {t('todoPage.createList')}
              </button>
            </div>
          }
        >
          <button type="button" className="todo-chip todo-chip--add">
            <Plus size={13} /> {t('todoPage.list')}
          </button>
        </Popover>
      </div>

      <div className="todo-page__layout">
        <div className="todo-page__main">
          <TodoAddBox
            ref={addRef}
            lists={lists}
            defaultListId={selectedList?.id}
            defaultImportant={filter === 'important'}
            autoFocus
          />

          <section className="home-panel todo-list" aria-label={filterName || t('todoPage.title')}>
            {isLoading ? (
              <div className="todo-list__loading">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="todo-list__skeleton">
                    <Skeleton.Avatar active size={20} shape="circle" />
                    <Skeleton.Input active size="small" block />
                  </div>
                ))}
              </div>
            ) : isError ? (
              <div className="todo-list__empty">
                <p>{t('todoPage.loadFailed')}</p>
                <button type="button" className="todo-page__btn" onClick={() => void refetch()}>
                  {t('todoPage.retry')}
                </button>
              </div>
            ) : !todos.length && !search && filter === 'all' ? (
              <div className="todo-start">
                <span className="todo-start__icon">
                  <Sparkles size={22} />
                </span>
                <h2 className="todo-start__title">{t('todoPage.startTitle')}</h2>
                <p className="todo-start__lead">{t('todoPage.startLead')}</p>
                <div className="todo-start__examples">
                  {(['example1', 'example2', 'example3', 'example4'] as const).map(key => (
                    <button key={key} type="button" className="todo-start__example" onClick={() => addRef.current?.fill(t(`todoPage.${key}`))}>
                      <span>{t(`todoPage.${key}`)}</span>
                      <ArrowUpLeft size={14} />
                    </button>
                  ))}
                </div>
              </div>
            ) : !hasAny ? (
              <div className="todo-list__empty">
                <ListChecks size={28} />
                <p className="todo-list__empty-title">
                  {search ? t('todoPage.noMatches') : filterName ? t('todoPage.emptyFiltered', { name: filterName }) : t('todoPage.emptyTitle')}
                </p>
                {!search ? <p>{t('todoPage.emptyHint')}</p> : null}
              </div>
            ) : (
              <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis]} onDragEnd={onDragEnd}>
                {groups.map(group => {
                  const collapsed = group.key === 'someday' && !showSomeday && !search;
                  return (
                    <div key={group.key} className={`todo-group todo-group--${group.key}`}>
                      <div className="todo-group__head">
                        {group.key === 'someday' ? (
                          <button type="button" className="todo-group__toggle" aria-expanded={!collapsed} onClick={() => setShowSomeday(v => !v)}>
                            {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                            {groupTitle(group.key)} <em>{group.todos.length}</em>
                          </button>
                        ) : (
                          <span>
                            {groupTitle(group.key)} <em>{group.todos.length}</em>
                          </span>
                        )}
                        {group.key === 'overdue' ? (
                          <button type="button" className="todo-group__act" onClick={() => moveToToday(group.todos)}>
                            {t('todoPage.moveAllToToday')}
                          </button>
                        ) : null}
                      </div>
                      {collapsed ? null : renderRows(group.todos, group.key)}
                    </div>
                  );
                })}
                {doneList.length ? (
                  <div className="todo-group todo-group--done">
                    <div className="todo-group__head">
                      <button type="button" className="todo-group__toggle" aria-expanded={showDone} onClick={() => setShowDone(v => !v)}>
                        {showDone ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        {t('todoPage.doneThisWeek')} <em>{doneList.length}</em>
                      </button>
                    </div>
                    {showDone ? renderRows(doneList, 'done') : null}
                  </div>
                ) : null}
              </DndContext>
            )}
          </section>
        </div>

        <TodoSide
          ref={planRef}
          plan={plan}
          dueTasksToday={dueTasksToday}
          upcoming={upcoming}
          doneCount={doneWeekAll.length}
          openCount={open.length}
          overdueCount={overdueAll.length}
          streak={streak}
          leftovers={leftovers}
          flash={flashPlan}
          onAddToToday={todo => moveToToday([todo])}
          onShowTasks={() => navigate('/worklenz/home/my-tasks')}
          onMoveLeftovers={() => moveToToday(leftovers)}
          onOpen={openFromSide}
          isEmpty={!isLoading && !todos.length}
        />
      </div>

      {toast ? (
        <div key={toast.id} className="todo-toast" role="status">
          <span className="todo-toast__text">{toast.text}</span>
          {toast.undo ? (
            <button
              type="button"
              className="todo-toast__undo"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
            >
              {t('todoPage.undo')}
            </button>
          ) : null}
          <button type="button" className="todo-toast__close" aria-label={t('todoPage.close')} onClick={() => setToast(null)}>
            <X size={14} />
          </button>
        </div>
      ) : null}

      <Modal
        open={!!renameList}
        title={t('todoPage.renameList')}
        okText={t('todoPage.save')}
        cancelText={t('todoPage.cancel')}
        destroyOnHidden
        onCancel={() => setRenameList(null)}
        onOk={() => {
          const input = document.getElementById('todo-rename-list') as HTMLInputElement | null;
          const name = input?.value.trim();
          if (renameList && name) void updateList({ id: renameList.id, name });
          setRenameList(null);
        }}
      >
        <Input id="todo-rename-list" defaultValue={renameList?.name} maxLength={50} autoFocus aria-label={t('todoPage.listName')} />
      </Modal>

      <HomeAddTaskModal
        open={!!makeTaskFor}
        defaultDate={makeTaskFor?.due_date ? dayjs(makeTaskFor.due_date) : null}
        defaultName={makeTaskFor?.name}
        onClose={() => setMakeTaskFor(null)}
        onTaskCreated={onTaskCreated}
      />
    </div>
  );
};

export default TodoList;
