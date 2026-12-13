import { afterEach, describe, expect, it, vi } from 'vitest';

import { IReferenceItem } from '@/types/project/reference-board.types';
import { renderBoardToPng } from './board-export';
import { readManifestItems } from './board-utils';

interface ICall {
  op: string;
  args: unknown[];
  /** Canvas settings in force when the call was made. */
  state: Record<string, unknown>;
}

/** jsdom has no canvas: a recording stand-in shows what would be drawn and with which settings. */
const stubCanvas = (charWidth = 0.5) => {
  const calls: ICall[] = [];
  const state: Record<string, unknown> = { lineDash: [] };
  const ctx = new Proxy(
    {},
    {
      get: (_target, prop: string) => {
        if (prop === 'measureText') {
          // Every character is `charWidth` em wide in the current font.
          return (text: string) => ({
            width:
              text.length *
              parseFloat(/(\d+(\.\d+)?)px/.exec(String(state.font))?.[1] ?? '10') *
              charWidth,
          });
        }
        if (prop in state && prop !== 'lineDash') return state[prop];
        return (...args: unknown[]) => {
          if (prop === 'setLineDash') state.lineDash = args[0];
          calls.push({ op: prop, args, state: { ...state } });
        };
      },
      set: (_target, prop: string, value: unknown) => {
        state[prop] = value;
        return true;
      },
    }
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done =>
    done(new Blob(['png'], { type: 'image/png' }))
  );
  class FakePath2D {
    rect() {}
    roundRect() {}
    ellipse() {}
    moveTo() {}
    lineTo() {}
    closePath() {}
  }
  vi.stubGlobal('Path2D', FakePath2D);
  return calls;
};

const options = {
  getImage: vi.fn(),
  textColor: '#000000',
  background: '#ffffff',
  fontFamily: 'sans-serif',
};

const note = (data: IReferenceItem['data']): IReferenceItem => ({
  id: 'n',
  type: 'note',
  x: 0,
  y: 0,
  width: 200,
  height: 100,
  z_index: 1,
  data: { text: 'Facade', font_size: 16, ...data },
});

describe('board export with the new styles', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('exports an old note as before: opaque yellow, no outline, centred text', async () => {
    const calls = stubCanvas();
    await renderBoardToPng([note({})], options);
    expect(calls.find(call => call.op === 'fill')?.state.fillStyle).toBe('#fff59d');
    expect(calls.some(call => call.op === 'stroke')).toBe(false);
    const text = calls.find(call => call.op === 'fillText');
    expect(text?.state.textAlign).toBe('center');
    expect(text?.state.font).toBe('400 16px sans-serif');
  });

  it('exports the fill opacity, a dashed outline and the text alignment', async () => {
    const calls = stubCanvas();
    await renderBoardToPng(
      [
        note({
          fill_opacity: 0.4,
          border_style: 'dashed',
          stroke: '#e53935',
          stroke_width: 4,
          align: 'right',
        }),
      ],
      options
    );
    expect(calls.find(call => call.op === 'fill')?.state.fillStyle).toBe('rgba(255,245,157,0.4)');
    const outline = calls.find(call => call.op === 'stroke');
    expect(outline?.state).toMatchObject({
      strokeStyle: '#e53935',
      lineWidth: 4,
      lineDash: [12, 8],
    });
    const text = calls.find(call => call.op === 'fillText');
    expect(text?.state.textAlign).toBe('right');
    // Right-aligned text ends at the right edge of the text area, inside the outline and padding.
    expect(text?.args[1] as number).toBeLessThan(200);
    expect(text?.args[1] as number).toBeGreaterThan(150);
  });

  it('shrinks text that does not fit its box, as on the board', async () => {
    const calls = stubCanvas();
    await renderBoardToPng(
      [
        {
          ...note({ text: 'A rather long caption for this small note', font_size: 40 }),
          width: 120,
          height: 60,
        },
      ],
      options
    );
    const fonts = calls.filter(call => call.op === 'fillText').map(call => String(call.state.font));
    expect(fonts.length).toBeGreaterThan(0);
    fonts.forEach(font =>
      expect(parseFloat(/(\d+(\.\d+)?)px/.exec(font)?.[1] ?? '40')).toBeLessThan(40)
    );
  });

  it('keeps the new settings in a board file (.zip) on import', () => {
    const data = {
      text: 'Lobby',
      align: 'center',
      fill_opacity: 0.25,
      border_style: 'solid',
      stroke: '#1e88e5',
      stroke_width: 3,
    };
    const [item] = readManifestItems(
      { items: [{ type: 'shape', x: 0, y: 0, width: 10, height: 10, data }] },
      () => true
    );
    expect(item.data).toEqual(data);
  });
});
