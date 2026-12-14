import { describe, expect, it } from 'vitest';

import { canCreateTopLevelTaskInGroup } from './phase-only-task-creation';

describe('canCreateTopLevelTaskInGroup', () => {
  it('does not limit anyone without a phase list (project members, flag holders)', () => {
    expect(canCreateTopLevelTaskInGroup({}, 'phase', 'any-phase')).toBe(true);
    expect(canCreateTopLevelTaskInGroup(undefined, 'status', 'todo')).toBe(true);
  });

  it('offers "Add task" only in their own phase groups when grouped by phase', () => {
    const scope = { create_task_phase_ids: ['p1', 'p2'] };
    expect(canCreateTopLevelTaskInGroup(scope, 'phase', 'p2')).toBe(true);
    expect(canCreateTopLevelTaskInGroup(scope, 'phase', 'other')).toBe(false);
    expect(canCreateTopLevelTaskInGroup(scope, 'phase', 'Unmapped')).toBe(false);
  });

  it('offers it in other groupings when they have a phase, never without one', () => {
    expect(canCreateTopLevelTaskInGroup({ create_task_phase_ids: ['p1'] }, 'status', 'todo')).toBe(true);
    expect(canCreateTopLevelTaskInGroup({ create_task_phase_ids: [] }, 'status', 'todo')).toBe(false);
  });
});
