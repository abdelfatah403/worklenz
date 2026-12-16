import { describe, expect, it } from 'vitest';
import { searchLoadedMessages, splitMatches } from './message-search';

const message = (id: string, content: string, extra = {}) =>
  ({ id, content, created_by: 'Sara', ...extra }) as any;

describe('searchLoadedMessages', () => {
  const messages = [
    message('1', '<p>Hello <b>World</b></p>'),
    message('2', 'ping {0}', { mentions: [{ user_name: 'Omar Khalid' }] }),
    message('3', '', { attachments: [{ name: 'World map.pdf', type: 'application/pdf' }] }),
    message('4', 'old world', { is_deleted: true }),
    message('5', 'a &amp; b'),
  ];
  const ids = (query: string) => searchLoadedMessages(messages, query).map(result => result.id);

  it('matches text and file names, newest first, without deleted messages', () => {
    expect(ids('world')).toEqual(['3', '1']);
  });
  it('matches mentioned names and decoded text, but not markup or placeholders', () => {
    expect(ids('@omar')).toEqual(['2']);
    expect(ids('a & b')).toEqual(['5']);
    expect(ids('<b>')).toEqual([]);
    expect(ids('{0}')).toEqual([]);
  });
  it('finds nothing for an empty query', () => {
    expect(ids('  ')).toEqual([]);
  });
});

describe('splitMatches', () => {
  it('marks every match whatever its case', () => {
    expect(splitMatches('Go go stop', 'go').filter(part => part.isMatch)).toHaveLength(2);
  });
  it('starts a long text near the match', () => {
    const parts = splitMatches(`${'x '.repeat(200)}(end)`, '(end)');
    expect(parts[0].text.startsWith('…')).toBe(true);
    expect(parts[1]).toEqual({ text: '(end)', isMatch: true });
  });
});
