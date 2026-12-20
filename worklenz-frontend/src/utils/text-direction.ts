/** Letters of the scripts written from right to left (Hebrew, Arabic and their presentation forms). */
const RTL_LETTERS = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/g;
const LATIN_LETTERS = /[A-Za-z\u00C0-\u024F]/g;
/** Parts of a message that say nothing about its language: mentions, tags and links. */
const MENTION_TAGS = /<span[^>]*\bmentions?\b[^>]*>.*?<\/span>/gi;
const TAGS_AND_LINKS = /<[^>]*>|&[a-z]+;|(?:https?:\/\/|www\.)\S+/gi;

/**
 * The direction a message reads in. `dir="auto"` only looks at the first letter, so an Arabic message
 * that starts with a name or an English word would be laid out from left to right, with its parts out of order.
 * Arabic with English terms in it counts as Arabic, even when the two are close.
 */
export const textDirection = (text: string | null | undefined, names: (string | undefined)[] = []): 'rtl' | 'ltr' => {
  if (!text) return 'ltr';
  let plain = text.replace(MENTION_TAGS, ' ').replace(TAGS_AND_LINKS, ' ');
  for (const name of names) if (name) plain = plain.split(`@${name}`).join(' ');
  const rtl = plain.match(RTL_LETTERS)?.length ?? 0;
  const latin = plain.match(LATIN_LETTERS)?.length ?? 0;
  return rtl > latin * 0.5 ? 'rtl' : 'ltr';
};

/**
 * For a name on a line of its own in a list or table: its words (and the "..." of a long one) follow its
 * language, while the line still starts next to its icon. See `[data-line]` in index.css.
 */
export const lineDirection = (text: string | null | undefined): { dir?: 'rtl'; 'data-line'?: '' } =>
  textDirection(text) === 'rtl' ? { dir: 'rtl', 'data-line': '' } : {};
