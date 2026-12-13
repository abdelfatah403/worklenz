import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ snapshotValues: vi.fn(), restoreValues: vi.fn() }));
vi.mock('@/api/clipboard/clipboard.api.service', () => ({ clipboardApiService: api }));

import { buildRestoreEntry, buildRestoreRequest, takeValuesSnapshot } from './bulk-undo';

const snapshot = [
  { id: 't1', project_id: 'p1', status_id: 's1', priority_id: 'pr1', phase_id: 'ph1', start_date: null, end_date: '2026-12-20T00:00:00.000Z', assignees: ['m1', 'm2'] },
  { id: 't2', project_id: 'p1', status_id: 's2', priority_id: 'pr2', phase_id: null, start_date: '2026-12-01T00:00:00.000Z', end_date: null, assignees: [] },
];

beforeEach(() => vi.clearAllMocks());

describe('bulk undo', () => {
  it('reads the values before the change, or gives up quietly', async () => {
    api.snapshotValues.mockResolvedValueOnce({ done: true, body: snapshot });
    expect(await takeValuesSnapshot(['t1', 't2'])).toEqual(snapshot);
    api.snapshotValues.mockRejectedValueOnce(new Error('403'));
    expect(await takeValuesSnapshot(['t1'])).toBeNull();
    api.snapshotValues.mockResolvedValueOnce({ done: false, body: null });
    expect(await takeValuesSnapshot(['t1'])).toBeNull();
    expect(await takeValuesSnapshot([])).toBeNull();
    expect(api.snapshotValues).toHaveBeenCalledTimes(3);
  });

  it('puts back only the fields the action changed', () => {
    expect(buildRestoreRequest('p1', snapshot, ['status_id'])).toEqual({
      project_id: 'p1',
      tasks: [{ id: 't1', status_id: 's1' }, { id: 't2', status_id: 's2' }],
    });
    // "no phase" and "no date" are restored as null, not skipped
    expect(buildRestoreRequest('p1', snapshot, ['phase_id', 'end_date']).tasks).toEqual([
      { id: 't1', phase_id: 'ph1', end_date: '2026-12-20T00:00:00.000Z' },
      { id: 't2', phase_id: null, end_date: null },
    ]);
    expect(buildRestoreRequest('p1', snapshot, ['assignees', 'priority_id', 'start_date']).tasks[1]).toEqual({
      id: 't2', assignees: [], priority_id: 'pr2', start_date: '2026-12-01T00:00:00.000Z',
    });
  });

  it('builds an entry whose undo sends the previous values and fails when the server refuses', async () => {
    const redo = vi.fn(async () => undefined);
    const entry = buildRestoreEntry({ label: 'Status changed on 2 tasks', projectId: 'p1', snapshot, fields: ['status_id'], redo });
    api.restoreValues.mockResolvedValueOnce({ done: true });
    await entry.undo();
    expect(api.restoreValues).toHaveBeenCalledWith({ project_id: 'p1', tasks: [{ id: 't1', status_id: 's1' }, { id: 't2', status_id: 's2' }] });
    expect(entry.redo).toBe(redo);
    api.restoreValues.mockRejectedValueOnce({ response: { status: 409, data: { body: { code: 'UNDO_STALE' } } } });
    await expect(entry.undo()).rejects.toMatchObject({ response: { status: 409 } });
  });
});
