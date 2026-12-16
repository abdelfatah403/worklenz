import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, isGroupFolded, loadSettings, sanitizeSettings, saveSettings } from './myTasksSettings';

describe('My Tasks settings', () => {
  beforeEach(() => localStorage.clear());

  it('come back as they were left, for the same person only', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      view: 'assigned_by_me' as const,
      grouping: 'project' as const,
      sort: { field: 'priority' as const, order: 'desc' as const },
      filters: { ...DEFAULT_SETTINGS.filters, projectIds: ['p1'] },
      folded: { 'project:p1': true },
    };
    saveSettings('user-1', settings);
    expect(loadSettings('user-1')).toEqual(settings);
    expect(loadSettings('user-2')).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  });

  it('fall back to the defaults, field by field, for anything broken', () => {
    expect(
      sanitizeSettings({
        view: 'everything',
        grouping: 'project',
        sort: { field: 'colour', order: 'sideways' },
        filters: { projectIds: ['p1', 7, null], statuses: 'todo' },
        folded: { 'deadline:none': true, 'deadline:later': 'yes' },
      })
    ).toEqual({
      ...DEFAULT_SETTINGS,
      grouping: 'project',
      filters: { ...DEFAULT_SETTINGS.filters, projectIds: ['p1'] },
      folded: { 'deadline:none': true },
    });
    localStorage.setItem('worklenz.myTasks:user-1', '{broken');
    expect(loadSettings('user-1')).toEqual(DEFAULT_SETTINGS);
  });

  it('fold only big groups by themselves, never the first, and always as the user last chose', () => {
    expect(isGroupFolded({}, 'deadline:none', 30, false)).toBe(true);
    expect(isGroupFolded({}, 'deadline:none', 30, true)).toBe(false);
    expect(isGroupFolded({}, 'deadline:none', 5, false)).toBe(false);
    expect(isGroupFolded({ 'deadline:none': false }, 'deadline:none', 30, false)).toBe(false);
    expect(isGroupFolded({ 'deadline:today': true }, 'deadline:today', 1, true)).toBe(true);
  });
});
