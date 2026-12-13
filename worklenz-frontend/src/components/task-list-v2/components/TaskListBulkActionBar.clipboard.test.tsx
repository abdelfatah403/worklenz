import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TaskListBulkActionBar } from './TaskListBulkActionBar';

vi.mock('@/components/task-management/OptimizedBulkActionBar', () => ({
  default: ({ onCopy, onCut }: { onCopy?: () => void; onCut?: () => void }) => (
    <div>
      {onCopy && <button onClick={onCopy}>copy</button>}
      {onCut && <button onClick={onCut}>cut</button>}
    </div>
  ),
}));

const bulkActions = { handleClearSelection: vi.fn() } as never;

describe('TaskListBulkActionBar clipboard buttons', () => {
  it('copies and cuts the current selection', () => {
    const onCopy = vi.fn();
    const onCut = vi.fn();
    render(
      <TaskListBulkActionBar selectedTaskIds={['t1', 't2', 't3']} projectId="p1" canCreateTask bulkActions={bulkActions} onCopy={onCopy} onCut={onCut} />
    );
    fireEvent.click(screen.getByText('copy'));
    fireEvent.click(screen.getByText('cut'));
    expect(onCopy).toHaveBeenCalledWith(['t1', 't2', 't3']);
    expect(onCut).toHaveBeenCalledWith(['t1', 't2', 't3']);
  });

  it('offers neither when the user may not copy or cut', () => {
    render(<TaskListBulkActionBar selectedTaskIds={['t1']} projectId="p1" canCreateTask={false} bulkActions={bulkActions} />);
    expect(screen.queryByText('copy')).toBeNull();
    expect(screen.queryByText('cut')).toBeNull();
  });
});
