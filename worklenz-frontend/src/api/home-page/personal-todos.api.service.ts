import dayjs from 'dayjs';

import { IServerResponse } from '@/types/common.types';
import {
  IPersonalTodo,
  IPersonalTodosResponse,
  ITodoList,
  ITodoPatch,
} from '@/types/home/personal-todos.types';
import homePageApi from './home-page.api.service';

const root = '/personal-todos';
const todayParam = () => dayjs().format('YYYY-MM-DD');

type TodosCache = IServerResponse<IPersonalTodosResponse>;

/**
 * The Todo List page. Lives on the Home API so the Home to-do widget (tag personalTasks) refreshes
 * with it. Edits update the cache first and roll back if the server says no, so ticking, pinning and
 * dragging feel instant.
 */
export const personalTodosApi = homePageApi.injectEndpoints({
  endpoints: builder => ({
    getPersonalTodos: builder.query<TodosCache, void>({
      query: () => `${root}?today=${todayParam()}`,
      providesTags: ['personalTasks'],
    }),
    createPersonalTodo: builder.mutation<IServerResponse<IPersonalTodo>, ITodoPatch & { name: string }>({
      query: body => ({ url: root, method: 'POST', body }),
      async onQueryStarted(_body, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          const created = data?.body;
          if (!created) return;
          dispatch(
            personalTodosApi.util.updateQueryData('getPersonalTodos', undefined, draft => {
              if (draft.body && !draft.body.todos.some(t => t.id === created.id)) draft.body.todos.unshift(created);
            })
          );
        } catch {
          // the page shows the error from the mutation result
        }
      },
      invalidatesTags: (_r, error) => (error ? [] : ['personalTasks']),
    }),
    updatePersonalTodo: builder.mutation<
      IServerResponse<{ todo: IPersonalTodo | null; spawned: IPersonalTodo | null }>,
      { id: string; patch: ITodoPatch }
    >({
      query: ({ id, patch }) => ({ url: `${root}/${id}`, method: 'PUT', body: { ...patch, today: todayParam() } }),
      async onQueryStarted({ id, patch }, { dispatch, queryFulfilled }) {
        const undo = dispatch(
          personalTodosApi.util.updateQueryData('getPersonalTodos', undefined, draft => {
            const todo = draft.body?.todos.find(t => t.id === id);
            if (!todo) return;
            Object.assign(todo, patch);
            if (patch.done !== undefined) todo.done_at = patch.done ? new Date().toISOString() : null;
            if (patch.task_id === null) todo.task = null;
          })
        );
        try {
          const { data } = await queryFulfilled;
          const { todo, spawned } = data?.body ?? { todo: null, spawned: null };
          dispatch(
            personalTodosApi.util.updateQueryData('getPersonalTodos', undefined, draft => {
              if (!draft.body) return;
              if (todo) {
                const i = draft.body.todos.findIndex(t => t.id === todo.id);
                if (i >= 0) draft.body.todos[i] = todo;
              }
              if (spawned && !draft.body.todos.some(t => t.id === spawned.id)) draft.body.todos.unshift(spawned);
            })
          );
          // Un-ticking a repeating to-do takes back the copy it made; a refetch shows that.
          if (patch.done !== undefined) dispatch(personalTodosApi.util.invalidateTags(['personalTasks']));
        } catch {
          undo.undo();
        }
      },
    }),
    deletePersonalTodo: builder.mutation<IServerResponse<null>, string>({
      query: id => ({ url: `${root}/${id}`, method: 'DELETE' }),
      async onQueryStarted(id, { dispatch, queryFulfilled }) {
        const undo = dispatch(
          personalTodosApi.util.updateQueryData('getPersonalTodos', undefined, draft => {
            if (draft.body) draft.body.todos = draft.body.todos.filter(t => t.id !== id);
          })
        );
        try {
          await queryFulfilled;
          dispatch(personalTodosApi.util.invalidateTags(['personalTasks']));
        } catch {
          undo.undo();
        }
      },
    }),
    restorePersonalTodo: builder.mutation<IServerResponse<IPersonalTodo | null>, string>({
      query: id => ({ url: `${root}/${id}/restore`, method: 'PUT' }),
      async onQueryStarted(_id, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          const restored = data?.body;
          if (!restored) return;
          dispatch(
            personalTodosApi.util.updateQueryData('getPersonalTodos', undefined, draft => {
              if (draft.body && !draft.body.todos.some(t => t.id === restored.id)) draft.body.todos.push(restored);
            })
          );
        } catch {
          // nothing to roll back
        }
      },
    }),
    movePersonalTodos: builder.mutation<IServerResponse<null>, { ids: string[]; due_date: string }>({
      query: body => ({ url: `${root}/move`, method: 'PUT', body }),
      async onQueryStarted({ ids, due_date }, { dispatch, queryFulfilled }) {
        const undo = dispatch(
          personalTodosApi.util.updateQueryData('getPersonalTodos', undefined, draft => {
            draft.body?.todos.forEach(t => {
              if (ids.includes(t.id)) t.due_date = due_date;
            });
          })
        );
        try {
          await queryFulfilled;
          dispatch(personalTodosApi.util.invalidateTags(['personalTasks']));
        } catch {
          undo.undo();
        }
      },
    }),
    createTodoList: builder.mutation<IServerResponse<ITodoList>, { name: string; color_code?: string }>({
      query: body => ({ url: `${root}/lists`, method: 'POST', body }),
      async onQueryStarted(_body, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled;
          const list = data?.body;
          if (!list) return;
          dispatch(
            personalTodosApi.util.updateQueryData('getPersonalTodos', undefined, draft => {
              if (draft.body && !draft.body.lists.some(l => l.id === list.id)) draft.body.lists.push(list);
            })
          );
        } catch {
          // the page shows the error
        }
      },
    }),
    updateTodoList: builder.mutation<IServerResponse<ITodoList | null>, { id: string; name?: string; color_code?: string }>({
      query: ({ id, ...body }) => ({ url: `${root}/lists/${id}`, method: 'PUT', body }),
      async onQueryStarted({ id, ...patch }, { dispatch, queryFulfilled }) {
        const undo = dispatch(
          personalTodosApi.util.updateQueryData('getPersonalTodos', undefined, draft => {
            const list = draft.body?.lists.find(l => l.id === id);
            if (list) Object.assign(list, patch);
          })
        );
        try {
          await queryFulfilled;
        } catch {
          undo.undo();
        }
      },
    }),
    deleteTodoList: builder.mutation<IServerResponse<null>, string>({
      query: id => ({ url: `${root}/lists/${id}`, method: 'DELETE' }),
      async onQueryStarted(id, { dispatch, queryFulfilled }) {
        const undo = dispatch(
          personalTodosApi.util.updateQueryData('getPersonalTodos', undefined, draft => {
            if (!draft.body) return;
            draft.body.lists = draft.body.lists.filter(l => l.id !== id);
            draft.body.todos.forEach(t => {
              if (t.list_id === id) t.list_id = null;
            });
          })
        );
        try {
          await queryFulfilled;
        } catch {
          undo.undo();
        }
      },
    }),
  }),
});

export const {
  useGetPersonalTodosQuery,
  useCreatePersonalTodoMutation,
  useUpdatePersonalTodoMutation,
  useDeletePersonalTodoMutation,
  useRestorePersonalTodoMutation,
  useMovePersonalTodosMutation,
  useCreateTodoListMutation,
  useUpdateTodoListMutation,
  useDeleteTodoListMutation,
} = personalTodosApi;
