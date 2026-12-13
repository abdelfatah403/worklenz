import { afterEach, describe, expect, it, vi } from 'vitest';
import { UNDO_LIMIT, UndoEntry, UndoStack, clearUndoStack, getUndoStack } from './undo-stack';

const entry = (label: string, overrides: Partial<UndoEntry> = {}): UndoEntry => ({
  label,
  undo: vi.fn(async () => undefined),
  redo: vi.fn(async () => undefined),
  ...overrides,
});

afterEach(() => clearUndoStack('p1'));

describe('UndoStack', () => {
  it('undoes the most recent action first', async () => {
    const stack = new UndoStack();
    const first = entry('first');
    const second = entry('second');
    stack.push(first);
    stack.push(second);
    expect(stack.getSnapshot()).toMatchObject({ canUndo: true, undoLabel: 'second', canRedo: false });

    expect(await stack.undo()).toEqual({ status: 'done', label: 'second' });
    expect(second.undo).toHaveBeenCalledTimes(1);
    expect(first.undo).not.toHaveBeenCalled();
    expect(stack.getSnapshot()).toMatchObject({ undoLabel: 'first', canRedo: true, redoLabel: 'second' });
  });

  it('keeps only the last actions', () => {
    const stack = new UndoStack();
    for (let index = 0; index < UNDO_LIMIT + 5; index += 1) stack.push(entry(`a${index}`));
    expect(stack.size).toBe(UNDO_LIMIT);
    expect(stack.getSnapshot().undoLabel).toBe(`a${UNDO_LIMIT + 4}`);
  });

  it('drops an entry whose undo fails and never applies it again', async () => {
    const stack = new UndoStack();
    const failing = entry('stale', { undo: vi.fn(async () => { throw new Error('UNDO_STALE'); }) });
    stack.push(entry('ok'));
    stack.push(failing);

    const result = await stack.undo();
    expect(result).toMatchObject({ status: 'failed', label: 'stale' });
    expect(stack.has(failing)).toBe(false);
    // not redoable either
    expect(stack.getSnapshot()).toMatchObject({ canRedo: false, undoLabel: 'ok' });
    await stack.undo();
    expect(failing.undo).toHaveBeenCalledTimes(1);
  });

  it('reports an empty stack and refuses to run two undos at once', async () => {
    const stack = new UndoStack();
    expect(await stack.undo()).toEqual({ status: 'empty' });
    expect(await stack.redo()).toEqual({ status: 'empty' });

    let release: () => void = () => undefined;
    const slow = entry('slow', { undo: vi.fn(() => new Promise<void>(resolve => { release = resolve; })) });
    stack.push(entry('other'));
    stack.push(slow);
    const running = stack.undo();
    expect(stack.getSnapshot().busy).toBe(true);
    expect(await stack.undo()).toEqual({ status: 'busy' });
    release();
    await running;
    expect(stack.getSnapshot()).toMatchObject({ busy: false, undoLabel: 'other' });
  });

  it('undoes a specific entry from its toast, once', async () => {
    const stack = new UndoStack();
    const older = entry('older');
    stack.push(older);
    stack.push(entry('newer'));
    expect(await stack.undo(older)).toEqual({ status: 'done', label: 'older' });
    expect(await stack.undo(older)).toEqual({ status: 'empty' });
    expect(older.undo).toHaveBeenCalledTimes(1);
    expect(stack.getSnapshot().undoLabel).toBe('newer');
  });

  it('redo performs the action again, which records a fresh undo entry', async () => {
    const stack = new UndoStack();
    const again = entry('again');
    const original = entry('paste', {
      redo: vi.fn(async () => {
        stack.push(again);
      }),
    });
    const earlier = entry('earlier');
    stack.push(earlier);
    stack.push(original);
    await stack.undo(); // paste
    await stack.undo(); // earlier
    expect(stack.getSnapshot()).toMatchObject({ canUndo: false, redoLabel: 'earlier' });

    expect(await stack.redo()).toEqual({ status: 'done', label: 'earlier' });
    // redoing does not throw away what is still redoable
    expect(stack.getSnapshot()).toMatchObject({ canRedo: true, redoLabel: 'paste' });
    await stack.redo();
    expect(original.redo).toHaveBeenCalledTimes(1);
    expect(stack.getSnapshot()).toMatchObject({ canRedo: false, undoLabel: 'again' });
  });

  it('a new action clears what could be redone', async () => {
    const stack = new UndoStack();
    stack.push(entry('one'));
    await stack.undo();
    expect(stack.getSnapshot().canRedo).toBe(true);
    stack.push(entry('two'));
    expect(stack.getSnapshot().canRedo).toBe(false);
  });

  it('an entry without redo is not redoable; a failed redo is reported', async () => {
    const stack = new UndoStack();
    stack.push({ label: 'delete', undo: async () => undefined });
    await stack.undo();
    expect(stack.getSnapshot().canRedo).toBe(false);

    stack.push(entry('boom', { redo: vi.fn(async () => { throw new Error('nope'); }) }));
    await stack.undo();
    expect(await stack.redo()).toMatchObject({ status: 'failed', label: 'boom' });
    expect(stack.getSnapshot().canRedo).toBe(false);
  });

  it('notifies subscribers and can be cleared', async () => {
    const stack = new UndoStack();
    const listener = vi.fn();
    const unsubscribe = stack.subscribe(listener);
    stack.push(entry('x'));
    expect(listener).toHaveBeenCalledTimes(1);
    stack.clear();
    expect(stack.getSnapshot()).toMatchObject({ canUndo: false, canRedo: false });
    unsubscribe();
    stack.push(entry('y'));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('keeps one stack per project and forgets it on leaving', () => {
    const stack = getUndoStack('p1');
    stack.push(entry('a'));
    expect(getUndoStack('p1')).toBe(stack);
    expect(getUndoStack('p2')).not.toBe(stack);
    clearUndoStack('p1');
    expect(stack.size).toBe(0);
    expect(getUndoStack('p1')).not.toBe(stack);
    clearUndoStack('p2');
  });
});
