import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const state = vi.hoisted(() => ({
  ids: undefined as string[] | null | undefined,
}));

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (root: unknown) => unknown) =>
    selector({
      projectReducer: {
        project: { task_field_permissions: { assignable_team_member_ids: state.ids } },
      },
    }),
}));

import useAssignableMemberFilter from './useAssignableMemberFilter';

describe('useAssignableMemberFilter', () => {
  beforeEach(() => {
    state.ids = undefined;
  });

  it('shows everyone when the user is not limited', () => {
    state.ids = null;
    const { result } = renderHook(() => useAssignableMemberFilter());
    expect(result.current({ id: 'outsider' })).toBe(true);
  });

  it('shows everyone when the server sends no list', () => {
    const { result } = renderHook(() => useAssignableMemberFilter());
    expect(result.current({ id: 'outsider' })).toBe(true);
  });

  it('shows a limited Team Lead only their own team', () => {
    state.ids = ['lead', 'report'];
    const { result } = renderHook(() => useAssignableMemberFilter());
    expect(result.current({ id: 'lead' })).toBe(true);
    expect(result.current({ id: 'report' })).toBe(true);
    expect(result.current({ id: 'outsider' })).toBe(false);
  });

  it('keeps people already on the task so they can be unassigned', () => {
    state.ids = ['lead'];
    const { result } = renderHook(() => useAssignableMemberFilter());
    expect(result.current({ id: 'outsider', selected: true })).toBe(true);
  });
});
