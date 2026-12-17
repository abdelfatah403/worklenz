export type TodoRepeat = 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly';

export interface ITodoStep {
  id: string;
  name: string;
  done: boolean;
}

export interface ITodoTaskLink {
  id: string;
  name: string;
  project_id: string;
  project_name: string;
  project_color?: string | null;
  key?: string | null;
}

export interface IPersonalTodo {
  id: string;
  name: string;
  done: boolean;
  done_at: string | null;
  created_at: string;
  updated_at?: string;
  /** YYYY-MM-DD, or null for "Someday". */
  due_date: string | null;
  remind_at: string | null;
  repeat: TodoRepeat | null;
  important: boolean;
  pinned: boolean;
  list_id: string | null;
  notes: string | null;
  steps: ITodoStep[];
  sort_order: number;
  task_id: string | null;
  /** The linked project task, when it still exists in this team. */
  task: ITodoTaskLink | null;
}

export interface ITodoList {
  id: string;
  name: string;
  color_code: string;
  sort_order: number;
}

export interface IPersonalTodosResponse {
  todos: IPersonalTodo[];
  lists: ITodoList[];
  due_tasks_today: number;
}

export type ITodoPatch = Partial<
  Pick<
    IPersonalTodo,
    | 'name'
    | 'due_date'
    | 'remind_at'
    | 'repeat'
    | 'important'
    | 'pinned'
    | 'list_id'
    | 'notes'
    | 'steps'
    | 'task_id'
    | 'sort_order'
    | 'done'
  >
>;
