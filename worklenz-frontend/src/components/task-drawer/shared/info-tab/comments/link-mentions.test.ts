import { describe, expect, it } from 'vitest';
import { linkMentions } from './link-mentions';

const sara = { user_name: 'Sara Ali', user_id: 'user-sara' };
const me = { user_name: 'Osama', user_id: 'user-me' };

describe('linkMentions', () => {
  it('makes the mention of someone else clickable, keeping the server spacing', () => {
    const html = 'hi <span class="mentions"> @Sara Ali </span> there';
    expect(linkMentions(html, [sara], 'user-me')).toBe(
      'hi <span class="mentions mentions--link" role="button" tabindex="0" data-id="user-sara"> @Sara Ali </span> there'
    );
  });

  it('leaves your own mention and unknown names alone', () => {
    const html = '<span class="mentions">@Osama</span> <span class="mentions">@Nobody</span>';
    expect(linkMentions(html, [me, sara], 'user-me')).toBe(html);
  });

  it('matches names that the HTML escapes', () => {
    const html = '<span class="mentions">@Tom &amp; Jerry</span>';
    const out = linkMentions(html, [{ user_name: 'Tom & Jerry', user_id: 'user-tj' }], 'user-me');
    expect(out).toContain('data-id="user-tj"');
  });

  it('does nothing without user ids', () => {
    const html = '<span class="mentions">@Sara Ali</span>';
    expect(linkMentions(html, [{ user_name: 'Sara Ali' }], 'user-me')).toBe(html);
  });
});
