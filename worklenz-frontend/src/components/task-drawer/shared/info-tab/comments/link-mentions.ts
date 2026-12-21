import { ITaskComment } from '@/types/tasks/task-comments.types';

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Makes the mentions of other people clickable (they open that person's chat).
 * Runs on sanitized HTML, so the attributes it adds are its own.
 */
export const linkMentions = (html: string, mentions: ITaskComment['mentions'], currentUserId?: string) => {
  const people = (mentions || []).filter(
    mention => mention.user_id && mention.user_id !== currentUserId && (mention.user_name || mention.name)
  );
  if (!people.length) return html;
  return html.replace(/<span class="mentions">(\s*)@([^<]+?)(\s*)<\/span>/g, (span, before, name, after) => {
    // Text in serialized HTML escapes &, < and > only.
    const person = people.find(
      mention => escapeHtml(mention.user_name || mention.name || '').replace(/&quot;/g, '"') === name
    );
    if (!person) return span;
    return `<span class="mentions mentions--link" role="button" tabindex="0" data-id="${escapeHtml(person.user_id!)}">${before}@${name}${after}</span>`;
  });
};
