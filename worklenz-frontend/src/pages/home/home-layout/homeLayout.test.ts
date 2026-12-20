import { describe, expect, it } from 'vitest';
import {
  addSection,
  addWidget,
  DEFAULT_HOME_LAYOUT,
  getAddableWidgets,
  getOtherAllowedColumn,
  getSingleColumnIds,
  getVisibleWidgetIds,
  isDefaultHomeLayout,
  isHeaderVisible,
  isWidgetOnPage,
  moveWidgetRelativeTo,
  moveWidgetToIndex,
  removeSection,
  removeWidget,
  resolveHomeLayout,
  setSectionHidden,
  shiftWidget,
  type HomeLayout,
} from './homeLayout';
import {
  DEFAULT_HOME_SELECTIONS,
  resolveInitialAssignedGroup,
  sanitizeHomePreferences,
} from '@/features/home-page/homePreferences.slice';

describe('resolveHomeLayout', () => {
  it('returns the default layout for missing or malformed input', () => {
    expect(resolveHomeLayout(undefined)).toEqual(DEFAULT_HOME_LAYOUT);
    expect(resolveHomeLayout('nope')).toEqual(DEFAULT_HOME_LAYOUT);
    expect(resolveHomeLayout({ columns: { main: 'x', side: 4 }, hidden: 'y' })).toEqual(
      DEFAULT_HOME_LAYOUT
    );
  });

  it('drops unknown ids and duplicates', () => {
    const layout = resolveHomeLayout({
      columns: { main: ['priorities', 'bogus', 'priorities', 'week'], side: ['todo'] },
    });
    expect(layout.columns.main).toEqual(['assistant', 'priorities', 'projects', 'week']);
    expect(layout.columns.side).toEqual(['next-up', 'needs-you', 'time', 'todo']);
  });

  it('puts back a widget missing from the saved layout, below the one it follows on the default page', () => {
    const layout = resolveHomeLayout({ columns: { main: ['priorities'], side: [] } });
    expect(layout.columns.main).toEqual(['assistant', 'week', 'priorities', 'projects']);
    expect(layout.columns.side).toEqual(['next-up', 'needs-you', 'time', 'todo']);
  });

  it('sends a widget saved in a column it is not allowed in back to its default column', () => {
    const layout = resolveHomeLayout({
      columns: { main: [], side: ['priorities', 'week', 'todo', 'needs-you', 'time'] },
    });
    expect(layout.columns.side).toEqual(['next-up', 'todo', 'needs-you', 'time']);
    expect(layout.columns.main).toEqual(['assistant', 'week', 'priorities', 'projects']);
  });

  it('keeps saved hidden widgets, Today’s Priorities included, and drops repeats and unknown ids', () => {
    const layout = resolveHomeLayout({ hidden: ['priorities', 'todo', 'todo', 'bogus'] });
    expect(layout.hidden).toEqual(['priorities', 'todo']);
  });

  it('keeps the greeting banner hidden when it was saved hidden', () => {
    expect(resolveHomeLayout({ hidden: ['greeting', 'greeting'] }).hidden).toEqual(['greeting']);
  });
});

describe('layout editing', () => {
  it('hides and shows a widget without losing its position', () => {
    const hidden = setSectionHidden(DEFAULT_HOME_LAYOUT, 'week', true);
    expect(getVisibleWidgetIds(hidden, 'main')).toEqual(['assistant', 'priorities', 'projects']);
    expect(hidden.columns.main).toEqual(['assistant', 'week', 'priorities', 'projects']);
    expect(setSectionHidden(hidden, 'week', false)).toEqual(DEFAULT_HOME_LAYOUT);
  });

  it('hides and shows the greeting banner without touching the columns', () => {
    const hidden = setSectionHidden(DEFAULT_HOME_LAYOUT, 'greeting', true);
    expect(isHeaderVisible(hidden, 'greeting')).toBe(false);
    expect(hidden.columns).toEqual(DEFAULT_HOME_LAYOUT.columns);
    expect(setSectionHidden(hidden, 'greeting', false)).toEqual(DEFAULT_HOME_LAYOUT);
  });

  it('hides Today’s Priorities like any other widget, and brings it back where it was', () => {
    const hidden = setSectionHidden(DEFAULT_HOME_LAYOUT, 'priorities', true);
    expect(getVisibleWidgetIds(hidden, 'main')).toEqual(['assistant', 'week', 'projects']);
    expect(hidden.columns.main).toEqual(['assistant', 'week', 'priorities', 'projects']);
    expect(setSectionHidden(hidden, 'priorities', false)).toEqual(DEFAULT_HOME_LAYOUT);
  });

  it('shifts a widget within its column and stops at the ends', () => {
    const down = shiftWidget(DEFAULT_HOME_LAYOUT, 'priorities', 1);
    expect(down.columns.main).toEqual(['assistant', 'week', 'projects', 'priorities']);
    expect(shiftWidget(down, 'priorities', 1)).toBe(down);
    expect(shiftWidget(DEFAULT_HOME_LAYOUT, 'assistant', -1)).toBe(DEFAULT_HOME_LAYOUT);
  });

  it('moves a widget between columns where allowed and rejects it where not', () => {
    const moved = moveWidgetToIndex(DEFAULT_HOME_LAYOUT, 'todo', 'main', 2);
    expect(moved.columns.main).toEqual(['assistant', 'week', 'todo', 'priorities', 'projects']);
    expect(moved.columns.side).toEqual(['next-up', 'needs-you', 'time']);
    expect(moveWidgetToIndex(DEFAULT_HOME_LAYOUT, 'priorities', 'side', 0)).toBe(
      DEFAULT_HOME_LAYOUT
    );
  });

  it('offers a column move only to widgets that can sit in both columns', () => {
    expect(getOtherAllowedColumn(DEFAULT_HOME_LAYOUT, 'todo')).toBe('main');
    expect(getOtherAllowedColumn(DEFAULT_HOME_LAYOUT, 'priorities')).toBeNull();
  });

  it('does not mutate the layout it is given', () => {
    const snapshot = JSON.stringify(DEFAULT_HOME_LAYOUT);
    moveWidgetToIndex(DEFAULT_HOME_LAYOUT, 'todo', 'main', 0);
    setSectionHidden(DEFAULT_HOME_LAYOUT, 'todo', true);
    expect(JSON.stringify(DEFAULT_HOME_LAYOUT)).toBe(snapshot);
    expect(isDefaultHomeLayout(DEFAULT_HOME_LAYOUT)).toBe(true);
  });
});

const OPTIONAL_IDS = ['team-today', 'waiting'] as const;

describe('optional widgets', () => {
  it('are not on the default page, so the default layout is unchanged', () => {
    expect(DEFAULT_HOME_LAYOUT.columns).toEqual({
      main: ['assistant', 'week', 'priorities', 'projects'],
      side: ['next-up', 'needs-you', 'time', 'todo'],
    });
    expect(DEFAULT_HOME_LAYOUT.hidden).toEqual([]);
  });

  it('are not appended to a layout saved before they existed', () => {
    const layout = resolveHomeLayout({
      columns: { main: ['week', 'priorities'], side: ['needs-you', 'time', 'todo'] },
    });
    for (const id of OPTIONAL_IDS) expect(isWidgetOnPage(layout, id)).toBe(false);
    expect(isDefaultHomeLayout(layout)).toBe(true);
  });

  it('are kept where the user put them, in either column', () => {
    const layout = resolveHomeLayout({
      columns: { main: ['week', 'team-today', 'priorities'], side: ['waiting', 'needs-you', 'time', 'todo'] },
    });
    expect(layout.columns.main).toEqual(['assistant', 'week', 'team-today', 'priorities', 'projects']);
    expect(layout.columns.side).toEqual(['next-up', 'waiting', 'needs-you', 'time', 'todo']);
  });

  it('drops a stale hidden entry for an optional widget that is no longer on the page', () => {
    expect(resolveHomeLayout({ hidden: ['team-today', 'todo'] }).hidden).toEqual(['todo']);
    const placed = resolveHomeLayout({ columns: { main: [], side: ['team-today'] }, hidden: ['team-today'] });
    expect(placed.hidden).toEqual(['team-today']);
  });

  it('are offered by "Add widget" until they are on the page', () => {
    expect(getAddableWidgets(DEFAULT_HOME_LAYOUT).map(w => w.id)).toEqual([...OPTIONAL_IDS]);
    const added = addWidget(DEFAULT_HOME_LAYOUT, 'team-today');
    expect(getAddableWidgets(added).map(w => w.id)).toEqual(['waiting']);
  });

  it('are offered again along with a core widget that was hidden', () => {
    const hidden = setSectionHidden(DEFAULT_HOME_LAYOUT, 'needs-you', true);
    expect(getAddableWidgets(hidden).map(w => w.id)).toEqual(['needs-you', ...OPTIONAL_IDS]);
  });
});

describe('addWidget', () => {
  it('puts a new widget at the end of its default column', () => {
    const added = addWidget(DEFAULT_HOME_LAYOUT, 'waiting');
    expect(added.columns.side).toEqual(['next-up', 'needs-you', 'time', 'todo', 'waiting']);
    expect(added.columns.main).toEqual(DEFAULT_HOME_LAYOUT.columns.main);
    expect(isWidgetOnPage(added, 'waiting')).toBe(true);
  });

  it('brings a hidden widget back where it was instead of placing it again', () => {
    const hidden = setSectionHidden(DEFAULT_HOME_LAYOUT, 'needs-you', true);
    expect(addWidget(hidden, 'needs-you')).toEqual(DEFAULT_HOME_LAYOUT);
  });

  it('leaves a widget that is already on the page alone', () => {
    expect(addWidget(DEFAULT_HOME_LAYOUT, 'todo')).toBe(DEFAULT_HOME_LAYOUT);
  });

  it('adds every optional widget exactly once', () => {
    const all = OPTIONAL_IDS.reduce(addWidget, DEFAULT_HOME_LAYOUT);
    const placed = [...all.columns.main, ...all.columns.side];
    expect(new Set(placed).size).toBe(placed.length);
    expect(placed).toHaveLength(10);
  });

  it('does not mutate the layout it is given', () => {
    const snapshot = JSON.stringify(DEFAULT_HOME_LAYOUT);
    addWidget(DEFAULT_HOME_LAYOUT, 'team-today');
    expect(JSON.stringify(DEFAULT_HOME_LAYOUT)).toBe(snapshot);
  });
});

describe('removeWidget', () => {
  it('takes an optional widget off the page entirely, back to the default layout', () => {
    const added = addWidget(DEFAULT_HOME_LAYOUT, 'team-today');
    expect(removeWidget(added, 'team-today')).toEqual(DEFAULT_HOME_LAYOUT);
    expect(isDefaultHomeLayout(removeWidget(added, 'team-today'))).toBe(true);
  });

  it('also forgets a hidden entry for an optional widget', () => {
    const hidden = setSectionHidden(addWidget(DEFAULT_HOME_LAYOUT, 'team-today'), 'team-today', true);
    expect(removeWidget(hidden, 'team-today').hidden).toEqual([]);
  });

  it('only hides a core widget, so it keeps its place for when it comes back', () => {
    const removed = removeWidget(DEFAULT_HOME_LAYOUT, 'needs-you');
    expect(removed.hidden).toEqual(['needs-you']);
    expect(removed.columns).toEqual(DEFAULT_HOME_LAYOUT.columns);
    expect(addWidget(removed, 'needs-you')).toEqual(DEFAULT_HOME_LAYOUT);
  });

  it('removes Task priorities like any core widget: hidden, keeping its place', () => {
    const removed = removeWidget(DEFAULT_HOME_LAYOUT, 'priorities');
    expect(removed.hidden).toEqual(['priorities']);
    expect(removed.columns).toEqual(DEFAULT_HOME_LAYOUT.columns);
  });
});

describe('moveWidgetRelativeTo', () => {
  const layout = addWidget(addWidget(DEFAULT_HOME_LAYOUT, 'waiting'), 'team-today');
  const side = layout.columns.side;

  it('starts from the arrangement the tests assume', () => {
    expect(side).toEqual(['next-up', 'needs-you', 'time', 'todo', 'waiting', 'team-today']);
  });

  it('puts a widget before or after another in the same column', () => {
    expect(moveWidgetRelativeTo(layout, 'waiting', 'side', 'needs-you', 'before').columns.side).toEqual([
      'next-up',
      'waiting',
      'needs-you',
      'time',
      'todo',
      'team-today',
    ]);
    expect(moveWidgetRelativeTo(layout, 'needs-you', 'side', 'todo', 'after').columns.side).toEqual([
      'next-up',
      'time',
      'todo',
      'needs-you',
      'waiting',
      'team-today',
    ]);
  });

  it('moves a widget to another column, next to a target there', () => {
    const moved = moveWidgetRelativeTo(layout, 'team-today', 'main', 'priorities', 'before');
    expect(moved.columns.main).toEqual(['assistant', 'week', 'team-today', 'priorities', 'projects']);
    expect(moved.columns.side).toEqual(['next-up', 'needs-you', 'time', 'todo', 'waiting']);
  });

  it('moves to the end of a column when there is no target, even an empty one', () => {
    expect(moveWidgetRelativeTo(layout, 'team-today', 'main', null, 'after').columns.main).toEqual([
      'assistant',
      'week',
      'priorities',
      'projects',
      'team-today',
    ]);
    const emptied: HomeLayout = { columns: { main: ['week', 'priorities', 'needs-you', 'time', 'todo'], side: [] }, hidden: [] };
    expect(moveWidgetRelativeTo(emptied, 'todo', 'side', null, 'after').columns.side).toEqual(['todo']);
  });

  it('rejects a column the widget cannot sit in', () => {
    expect(moveWidgetRelativeTo(layout, 'priorities', 'side', 'team-today', 'after')).toBe(layout);
  });

  it('returns the same layout for a move that changes nothing', () => {
    expect(moveWidgetRelativeTo(layout, 'team-today', 'side', 'waiting', 'after')).toBe(layout);
    expect(moveWidgetRelativeTo(layout, 'team-today', 'side', null, 'after')).toBe(layout);
    expect(moveWidgetRelativeTo(layout, 'team-today', 'side', 'team-today', 'after')).toBe(layout);
  });

  it('returns the same layout when the target is not in that column', () => {
    expect(moveWidgetRelativeTo(layout, 'team-today', 'main', 'waiting', 'before')).toBe(layout);
  });

  it('keeps hidden widgets in their slots', () => {
    const withHidden = setSectionHidden(layout, 'team-today', true);
    const moved = moveWidgetRelativeTo(withHidden, 'waiting', 'side', 'needs-you', 'after');
    expect(moved.columns.side).toEqual(['next-up', 'needs-you', 'waiting', 'time', 'todo', 'team-today']);
    expect(moved.hidden).toEqual(['team-today']);
  });
});

describe('adding a widget at the spot it is dropped', () => {
  // What dragging a row out of "Add widget" does: put it on the page, then move it to the drop spot.
  const dropAt = (
    layout: HomeLayout,
    id: Parameters<typeof addWidget>[1],
    column: 'main' | 'side',
    targetId: Parameters<typeof moveWidgetRelativeTo>[3],
    position: 'before' | 'after'
  ) => moveWidgetRelativeTo(addWidget(layout, id), id, column, targetId, position);

  it('lands before the widget it is dropped above, in either column', () => {
    expect(dropAt(DEFAULT_HOME_LAYOUT, 'team-today', 'side', 'needs-you', 'before').columns.side).toEqual([
      'next-up',
      'team-today',
      'needs-you',
      'time',
      'todo',
    ]);
    expect(dropAt(DEFAULT_HOME_LAYOUT, 'team-today', 'main', 'priorities', 'before').columns.main).toEqual([
      'assistant',
      'week',
      'team-today',
      'priorities',
      'projects',
    ]);
  });

  it('lands after the last widget when dropped below the column, and in an emptied column', () => {
    expect(dropAt(DEFAULT_HOME_LAYOUT, 'waiting', 'side', 'todo', 'after').columns.side).toEqual([
      'next-up',
      'needs-you',
      'time',
      'todo',
      'waiting',
    ]);
    const emptied: HomeLayout = {
      columns: { main: ['week', 'priorities', 'needs-you', 'time', 'todo'], side: [] },
      hidden: [],
    };
    expect(dropAt(emptied, 'team-today', 'side', null, 'after').columns.side).toEqual(['team-today']);
  });

  it('is on the page exactly once afterwards, and nowhere else', () => {
    const dropped = dropAt(DEFAULT_HOME_LAYOUT, 'team-today', 'main', 'week', 'after');
    const placed = [...dropped.columns.main, ...dropped.columns.side];
    expect(placed.filter(id => id === 'team-today')).toHaveLength(1);
    expect(isWidgetOnPage(dropped, 'team-today')).toBe(true);
  });

  it('brings a removed core widget back at the drop spot, not where it used to be', () => {
    const removed = removeWidget(DEFAULT_HOME_LAYOUT, 'needs-you');
    const dropped = dropAt(removed, 'needs-you', 'main', 'priorities', 'before');
    expect(dropped.hidden).toEqual([]);
    expect(dropped.columns.main).toEqual(['assistant', 'week', 'needs-you', 'priorities', 'projects']);
    expect(dropped.columns.side).toEqual(['next-up', 'time', 'todo']);
  });

  it('is refused for a column the widget cannot sit in, so nothing is added by the move', () => {
    const removed = removeWidget(DEFAULT_HOME_LAYOUT, 'week');
    // The drop logic never offers such a target; the model also refuses it, leaving the widget where addWidget put it.
    const dropped = dropAt(removed, 'week', 'side', 'todo', 'after');
    expect(dropped.columns.side).not.toContain('week');
  });
});

describe('widgets that are no longer offered', () => {
  it('leave a saved page, and the new ones take their places around what the user arranged', () => {
    const layout = resolveHomeLayout({
      columns: {
        main: ['week', 'assigned-by-me', 'priorities'],
        side: ['mentions', 'next-up', 'progress-donut', 'todo', 'continue', 'team-members'],
      },
      hidden: ['progress-donut', 'continue'],
    });
    expect(layout).toEqual(DEFAULT_HOME_LAYOUT);
  });
});

describe('getSingleColumnIds', () => {
  it('puts what to do now first and what teammates ask above the projects', () => {
    expect(getSingleColumnIds(DEFAULT_HOME_LAYOUT)).toEqual([
      'next-up',
      'assistant',
      'week',
      'priorities',
      'needs-you',
      'projects',
      'time',
      'todo',
    ]);
  });

  it('leaves out hidden widgets and otherwise keeps the order of the page', () => {
    const withoutProjects = setSectionHidden(DEFAULT_HOME_LAYOUT, 'projects', true);
    expect(getSingleColumnIds(setSectionHidden(withoutProjects, 'next-up', true))).toEqual([
      'assistant',
      'week',
      'priorities',
      'needs-you',
      'time',
      'todo',
    ]);
  });
});

describe('the numbers beside the greeting', () => {
  it('have no place in a column: a layout saved when they did keeps the rest', () => {
    const layout = resolveHomeLayout({
      columns: { main: ['stat-cards', 'priorities'], side: ['needs-you', 'time', 'todo'] },
      hidden: [],
    });
    expect(isDefaultHomeLayout(layout)).toBe(true);
  });

  it('stay hidden when they were saved hidden, and come back from "Add widget"', () => {
    const layout = resolveHomeLayout({ hidden: ['stat-cards'] });
    expect(isHeaderVisible(layout, 'stat-cards')).toBe(false);
    expect(addSection(layout, 'stat-cards')).toEqual(DEFAULT_HOME_LAYOUT);
  });
});

describe('the greeting banner as a removable section', () => {
  it('is removed by hiding it, and does not touch the columns', () => {
    const removed = removeSection(DEFAULT_HOME_LAYOUT, 'greeting');
    expect(isHeaderVisible(removed, 'greeting')).toBe(false);
    expect(removed.hidden).toEqual(['greeting']);
    expect(removed.columns).toEqual(DEFAULT_HOME_LAYOUT.columns);
  });

  it('comes back when it is added again, leaving the default layout', () => {
    const added = addSection(removeSection(DEFAULT_HOME_LAYOUT, 'greeting'), 'greeting');
    expect(added).toEqual(DEFAULT_HOME_LAYOUT);
    expect(isDefaultHomeLayout(added)).toBe(true);
  });

  it('is not offered by the widget list, which only lists widgets', () => {
    expect(getAddableWidgets(removeSection(DEFAULT_HOME_LAYOUT, 'greeting')).map(w => w.id)).toEqual([
      ...OPTIONAL_IDS,
    ]);
  });

  it('passes a widget through to addWidget / removeWidget', () => {
    const added = addSection(DEFAULT_HOME_LAYOUT, 'team-today');
    expect(added).toEqual(addWidget(DEFAULT_HOME_LAYOUT, 'team-today'));
    expect(removeSection(added, 'team-today')).toEqual(DEFAULT_HOME_LAYOUT);
  });
});

describe('pinned assigned-to-me/by-me default', () => {
  it('keeps a valid pinned group and drops anything else', () => {
    const pinnedBy = sanitizeHomePreferences({ selections: { pinnedAssignedGroup: 1 } });
    expect(pinnedBy.selections.pinnedAssignedGroup).toBe(1);
    expect(sanitizeHomePreferences({ selections: { pinnedAssignedGroup: 0 } }).selections.pinnedAssignedGroup).toBe(0);
    const reporter = sanitizeHomePreferences({ selections: { assignedGroup: 3, pinnedAssignedGroup: 3 } }).selections;
    expect([reporter.assignedGroup, reporter.pinnedAssignedGroup]).toEqual([3, 3]);
    expect(sanitizeHomePreferences({ selections: { pinnedAssignedGroup: 'x' } }).selections.pinnedAssignedGroup).toBeNull();
  });

  it('opens on the pinned group, otherwise on the one last used', () => {
    const base = DEFAULT_HOME_SELECTIONS;
    expect(resolveInitialAssignedGroup({ ...base, assignedGroup: 1, pinnedAssignedGroup: null })).toBe(1);
    expect(resolveInitialAssignedGroup({ ...base, assignedGroup: 1, pinnedAssignedGroup: 0 })).toBe(0);
  });
});

describe('sanitizeHomePreferences', () => {
  it('fills in the default tab config for preferences saved before tabs were configurable', () => {
    expect(sanitizeHomePreferences({}).tabs).toEqual({
      order: ['All', 'Today', 'Overdue', 'Upcoming', 'NoDueDate', 'Pinned'],
      hidden: [],
    });
  });

  it('falls back to defaults field by field', () => {
    const prefs = sanitizeHomePreferences({
      selections: { period: 'year', assignedGroup: 7, priorityTab: 'Nope', sort: { field: 'x' } },
    });
    expect(prefs.selections).toEqual({
      period: 'week',
      assignedGroup: 0,
      pinnedAssignedGroup: null,
      priorityTab: 'All',
      sort: null,
    });
  });

  it('keeps valid selections', () => {
    const prefs = sanitizeHomePreferences({
      selections: {
        period: 'today',
        assignedGroup: 1,
        priorityTab: 'Pinned',
        sort: { field: 'priority', order: 'desc' },
      },
    });
    expect(prefs.selections).toEqual({
      period: 'today',
      assignedGroup: 1,
      pinnedAssignedGroup: null,
      priorityTab: 'Pinned',
      sort: { field: 'priority', order: 'desc' },
    });
  });
});
