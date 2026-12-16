import { describe, expect, it } from 'vitest';
import rawCss from './home-widgets.css?raw';
import { isWidgetSurfaceTarget, WIDGET_DATA_ATTRIBUTE, WIDGET_ID_ATTRIBUTE } from './widgetInteraction';

/**
 * Regression checks for the drag grip (issue #548). jsdom does not do layout, so the CSS half of
 * this guards the rules themselves, and the DOM half guards where a drag can start.
 */

// Comments sit between rules (including right before the :has() rule), so drop them first.
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The declarations of the rule whose selector is exactly `selector`, or '' when there is none. */
const ruleBody = (selector: string): string => {
  const match = css.match(new RegExp(`(?:^|\\})\\s*${escapeRegExp(selector)}\\s*\\{([^}]*)\\}`));
  return match ? match[1] : '';
};

const html = (markup: string): HTMLElement => {
  const host = document.createElement('div');
  host.innerHTML = markup;
  document.body.appendChild(host);
  return host;
};

describe('drag grip placement (CSS)', () => {
  it('right-aligns the grip by default, with no centring left over', () => {
    const grip = ruleBody('.home-widget__grip');
    expect(grip).not.toBe('');
    expect(grip).toMatch(/right:\s*12px/);
    expect(grip).not.toMatch(/left:\s*50%/);
    expect(grip).not.toMatch(/translateX/);
  });

  it('keeps the grip decorative, so the pointer reaches the widget surface underneath', () => {
    expect(ruleBody('.home-widget__grip')).toMatch(/pointer-events:\s*none/);
  });
});

describe('where a drag can start', () => {
  const widget = html(`
    <div ${WIDGET_ID_ATTRIBUTE}="week" class="home-widget">
      <div id="grid">
        <div ${WIDGET_DATA_ATTRIBUTE} id="tile-a"><span id="tile-a-value">0</span></div>
        <div ${WIDGET_DATA_ATTRIBUTE} id="tile-b"><span id="tile-b-value">5</span></div>
      </div>
      <button class="home-widget__menu" id="menu" type="button">...</button>
    </div>`);

  it('starts a drag from the gap between tiles', () => {
    expect(isWidgetSurfaceTarget(widget.querySelector('#grid'))).toBe(true);
  });

  it('does not start a drag from a data tile', () => {
    expect(isWidgetSurfaceTarget(widget.querySelector('#tile-a'))).toBe(false);
    expect(isWidgetSurfaceTarget(widget.querySelector('#tile-b-value'))).toBe(false);
  });

  it('does not start a drag from the menu button', () => {
    expect(isWidgetSurfaceTarget(widget.querySelector('#menu'))).toBe(false);
  });
});