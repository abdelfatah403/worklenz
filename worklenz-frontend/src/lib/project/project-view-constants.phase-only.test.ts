import { describe, expect, it, vi } from 'vitest';
import { IProjectViewModel } from '@/types/project/projectViewModel.types';
import { ILocalSession } from '@/types/auth/local-session.types';

vi.mock('@/i18n', () => ({ default: { t: (key: string) => key } }));
vi.mock('@/components/suspense-fallback/suspense-fallback', () => ({
  InlineSuspenseFallback: () => null,
}));
vi.mock('@/pages/projects/projectView/enhancedBoard/project-view-enhanced-board', () => ({
  default: () => null,
}));
vi.mock('@/components/task-list-v2/TaskListV2', () => ({ default: () => null }));
vi.mock('@/pages/projects/projectView/finance/ProjectViewFinance', () => ({ default: () => null }));
vi.mock('@/pages/projects/projectView/backlog/ProjectViewBacklog', () => ({ default: () => null }));

const { getFilteredTabItems } = await import('./project-view-constants');

const session = { owner: false, is_admin: false } as unknown as ILocalSession;

const project = (overrides: Partial<IProjectViewModel>): IProjectViewModel =>
  ({
    id: 'project-1',
    project_type: 'general',
    permissions: {
      settings: false,
      statuses: false,
      phases: false,
      customColumns: false,
      members: { add: false, removeMember: false, changeMemberRole: false },
      tasks: true,
      saveAsTemplate: false,
      finance: false,
      archive: false,
      delete: false,
      move: false,
      assignPm: false,
      insights: false,
      files: true,
      updates: true,
      docs: true,
      roadmap: true,
      workload: true,
    },
    ...overrides,
  }) as unknown as IProjectViewModel;

describe('getFilteredTabItems — phase-only access', () => {
  it('shows only the task views to someone with phase-only access', () => {
    const keys = getFilteredTabItems(session, project({ is_phase_only: true }), true).map(
      item => item.key
    );
    expect(keys).toEqual(expect.arrayContaining(['tasks-list', 'board']));
    for (const hidden of [
      'members',
      'all-attachments',
      'updates',
      'docs',
      'workload',
      'finance',
      'project-insights-member-overview',
      'reference',
    ]) {
      expect(keys).not.toContain(hidden);
    }
  });

  it('keeps the usual tabs for a project member', () => {
    const keys = getFilteredTabItems(session, project({ is_phase_only: false }), true).map(
      item => item.key
    );
    expect(keys).toEqual(expect.arrayContaining(['tasks-list', 'board', 'members', 'updates']));
  });
});
