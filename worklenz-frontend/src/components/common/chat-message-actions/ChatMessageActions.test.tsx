import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ChatMessageActions from './ChatMessageActions';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, string>) => opts?.defaultValue ?? key,
  }),
}));

// jsdom has no PointerEvent; without one the events carry no coordinates or type.
class FakePointerEvent extends MouseEvent {
  pointerId: number;
  pointerType: string;
  isPrimary: boolean;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
    this.pointerType = init.pointerType ?? '';
    this.isPrimary = init.isPrimary ?? false;
  }
}

const setup = () => {
  const onReply = vi.fn();
  const onReact = vi.fn();
  render(
    <ChatMessageActions
      isMine={false}
      reactions={['👍']}
      ownReactions={[]}
      isPinned={false}
      onReact={onReact}
      onReply={onReply}
      onPinToggle={vi.fn()}
    >
      <div data-testid="bubble">
        hello <span role="slider" aria-valuenow={0} data-testid="wave" />
      </div>
    </ChatMessageActions>
  );
  return { onReply, onReact, bubble: screen.getByTestId('bubble') };
};

const at = (x: number, y: number, pointerType = 'touch') => ({
  pointerId: 1,
  isPrimary: true,
  pointerType,
  clientX: x,
  clientY: y,
});

const drag = (el: HTMLElement, dx: number, dy = 0, pointerType = 'touch') => {
  fireEvent.pointerDown(el, at(0, 0, pointerType));
  fireEvent.pointerMove(el, at(dx / 2, dy / 2, pointerType));
  fireEvent.pointerMove(el, at(dx, dy, pointerType));
  fireEvent.pointerUp(el, at(dx, dy, pointerType));
};

const sheetEmoji = () => document.querySelector('.chat-actions-sheet .chat-actions-emoji');

describe('ChatMessageActions touch gestures', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('PointerEvent', FakePointerEvent);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('replies on a full swipe right and springs back', () => {
    const { onReply, bubble } = setup();
    drag(bubble, 90);
    expect(onReply).toHaveBeenCalledTimes(1);
    expect(bubble.style.transform).toBe('');
  });

  it('ignores short, leftward, vertical and mouse drags, and waveform seeking', () => {
    const { onReply, bubble } = setup();
    drag(bubble, 40);
    drag(bubble, -90);
    drag(bubble, 60, 90);
    drag(bubble, 90, 0, 'mouse');
    drag(screen.getByTestId('wave'), 90);
    expect(onReply).not.toHaveBeenCalled();
  });

  it('opens the action sheet on press and hold, and reacts from it', () => {
    const { onReact, bubble } = setup();
    fireEvent.pointerDown(bubble, at(0, 0));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    fireEvent.click(sheetEmoji()!);
    expect(onReact).toHaveBeenCalledWith('👍');
  });

  it('does not open the sheet when the finger moves to scroll', () => {
    const { bubble } = setup();
    fireEvent.pointerDown(bubble, at(0, 0));
    fireEvent.pointerMove(bubble, at(0, 30));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(sheetEmoji()).toBeNull();
  });
});
