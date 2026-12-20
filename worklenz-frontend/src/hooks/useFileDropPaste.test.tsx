import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { useFileDropPaste } from './useFileDropPaste';

const png = (name = 'image.png') => new File(['x'], name, { type: 'image/png' });
const transfer = (files: File[], text = '') => ({
  files,
  types: files.length ? ['Files'] : ['text/plain'],
  items: files.map(file => ({ kind: 'file', getAsFile: () => file })),
  getData: () => text,
});

const onFiles = vi.fn();
const Area = ({ disabled = false, isPageWide = false }) => {
  const { areaRef, isDragOver, dropProps } = useFileDropPaste({ onFiles, disabled, isPageWide, ignoreSelector: '.editing' });
  return (
    <>
      <div ref={areaRef} {...dropProps} data-testid="area">
        <input aria-label="message" />
        <div className="editing">
          <input aria-label="edit" />
        </div>
        {isDragOver && <p>Drop here</p>}
      </div>
      <input aria-label="elsewhere" />
    </>
  );
};

const paste = (target: Element, files: File[], text = '') => {
  const event = createEvent.paste(target, { clipboardData: transfer(files, text) });
  fireEvent(target, event);
  return event;
};

describe('useFileDropPaste', () => {
  beforeEach(() => vi.clearAllMocks());

  it('takes a pasted picture and gives a screenshot a name of its own', () => {
    render(<Area />);
    const event = paste(screen.getByLabelText('message'), [png()]);
    expect(event.defaultPrevented).toBe(true);
    expect(onFiles.mock.calls[0][0][0].name).toMatch(/^image-\d{8}-\d{6}\.png$/);
  });

  it('leaves text alone, also with the picture of it that Excel adds', () => {
    render(<Area />);
    expect(paste(screen.getByLabelText('message'), [], 'hello').defaultPrevented).toBe(false);
    expect(paste(screen.getByLabelText('message'), [png()], 'A1\tB1').defaultPrevented).toBe(false);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it('takes copied files that come with their names as text', () => {
    render(<Area />);
    paste(screen.getByLabelText('message'), [png('plan.png')], 'plan.png');
    expect(onFiles.mock.calls[0][0][0].name).toBe('plan.png');
  });

  it('only takes what is pasted in its area, or on the page when asked to', () => {
    const { rerender } = render(<Area />);
    paste(screen.getByLabelText('elsewhere'), [png()]);
    paste(screen.getByLabelText('edit'), [png()]);
    paste(document.body, [png()]);
    expect(onFiles).not.toHaveBeenCalled();
    rerender(<Area isPageWide />);
    paste(document.body, [png()]);
    expect(onFiles).toHaveBeenCalledTimes(1);
  });

  it('takes dropped files, and shows where they go', () => {
    render(<Area />);
    const area = screen.getByTestId('area');
    fireEvent.dragOver(area, { dataTransfer: transfer([png()]) });
    expect(screen.getByText('Drop here')).toBeInTheDocument();
    fireEvent.drop(area, { dataTransfer: transfer([png('a.png'), new File(['x'], 'b.mp4', { type: 'video/mp4' })]) });
    expect(onFiles.mock.calls[0][0].map((file: File) => file.name)).toEqual(['a.png', 'b.mp4']);
    expect(screen.queryByText('Drop here')).toBeNull();
  });

  it('never lets the browser open a dropped file, even when it takes none', () => {
    render(<Area disabled />);
    const area = screen.getByTestId('area');
    const event = createEvent.drop(area, { dataTransfer: transfer([png()]) });
    fireEvent(area, event);
    expect(event.defaultPrevented).toBe(true);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it('ignores a picture dragged from the page itself', () => {
    render(<Area />);
    fireEvent.dragStart(document.body);
    fireEvent.drop(screen.getByTestId('area'), { dataTransfer: transfer([png()]) });
    expect(onFiles).not.toHaveBeenCalled();
    fireEvent.dragEnd(document.body);
  });
});
