import { beforeEach, describe, expect, it } from 'vitest';
import reducer, { initGroupingFromServer } from './grouping.slice';

const key = (id: string) => `worklenz.tasklist.group_by.${id}`;

describe('initGroupingFromServer', () => {
  beforeEach(() => localStorage.clear());

  it('defaults to phase when nothing explicit is stored and server value is the default status', () => {
    const state = reducer(undefined, initGroupingFromServer({ grouping: 'status', projectId: 'p1' }));
    expect(state.currentGrouping).toBe('phase');
    expect(localStorage.getItem(key('p1'))).toBeNull();
  });

  it('keeps an explicit locally stored choice', () => {
    localStorage.setItem(key('p1'), 'status');
    const state = reducer(undefined, initGroupingFromServer({ grouping: 'status', projectId: 'p1' }));
    expect(state.currentGrouping).toBe('status');
  });

  it('keeps a non-default server value', () => {
    const state = reducer(undefined, initGroupingFromServer({ grouping: 'priority', projectId: 'p1' }));
    expect(state.currentGrouping).toBe('priority');
    expect(localStorage.getItem(key('p1'))).toBe('priority');
  });
});
