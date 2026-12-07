export type TrashItemType = 'project' | 'task' | 'client' | 'document' | 'file';

export interface ITrashItem {
  type: TrashItemType;
  id: string;
  name: string;
  color_code: string | null;
  /** The project a task, page or file belonged to (null for projects and clients). */
  project_id: string | null;
  project_name: string | null;
  /** File size in bytes (files only). */
  size: number | null;
  deleted_at: string;
  deleted_by: string | null;
  deleted_by_name: string | null;
  /** When the retention job will delete the item for good. */
  purge_at: string;
}

export interface ITrashListResponse {
  total: number;
  page: number;
  size: number;
  retention_days: number;
  data: ITrashItem[];
}

export interface ITrashListParams {
  type?: TrashItemType | null;
  search?: string;
  page?: number;
  size?: number;
}

export interface ITrashEmptyResult {
  deleted: number;
  skipped: number;
  failed: number;
}

/** Reasons the server can refuse a restore / permanent delete (`body.code` of the 404/409 response). */
export type TrashErrorCode =
  | 'NOT_FOUND'
  | 'NAME_TAKEN'
  | 'PROJECT_IN_TRASH'
  | 'PARENT_IN_TRASH'
  | 'IN_USE'
  | 'CONFLICT';
