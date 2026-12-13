import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', async importOriginal => {
  const original = await importOriginal<typeof import('react-i18next')>();
  const { mockUseTranslation } = await import('@/test/i18n-mock');
  return { ...original, useTranslation: mockUseTranslation };
});
vi.mock('@/components/task-list-common/move-task-project-modal/MoveTaskProjectModal', () => ({ default: () => null }));
vi.mock('@/components/task-templates/task-template-drawer', () => ({ default: () => null }));
vi.mock('@/components/taskListCommon/task-list-bulk-actions-bar/components/LabelsDropdown', () => ({ default: () => <div>labels</div> }));
vi.mock('@/components/taskListCommon/task-list-bulk-actions-bar/components/AssigneesDropdown', () => ({ default: () => <div>assignees</div> }));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ isOwnerOrAdmin: () => false, getCurrentSession: () => ({ team_id: 't' }) }),
}));
vi.mock('@/utils/subscription-utils', () => ({ isFreeUser: () => false }));
vi.mock('@/features/task-management/task-management.slice', () => ({ fetchTasksV3: () => ({ type: 'x' }) }));
vi.mock('@/features/admin-center/admin-center.slice', () => ({ toggleUpgradeModal: () => ({ type: 'y' }) }));
vi.mock('@/features/projects/bulkActions/bulkActionSlice', () => ({ selectTasks: () => ({ type: 'z' }) }));

import OptimizedBulkActionBar from './OptimizedBulkActionBar';
import { taskListUi } from '@/features/shortcuts/task-list-ui.store';

const store = configureStore({
  reducer: {
    themeReducer: () => ({ mode: 'light' }),
    taskStatusReducer: () => ({ status: [{ id: 's1', name: 'To Do', color_code: '#aaa' }] }),
    priorityReducer: () => ({ priorities: [{ id: 'pr1', name: 'High', color_code: '#f00' }] }),
    phaseReducer: () => ({ phaseList: [{ id: 'ph1', name: 'Design', color_code: '#0f0' }] }),
    projectReducer: () => ({ project: { project_type: 'general' } }),
    taskLabelsReducer: () => ({ labels: [] }),
    teamMembersReducer: () => ({ teamMembers: { data: [] } }),
    taskManagement: () => ({ entities: {}, archived: false }),
  },
});

const renderBar = (props: Partial<React.ComponentProps<typeof OptimizedBulkActionBar>> = {}) =>
  render(
    <Provider store={store}>
      <OptimizedBulkActionBar selectedTaskIds={['t1', 't2', 't3']} totalSelected={3} projectId="p1" canCreateTask {...props} />
    </Provider>
  );

describe('OptimizedBulkActionBar: Copy / Cut', () => {
  it('shows Copy and Cut buttons that call back', () => {
    const onCopy = vi.fn();
    const onCut = vi.fn();
    renderBar({ onCopy, onCut });
    fireEvent.click(screen.getByTestId('bulk-copy').querySelector('button') as HTMLButtonElement);
    fireEvent.click(screen.getByTestId('bulk-cut').querySelector('button') as HTMLButtonElement);
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onCut).toHaveBeenCalledTimes(1);
  });

  it('shows the shortcut in the tooltip of the buttons', async () => {
    renderBar({ onCopy: vi.fn(), onCut: vi.fn() });
    fireEvent.mouseEnter(screen.getByTestId('bulk-copy').querySelector('button') as HTMLButtonElement);
    expect(await screen.findByText('Copy (Ctrl+C)')).toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByTestId('bulk-cut').querySelector('button') as HTMLButtonElement);
    expect(await screen.findByText('Cut (Ctrl+X)')).toBeInTheDocument();
  });

  it('hides a button the user is not allowed to use', () => {
    renderBar({ onCopy: vi.fn() });
    expect(screen.getByTestId('bulk-copy')).toBeInTheDocument();
    expect(screen.queryByTestId('bulk-cut')).toBeNull();
  });

  it('opens the status picker when the S shortcut asks for it', async () => {
    renderBar({ onCopy: vi.fn(), onBulkStatusChange: vi.fn() });
    act(() => taskListUi.requestPicker('status'));
    expect(await screen.findByText('To Do')).toBeInTheDocument();
    expect(taskListUi.getState().picker).toBeNull();
  });
});
