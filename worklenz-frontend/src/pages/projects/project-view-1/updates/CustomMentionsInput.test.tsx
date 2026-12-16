import { useState } from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CustomMentionsInput from './CustomMentionsInput';

const options = [
  { key: 'u1', value: 'Sara Ahmed', label: 'Sara Ahmed' },
  { key: 'u2', value: 'Omar', label: 'Omar' },
];

const setup = async (initial: string) => {
  let current = initial;
  const Host = () => {
    const [value, setValue] = useState(initial);
    current = value;
    return (
      <CustomMentionsInput value={value} onChange={setValue} themeMode="light" options={options} />
    );
  };
  const { container } = render(<Host />);
  const editable = container.querySelector<HTMLElement>('.custom-mentions-editable')!;
  await act(() => new Promise(resolve => setTimeout(resolve, 5))); // the input settles after a render
  return { editable, getValue: () => current };
};

const putCaret = (node: Node, offset: number) => {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
};

const mentionsIn = (editable: HTMLElement) => [...editable.querySelectorAll('[data-mention]')];

/** What a phone keyboard does: no usable keydown, only the changed text and an input event. */
const deleteCharBefore = (text: Text, offset: number) => {
  text.data = text.data.slice(0, offset - 1) + text.data.slice(offset);
  putCaret(text, offset - 1);
  fireEvent.input(text.parentElement!, { inputType: 'deleteContentBackward' });
};

const backspace = (editable: HTMLElement) => {
  const event = new InputEvent('beforeinput', {
    inputType: 'deleteContentBackward',
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    editable.dispatchEvent(event);
  });
  return event;
};

describe('CustomMentionsInput deleting mentions', () => {
  // The shared test setup stubs the selection; these tests need the real one.
  beforeEach(() => {
    vi.spyOn(window, 'getSelection').mockImplementation(() => document.getSelection());
  });

  it('removes the whole mention when the space after it is deleted', async () => {
    const { editable, getValue } = await setup('@Sara Ahmed ');
    deleteCharBefore(mentionsIn(editable)[0].nextSibling as Text, 1);
    expect(mentionsIn(editable)).toHaveLength(0);
    expect(getValue()).toBe('');
    expect(editable.innerHTML).toBe('');
  });

  it('removes only the mention next to the caret', async () => {
    const { editable, getValue } = await setup('hi @Sara Ahmed @Omar ');
    deleteCharBefore(mentionsIn(editable)[1].nextSibling as Text, 1);
    expect(mentionsIn(editable).map(m => m.textContent)).toEqual(['@Sara Ahmed']);
    expect(getValue()).toBe('hi @Sara Ahmed ');
  });

  it('removes a mention the caret is right after, without leaving two spaces', async () => {
    const { editable, getValue } = await setup('hi @Omar bye');
    putCaret(mentionsIn(editable)[0].nextSibling!, 0);
    expect(backspace(editable).defaultPrevented).toBe(true);
    expect(getValue()).toBe('hi bye');
  });

  it('leaves ordinary text deletion to the browser', async () => {
    const { editable, getValue } = await setup('@Omar hello');
    const text = mentionsIn(editable)[0].nextSibling as Text;
    putCaret(text, 6);
    expect(backspace(editable).defaultPrevented).toBe(false);
    deleteCharBefore(text, 6);
    expect(getValue()).toBe('@Omar hell');
    expect(mentionsIn(editable)).toHaveLength(1);
  });
});
