import axios, { AxiosInstance } from "axios";

/**
 * Minimal TeamLogger integration API client (https://api2.teamlogger.com/api/integration/...).
 * Auth: "Authorization: Bearer <TEAMLOGGER_API_KEY>".
 */
export interface ITeamLoggerUser {
  email: string;
  status: string;
}

export interface ITeamLoggerProject {
  project_id: string;
  project_name: string;
}

export interface ITeamLoggerTask {
  task_id: string;
  task_name: string;
  assignees: string[];
  external_id: string | null;
  task_status: string;
}

export class TeamLoggerClient {
  private http: AxiosInstance;

  constructor(apiKey: string) {
    this.http = axios.create({
      baseURL: "https://api2.teamlogger.com/api",
      timeout: 30000,
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    });
  }

  private async post<T = Record<string, unknown>>(path: string, body: Record<string, unknown>): Promise<T> {
    const res = await this.http.post(path, body);
    return res.data as T;
  }

  async listUsers(): Promise<ITeamLoggerUser[]> {
    const res = await this.http.get("/integration/list_users");
    return Array.isArray(res.data) ? res.data : [];
  }

  async listProjects(): Promise<ITeamLoggerProject[]> {
    const res = await this.http.get("/integration/list_projects", { params: { include_all: false } });
    return Array.isArray(res.data) ? res.data : [];
  }

  async getProjectTasks(projectId: string): Promise<ITeamLoggerTask[]> {
    const res = await this.http.get("/integration/get_project_details", {
      params: { project_id: projectId, active_only: false },
    });
    return Array.isArray(res.data?.tasks) ? res.data.tasks : [];
  }

  async createProject(name: string, externalId: string): Promise<string> {
    const data = await this.post<{ project_id?: string }>("/integration/create_project", {
      name,
      type: "OPEN",
      external_id: externalId,
    });
    if (!data?.project_id) throw new Error(`TeamLogger did not return a project id for "${name}"`);
    return data.project_id;
  }

  async createTask(projectId: string, name: string, externalId: string, assigneeEmail?: string): Promise<string> {
    const body: Record<string, unknown> = { project_id: projectId, name, external_id: externalId, nonbillable: false };
    if (assigneeEmail) body.assignee_email = assigneeEmail;
    const data = await this.post<{ task_id?: string }>("/integration/create_task", body);
    if (!data?.task_id) throw new Error(`TeamLogger did not return a task id for "${name}"`);
    return data.task_id;
  }

  async reassignTask(projectId: string, taskId: string, emails: string[]): Promise<void> {
    if (emails.length > 1) {
      await this.post("/zapier/reassign_task_multi", { project_id: projectId, task_id: taskId, assignee_emails: emails });
    } else {
      const body: Record<string, unknown> = { project_id: projectId, task_id: taskId };
      if (emails[0]) body.assignee_email = emails[0];
      await this.post("/zapier/reassign_task", body);
    }
  }

  async renameTask(taskId: string, name: string): Promise<void> {
    await this.post("/integration/change_task_name", { task_id: taskId, new_task_name: name });
  }

  async setTaskExternalId(taskId: string, externalId: string): Promise<void> {
    await this.post("/integration/change_task_external_id", { task_id: taskId, new_external_id: externalId });
  }

  async completeTask(projectId: string, taskId: string): Promise<void> {
    await this.post("/integration/complete_task", { project_id: projectId, task_id: taskId });
  }

  async reactivateTask(projectId: string, taskId: string): Promise<void> {
    await this.post("/integration/reactivate_task", { project_id: projectId, task_id: taskId });
  }

  async cancelTask(projectId: string, taskId: string): Promise<void> {
    await this.post("/integration/cancel_task", { project_id: projectId, task_id: taskId });
  }
}

/** TeamLogger task statuses seen: ACTIVE; completed and cancelled tasks are reported with other values. */
export const isTlDone = (status?: string | null) => /COMPLET/i.test(status || "");
export const isTlCancelled = (status?: string | null) => /CANCEL/i.test(status || "");
