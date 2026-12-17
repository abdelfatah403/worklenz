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
    permissions: { tasks: true, files: true, updates: true, docs: true, roadmap: true },
    ...overrides,
  }) as unknown as IProjectViewModel;

const keysFor = (overrides: Partial<IProjectViewModel>) =>
  getFilteredTabItems(session, project(overrides), true).map(item => item.key);

describe('getFilteredTabItems — Waymark tab', () => {
  it('shows the Waymark tab to someone on the Waymark list', () => {
    expect(keysFor({ waymark_access: true })).toContain('waymark');
  });

  it('shows it to an Owner or Admin who is not on the list, so they can choose who is', () => {
    expect(keysFor({ waymark_access: false, waymark_can_manage: true })).toContain('waymark');
  });

  it('hides it from everyone else, including when the flag is missing', () => {
    expect(keysFor({ waymark_access: false })).not.toContain('waymark');
    expect(keysFor({})).not.toContain('waymark');
  });

  it('hides it from phase-only access and from guests even when the flag is set', () => {
    expect(keysFor({ waymark_access: true, is_phase_only: true })).not.toContain('waymark');
    expect(keysFor({ waymark_access: true, is_guest: true })).not.toContain('waymark');
  });

  it('keeps the other tabs when it is shown', () => {
    expect(keysFor({ waymark_access: true })).toEqual(
      expect.arrayContaining(['tasks-list', 'board', 'reference', 'waymark'])
    );
  });
});
