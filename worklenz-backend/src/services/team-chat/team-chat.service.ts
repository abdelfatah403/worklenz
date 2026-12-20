import { LinkPreviewService } from "../link-preview/link-preview.service";
import { randomUUID } from "crypto";

import db from "../../config/db";
import { escapeRegExp, htmlToPlainText, sanitizeCommentContent } from "../../shared/utils";
import { getPublicUrl, getRootDir } from "../../shared/storage";
import { isValidUuid } from "../../shared/validation-helpers";
import { IO } from "../../shared/io";

/**
 * Personal and group chats (Home > Inbox). Every read and write here is limited to the people in
 * team_chat_members, and a member only sees what was said since they joined.
 */

/** String socket events (not the numeric enum), so frontend and backend cannot drift. */
export const TEAM_CHAT_SOCKET = {
  MESSAGE: "team_chat:message",
  REACTION: "team_chat:reaction",
  EDITED: "team_chat:edited",
  DELETED: "team_chat:deleted",
  PIN: "team_chat:pin",
  /** Created, renamed, or its members changed: refresh the list. */
  UPDATED: "team_chat:updated",
  /** The receiver is no longer in this chat. */
  REMOVED: "team_chat:removed",
  /** The receiver archived a chat or changed a favorite on another device. */
  FLAGS: "team_chat:flags",
} as const;

export const MAX_MESSAGE_LENGTH = 10000;
export const MAX_GROUP_NAME_LENGTH = 100;
export const MAX_GROUP_MEMBERS = 250;
export const MAX_ATTACHMENTS = 20;
export const MESSAGES_PAGE_SIZE = 100;
/** How far back one jump to an old message may load. */
export const MAX_JUMP_MESSAGES = 5000;
export const MAX_SEARCH_RESULTS = 100;
export const MAX_SEARCH_LENGTH = 100;

export type TeamChatType = "direct" | "group";

/** The signed-in user's place in a chat, resolved by verify-team-chat-member. */
export interface ITeamChatAccess {
  id: string;
  type: TeamChatType;
  name: string | null;
  role: "admin" | "member";
  joined_at: string;
}

/** What a person did with a chat in their own inbox. `key` is a project, client or team chat id. */
export interface IInboxChatFlags {
  key: string;
  is_favorite: boolean;
  is_archived: boolean;
  is_muted: boolean;
}

export interface IChatAttachmentInput {
  name: string;
  key: string;
  type: string | null;
  size: number | null;
}

interface IMentionName {
  user_id?: string;
  user_name?: string | null;
}

const ATTACHMENT_FILE_REGEXP = /^[0-9a-f-]{36}\.[a-z0-9]{1,16}$/i;

/** Team members who can be chatted with: active, with an account, and not guests. */
const ELIGIBLE_MEMBER = `
  tm.active IS TRUE
  AND tm.user_id IS NOT NULL
  AND COALESCE(tm.is_guest, FALSE) IS FALSE
  AND u.is_deleted IS NOT TRUE`;

const MENTIONS_JSON = (alias: string) => `
  (SELECT COALESCE(JSON_AGG(JSON_BUILD_OBJECT('user_id', mentioned.id, 'user_name', mentioned.name)
                            ORDER BY ids.position), '[]'::JSON)
   FROM UNNEST(${alias}.mentions) WITH ORDINALITY AS ids(user_id, position)
          LEFT JOIN users mentioned ON mentioned.id = ids.user_id)`;

/** Same shape as a project comment, so the frontend thread renders both. */
const MESSAGE_FIELDS = `
  m.id,
  m.chat_id,
  m.content,
  ${MENTIONS_JSON("m")} AS mentions,
  m.created_by AS user_id,
  author.name AS created_by,
  author.avatar_url,
  m.created_at,
  m.updated_at,
  (m.edit_count > 0) AS edited,
  m.edit_count,
  m.last_edited_at,
  author.name AS last_edited_by_name,
  (SELECT COALESCE(JSON_AGG(r ORDER BY r.first_at), '[]'::JSON)
   FROM (SELECT reaction.emoji,
                COUNT(*)::INT AS count,
                MIN(reaction.created_at) AS first_at,
                JSON_AGG(JSON_BUILD_OBJECT('user_id', reaction.user_id, 'user_name', reactor.name)) AS users
         FROM team_chat_reactions reaction
                JOIN users reactor ON reactor.id = reaction.user_id
         WHERE reaction.message_id = m.id
         GROUP BY reaction.emoji) r) AS reactions,
  (m.deleted_at IS NOT NULL) AS is_deleted,
  m.hide_link_preview,
  m.reply_to_id,
  (SELECT JSON_BUILD_OBJECT(
            'id', parent.id,
            'author_name', (SELECT name FROM users WHERE id = parent.created_by),
            'content', parent.content,
            'mentions', ${MENTIONS_JSON("parent")},
            'is_deleted', parent.deleted_at IS NOT NULL)
   FROM team_chat_messages parent
   WHERE parent.id = m.reply_to_id) AS reply_to,
  m.pinned_at,
  m.pinned_by,
  (SELECT name FROM users WHERE id = m.pinned_by) AS pinned_by_name,
  (SELECT COALESCE(JSON_AGG(a ORDER BY a.created_at), '[]'::JSON)
   FROM (SELECT id, name, type, size, key, created_at
         FROM team_chat_attachments
         WHERE message_id = m.id) a) AS attachments`;

const isVoice = (attachment?: { name?: string; type?: string | null } | null): boolean =>
  !!attachment?.type?.startsWith("audio/");

export class TeamChatService {

  // ---------------------------------------------------------------- pure helpers

  public static directKey(userA: string, userB: string): string {
    return [userA.toLowerCase(), userB.toLowerCase()].sort().join(":");
  }

  /** One line for the chat list and notifications. Symbols stand in for files: no text to translate. */
  public static toPreview(
    content: string,
    mentions: IMentionName[] = [],
    attachment?: { name?: string; type?: string | null } | null,
    maxLength = 120
  ): string {
    const text = htmlToPlainText(content).replace(/\{(\d+)\}/g, (placeholder, index) => {
      const name = mentions[Number(index)]?.user_name;
      return name ? `@${name}` : placeholder;
    });
    if (text) return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
    if (!attachment) return "";
    return isVoice(attachment) ? "🎤" : `📎 ${attachment.name || ""}`.trim();
  }

  public static escapeHtml(value: string): string {
    return value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  public static cleanGroupName(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const name = value.replace(/\s+/g, " ").trim();
    return name && name.length <= MAX_GROUP_NAME_LENGTH ? name : null;
  }

  public static cleanUserIds(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((id): id is string => typeof id === "string" && isValidUuid(id)))];
  }

  /** Sanitizes a message and swaps each "@Name" for the {index} of that mention. */
  public static prepareContent(content: unknown, mentions: { id: string; name: string }[]): string {
    const clean = sanitizeCommentContent(typeof content === "string" ? content.trim() : "");
    return mentions.reduce(
      (text, mention, index) =>
        mention.name
          ? text.replace(new RegExp(`@${escapeRegExp(mention.name)}`, "g"), `{${index}}`)
          : text,
      clean
    );
  }

  public static attachmentKeyPrefix(teamId: string, chatId: string): string {
    return `${getRootDir()}/${teamId}/chats/${chatId}/`;
  }

  /** Only keys issued for this very chat: otherwise any stored file could be attached and exposed. */
  public static isOwnAttachmentKey(key: unknown, teamId: string, chatId: string): key is string {
    if (typeof key !== "string") return false;
    const prefix = this.attachmentKeyPrefix(teamId, chatId);
    return key.startsWith(prefix) && ATTACHMENT_FILE_REGEXP.test(key.slice(prefix.length));
  }

  public static cleanAttachments(value: unknown, teamId: string, chatId: string): IChatAttachmentInput[] {
    if (!Array.isArray(value)) return [];
    return value
      .filter(item => item && typeof item.name === "string" && this.isOwnAttachmentKey(item.key, teamId, chatId))
      .slice(0, MAX_ATTACHMENTS)
      .map(item => ({
        name: item.name.slice(0, 255),
        key: item.key,
        type: typeof item.type === "string" && item.type ? item.type.slice(0, 255) : null,
        size: Number.isFinite(item.size) ? Math.floor(item.size) : null,
      }));
  }

  /** Database row to API shape: hides deleted content, builds file links and the quote snippet. */
  public static toMessage(row: any) {
    const { attachments, reply_to: replyTo, ...message } = row;
    if (message.is_deleted) {
      return { ...message, content: "", mentions: [], reactions: [], attachments: [], reply_to: null };
    }
    return {
      ...message,
      attachments: (attachments || []).map(({ key, ...file }: { key: string }) => ({
        ...file,
        url: getPublicUrl(key),
      })),
      reply_to: replyTo
        ? {
          id: replyTo.id,
          author_name: replyTo.author_name,
          is_deleted: replyTo.is_deleted,
          content_snippet: replyTo.is_deleted ? "" : this.toPreview(replyTo.content, replyTo.mentions, null, 150),
        }
        : null,
    };
  }

  // ---------------------------------------------------------------- people and chats

  public static async getPeople(teamId: string, userId: string) {
    const result = await db.query(
      `SELECT u.id, u.name, u.avatar_url, jt.name AS job_title
       FROM team_members tm
              JOIN users u ON u.id = tm.user_id
              LEFT JOIN job_titles jt ON jt.id = tm.job_title_id
       WHERE tm.team_id = $1 AND u.id <> $2 AND ${ELIGIBLE_MEMBER}
       ORDER BY LOWER(u.name)`,
      [teamId, userId]
    );
    return result.rows;
  }

  /** The given users, minus anyone who can't be chatted with in this team. */
  public static async filterEligible(teamId: string, userIds: string[]): Promise<string[]> {
    if (!userIds.length) return [];
    const result = await db.query(
      `SELECT DISTINCT u.id
       FROM team_members tm
              JOIN users u ON u.id = tm.user_id
       WHERE tm.team_id = $1 AND u.id = ANY($2::UUID[]) AND ${ELIGIBLE_MEMBER}`,
      [teamId, userIds]
    );
    return result.rows.map(row => row.id);
  }

  public static async getAccess(
    teamId: string,
    userId: string,
    id: string,
    by: "chat" | "message"
  ): Promise<ITeamChatAccess | null> {
    const result = await db.query(
      `SELECT c.id, c.type, c.name, me.role, me.joined_at::TEXT AS joined_at
       FROM team_chats c
              JOIN team_chat_members me ON me.chat_id = c.id AND me.user_id = $2
              JOIN team_members tm ON tm.team_id = c.team_id AND tm.user_id = me.user_id AND tm.active IS TRUE
              ${by === "message"
        ? "JOIN team_chat_messages m ON m.chat_id = c.id AND m.id = $1 AND m.created_at >= me.joined_at"
        : ""}
       WHERE c.team_id = $3 ${by === "chat" ? "AND c.id = $1" : ""}
       LIMIT 1`,
      [id, userId, teamId]
    );
    return result.rows[0] || null;
  }

  /**
   * The user's chats with members, last message and unread count. A personal chat shows up once it
   * has a message; pass `chatId` to get that one chat whatever its state.
   */
  public static async getChats(teamId: string, userId: string, chatId: string | null = null) {
    const result = await db.query(
      `SELECT c.id,
              c.type,
              c.name,
              c.image_key,
              c.created_at,
              me.role AS my_role,
              (SELECT COALESCE(JSON_AGG(member ORDER BY member.role, LOWER(member.name)), '[]'::JSON)
               FROM (SELECT u.id AS user_id,
                            u.name,
                            u.avatar_url,
                            cm.role,
                            jt.name AS job_title,
                            (COALESCE(tm.active, FALSE) AND u.is_deleted IS NOT TRUE) AS is_active
                     FROM team_chat_members cm
                            JOIN users u ON u.id = cm.user_id
                            LEFT JOIN team_members tm ON tm.user_id = u.id AND tm.team_id = c.team_id
                            LEFT JOIN job_titles jt ON jt.id = tm.job_title_id
                     WHERE cm.chat_id = c.id) member) AS members,
              last.id AS last_message_id,
              last.created_at AS last_at,
              last.created_by AS author_id,
              last.author_name,
              last.content AS last_content,
              last.mentions AS last_mentions,
              last.attachment AS last_attachment,
              (SELECT COUNT(*)::INT
               FROM team_chat_messages m
               WHERE m.chat_id = c.id
                 AND m.deleted_at IS NULL
                 AND m.created_by IS DISTINCT FROM $2
                 AND m.created_at >= me.joined_at
                 AND m.created_at > me.last_read_at) AS unread_count
       FROM team_chats c
              JOIN team_chat_members me ON me.chat_id = c.id AND me.user_id = $2
              LEFT JOIN LATERAL (
                SELECT m.id,
                       m.created_at,
                       m.created_by,
                       m.content,
                       (SELECT name FROM users WHERE id = m.created_by) AS author_name,
                       ${MENTIONS_JSON("m")} AS mentions,
                       (SELECT JSON_BUILD_OBJECT('name', a.name, 'type', a.type)
                        FROM team_chat_attachments a
                        WHERE a.message_id = m.id
                        ORDER BY a.created_at
                        LIMIT 1) AS attachment
                FROM team_chat_messages m
                WHERE m.chat_id = c.id AND m.deleted_at IS NULL AND m.created_at >= me.joined_at
                ORDER BY m.created_at DESC, m.id DESC
                LIMIT 1) last ON TRUE
       WHERE c.team_id = $1
         AND CASE
               WHEN $3::UUID IS NOT NULL THEN c.id = $3::UUID
               ELSE c.type = 'group'
                 OR EXISTS (SELECT 1 FROM team_chat_messages m WHERE m.chat_id = c.id AND m.created_at >= me.joined_at)
             END
       ORDER BY COALESCE(last.created_at, c.created_at) DESC`,
      [teamId, userId, chatId]
    );

    return result.rows.map(({ last_content, last_mentions, last_attachment, image_key, ...row }) => ({
      ...row,
      image_url: image_key ? getPublicUrl(image_key) : null,
      last_preview: row.last_message_id ? this.toPreview(last_content, last_mentions, last_attachment) : "",
    }));
  }

  public static async getChat(teamId: string, userId: string, chatId: string) {
    const [chat] = await this.getChats(teamId, userId, chatId);
    return chat || null;
  }

  /** Opens the one personal chat between two people, creating it the first time. */
  public static async openDirect(teamId: string, userId: string, otherUserId: string): Promise<string> {
    const key = this.directKey(userId, otherUserId);
    const created = await db.query(
      `WITH chat AS (
         INSERT INTO team_chats (team_id, type, direct_key, created_by)
         VALUES ($1, 'direct', $2, $3)
         ON CONFLICT (team_id, direct_key) WHERE direct_key IS NOT NULL DO NOTHING
         RETURNING id),
       members AS (
         INSERT INTO team_chat_members (chat_id, user_id)
         SELECT chat.id, person.id FROM chat, UNNEST(ARRAY[$3, $4]::UUID[]) AS person(id))
       SELECT id FROM chat`,
      [teamId, key, userId, otherUserId]
    );
    if (created.rows[0]) return created.rows[0].id;

    const existing = await db.query(
      "SELECT id FROM team_chats WHERE team_id = $1 AND direct_key = $2",
      [teamId, key]
    );
    return existing.rows[0].id;
  }

  public static async createGroup(teamId: string, userId: string, name: string, memberIds: string[]): Promise<string> {
    const result = await db.query(
      `WITH chat AS (
         INSERT INTO team_chats (team_id, type, name, created_by)
         VALUES ($1, 'group', $2, $3)
         RETURNING id),
       members AS (
         INSERT INTO team_chat_members (chat_id, user_id, role)
         SELECT chat.id, person.id, CASE WHEN person.id = $3 THEN 'admin' ELSE 'member' END
         FROM chat, UNNEST($4::UUID[]) AS person(id))
       SELECT id FROM chat`,
      [teamId, name, userId, [...new Set([userId, ...memberIds])]]
    );
    return result.rows[0].id;
  }

  public static async renameGroup(chatId: string, name: string): Promise<void> {
    await db.query("UPDATE team_chats SET name = $2, updated_at = NOW() WHERE id = $1", [chatId, name]);
  }

  /** Outside the attachments' own folder level, so an image key can never be sent as an attachment. */
  public static groupImageKey(teamId: string, chatId: string, extension: string): string {
    return `${this.attachmentKeyPrefix(teamId, chatId)}image/${randomUUID()}.${extension}`;
  }

  /** Sets or clears the group's image. Returns the key it replaced, for deletion. */
  public static async setGroupImage(chatId: string, key: string | null): Promise<string | null> {
    const result = await db.query(
      `UPDATE team_chats c
       SET image_key = $2, updated_at = NOW()
       FROM (SELECT id, image_key FROM team_chats WHERE id = $1 FOR UPDATE) old
       WHERE c.id = old.id
       RETURNING old.image_key`,
      [chatId, key]
    );
    return result.rows[0]?.image_key || null;
  }

  public static async addMembers(chatId: string, userIds: string[]): Promise<void> {
    await db.query(
      `INSERT INTO team_chat_members (chat_id, user_id)
       SELECT $1, person.id FROM UNNEST($2::UUID[]) AS person(id)
       ON CONFLICT (chat_id, user_id) DO NOTHING`,
      [chatId, userIds]
    );
  }

  /** Removes a member. When no admin is left, whoever has been in the group longest takes over. */
  public static async removeMember(chatId: string, userId: string): Promise<boolean> {
    const removed = await db.query(
      "DELETE FROM team_chat_members WHERE chat_id = $1 AND user_id = $2 RETURNING user_id",
      [chatId, userId]
    );
    if (!removed.rowCount) return false;
    await db.query(
      `UPDATE team_chat_members
       SET role = 'admin'
       WHERE chat_id = $1
         AND NOT EXISTS (SELECT 1 FROM team_chat_members WHERE chat_id = $1 AND role = 'admin')
         AND user_id = (SELECT cm.user_id
                        FROM team_chat_members cm
                               JOIN team_chats c ON c.id = cm.chat_id
                               LEFT JOIN team_members tm ON tm.user_id = cm.user_id AND tm.team_id = c.team_id
                        WHERE cm.chat_id = $1
                        ORDER BY COALESCE(tm.active, FALSE) DESC, cm.joined_at, cm.user_id
                        LIMIT 1)`,
      [chatId]
    );
    return true;
  }

  /** False when the person isn't in the group, or is its only admin and would lose the role. */
  public static async setMemberRole(chatId: string, userId: string, role: "admin" | "member"): Promise<boolean> {
    const result = await db.query(
      `UPDATE team_chat_members
       SET role = $3
       WHERE chat_id = $1
         AND user_id = $2
         AND ($3 = 'admin' OR EXISTS (SELECT 1 FROM team_chat_members other
                                      WHERE other.chat_id = $1 AND other.user_id <> $2 AND other.role = 'admin'))`,
      [chatId, userId, role]
    );
    return !!result.rowCount;
  }

  public static async hasMembers(chatId: string): Promise<boolean> {
    const result = await db.query("SELECT 1 FROM team_chat_members WHERE chat_id = $1 LIMIT 1", [chatId]);
    return !!result.rowCount;
  }

  /** Deletes a group with everything in it, for everyone. Returns the storage keys to clean up. */
  public static async deleteGroup(chatId: string): Promise<string[]> {
    const files = await db.query(
      `SELECT a.key
       FROM team_chat_attachments a
              JOIN team_chat_messages m ON m.id = a.message_id
       WHERE m.chat_id = $1
       UNION ALL
       SELECT image_key FROM team_chats WHERE id = $1 AND image_key IS NOT NULL`,
      [chatId]
    );
    await db.query(
      `WITH flags AS (DELETE FROM inbox_chat_flags WHERE chat_key = $1::TEXT)
       DELETE FROM team_chats WHERE id = $1::UUID AND type = 'group'`,
      [chatId]
    );
    return files.rows.map(row => row.key);
  }

  /**
   * Deletes a personal chat for this person only: they start over from now, like a new member. The
   * chat leaves their list until someone writes in it again.
   */
  public static async clearDirect(chatId: string, userId: string): Promise<void> {
    await db.query(
      `WITH flags AS (DELETE FROM inbox_chat_flags WHERE chat_key = $1::TEXT AND user_id = $2)
       UPDATE team_chat_members SET joined_at = NOW(), last_read_at = NOW()
       WHERE chat_id = $1::UUID AND user_id = $2`,
      [chatId, userId]
    );
  }

  // ---------------------------------------------------------------- archive, favorites and mute

  public static async getFlags(teamId: string, userId: string): Promise<IInboxChatFlags[]> {
    const result = await db.query(
      `SELECT chat_key AS key, is_favorite, is_archived, is_muted
       FROM inbox_chat_flags
       WHERE user_id = $1 AND team_id = $2 AND (is_favorite OR is_archived OR is_muted)`,
      [userId, teamId]
    );
    return result.rows;
  }

  /** Changes only the flags given; null keeps the stored value. */
  public static async setFlags(
    teamId: string,
    userId: string,
    key: string,
    isFavorite: boolean | null,
    isArchived: boolean | null,
    isMuted: boolean | null
  ): Promise<IInboxChatFlags> {
    const result = await db.query(
      `INSERT INTO inbox_chat_flags (user_id, team_id, chat_key, is_favorite, is_archived, is_muted)
       VALUES ($1, $2, $3, COALESCE($4::BOOLEAN, FALSE), COALESCE($5::BOOLEAN, FALSE), COALESCE($6::BOOLEAN, FALSE))
       ON CONFLICT (user_id, team_id, chat_key) DO UPDATE
         SET is_favorite = COALESCE($4::BOOLEAN, inbox_chat_flags.is_favorite),
             is_archived = COALESCE($5::BOOLEAN, inbox_chat_flags.is_archived),
             is_muted = COALESCE($6::BOOLEAN, inbox_chat_flags.is_muted),
             updated_at = NOW()
       RETURNING chat_key AS key, is_favorite, is_archived, is_muted`,
      [userId, teamId, key, isFavorite, isArchived, isMuted]
    );
    return result.rows[0];
  }

  /** Who muted a chat (a team chat or a project's). They only hear about messages that mention them. */
  public static async getMutedUserIds(key: string): Promise<Set<string>> {
    const result = await db.query("SELECT user_id FROM inbox_chat_flags WHERE chat_key = $1 AND is_muted", [key]);
    return new Set(result.rows.map(row => row.user_id));
  }

  /** Members who can still receive messages: people removed from the team drop out. */
  public static async getActiveMembers(chatId: string): Promise<{ id: string; name: string }[]> {
    const result = await db.query(
      `SELECT DISTINCT u.id, u.name
       FROM team_chat_members cm
              JOIN team_chats c ON c.id = cm.chat_id
              JOIN users u ON u.id = cm.user_id AND u.is_deleted IS NOT TRUE
              JOIN team_members tm ON tm.user_id = u.id AND tm.team_id = c.team_id AND tm.active IS TRUE
       WHERE cm.chat_id = $1`,
      [chatId]
    );
    return result.rows;
  }

  // ---------------------------------------------------------------- messages

  /**
   * A page of messages, oldest first. `before` is the id of the oldest message already shown. With
   * `until`, everything back to that message comes at once, to jump to it.
   */
  public static async getMessages(chat: ITeamChatAccess, before: string | null, until: string | null = null) {
    const result = await db.query(
      `SELECT * FROM (
         SELECT ${MESSAGE_FIELDS}
         FROM team_chat_messages m
                LEFT JOIN users author ON author.id = m.created_by
         WHERE m.chat_id = $1
           AND m.created_at >= $2::TIMESTAMPTZ
           AND ($3::UUID IS NULL
                OR (m.created_at, m.id) < (SELECT edge.created_at, edge.id
                                           FROM team_chat_messages edge
                                           WHERE edge.id = $3::UUID AND edge.chat_id = $1))
           AND ($5::UUID IS NULL
                OR (m.created_at, m.id) >= (SELECT edge.created_at, edge.id
                                            FROM team_chat_messages edge
                                            WHERE edge.id = $5::UUID AND edge.chat_id = $1))
         ORDER BY m.created_at DESC, m.id DESC
         LIMIT $4) page
       ORDER BY page.created_at, page.id`,
      [chat.id, chat.joined_at, before, until ? MAX_JUMP_MESSAGES : MESSAGES_PAGE_SIZE, until]
    );
    return LinkPreviewService.attach(result.rows.map(row => this.toMessage(row)));
  }

  /** Messages containing `query` in their text, a mentioned name or a file name. Newest first. */
  public static async searchMessages(chat: ITeamChatAccess, query: string) {
    const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
    // Message text is stored as HTML, so it holds "&amp;" where the person typed "&".
    const htmlQuery = query.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const result = await db.query(
      `SELECT m.id,
              m.created_by AS user_id,
              author.name AS created_by,
              author.avatar_url,
              m.created_at,
              m.content,
              ${MENTIONS_JSON("m")} AS mentions,
              file.attachment
       FROM team_chat_messages m
              LEFT JOIN users author ON author.id = m.created_by
              LEFT JOIN LATERAL (
                SELECT JSON_BUILD_OBJECT('name', a.name, 'type', a.type) AS attachment, TRUE AS is_match
                FROM team_chat_attachments a
                WHERE a.message_id = m.id AND a.name ILIKE $4 AND COALESCE(a.type, '') NOT LIKE 'audio/%'
                ORDER BY a.created_at
                LIMIT 1) file ON TRUE
       WHERE m.chat_id = $1
         AND m.created_at >= $2::TIMESTAMPTZ
         AND m.deleted_at IS NULL
         AND (REGEXP_REPLACE(m.content, '<[^>]*>|[{][0-9]+[}]', ' ', 'g') ILIKE $3
              OR file.is_match
              OR EXISTS (SELECT 1 FROM users mentioned
                         WHERE mentioned.id = ANY (m.mentions) AND '@' || mentioned.name ILIKE $4))
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT $5`,
      [chat.id, chat.joined_at, like(htmlQuery), like(query), MAX_SEARCH_RESULTS]
    );
    return result.rows.map(({ content, mentions, attachment, ...row }) => ({
      ...row,
      // Whole text: the app cuts it around the match.
      text: [this.toPreview(content, mentions, null, MAX_MESSAGE_LENGTH), attachment && `📎 ${attachment.name}`]
        .filter(Boolean)
        .join(" "),
    }));
  }

  public static async getMessage(messageId: string) {
    const result = await db.query(
      `SELECT ${MESSAGE_FIELDS}
       FROM team_chat_messages m
              LEFT JOIN users author ON author.id = m.created_by
       WHERE m.id = $1`,
      [messageId]
    );
    return result.rows[0] ? this.toMessage(result.rows[0]) : null;
  }

  public static async getPinned(chat: ITeamChatAccess) {
    const result = await db.query(
      `SELECT ${MESSAGE_FIELDS}
       FROM team_chat_messages m
              LEFT JOIN users author ON author.id = m.created_by
       WHERE m.chat_id = $1
         AND m.pinned_at IS NOT NULL
         AND m.deleted_at IS NULL
         AND m.created_at >= $2::TIMESTAMPTZ
       ORDER BY m.pinned_at DESC`,
      [chat.id, chat.joined_at]
    );
    return result.rows.map(row => ({
      id: row.id,
      user_id: row.user_id,
      created_by: row.created_by,
      avatar_url: row.avatar_url,
      created_at: row.created_at,
      pinned_at: row.pinned_at,
      pinned_by: row.pinned_by,
      pinned_by_name: row.pinned_by_name,
      content_preview: this.toPreview(row.content, row.mentions, row.attachments?.[0], 200),
    }));
  }

  public static async createMessage(input: {
    chatId: string;
    userId: string;
    content: string;
    mentionIds: string[];
    replyToId: string | null;
    attachments: IChatAttachmentInput[];
    hideLinkPreview?: boolean;
  }): Promise<string> {
    const result = await db.query(
      `WITH message AS (
         INSERT INTO team_chat_messages (chat_id, created_by, content, mentions, reply_to_id, hide_link_preview)
         VALUES ($1, $2, $3, $4::UUID[], $5, $7)
         RETURNING id),
       files AS (
         INSERT INTO team_chat_attachments (message_id, name, type, size, key, created_at)
         SELECT message.id, file.value ->> 'name', file.value ->> 'type', (file.value ->> 'size')::BIGINT,
                file.value ->> 'key', NOW() + file.position * INTERVAL '1 microsecond'
         FROM message, JSONB_ARRAY_ELEMENTS($6::JSONB) WITH ORDINALITY AS file(value, position)),
       read AS (
         UPDATE team_chat_members SET last_read_at = NOW() WHERE chat_id = $1 AND user_id = $2)
       SELECT id FROM message`,
      [
        input.chatId,
        input.userId,
        input.content,
        input.mentionIds,
        input.replyToId,
        JSON.stringify(input.attachments),
        !!input.hideLinkPreview,
      ]
    );
    return result.rows[0].id;
  }

  public static async markRead(chatId: string, userId: string): Promise<void> {
    await db.query(
      "UPDATE team_chat_members SET last_read_at = NOW() WHERE chat_id = $1 AND user_id = $2",
      [chatId, userId]
    );
  }

  /** False when the message isn't the user's own, or is already deleted. */
  public static async editMessage(
    messageId: string,
    userId: string,
    content: string,
    mentionIds: string[]
  ): Promise<boolean> {
    const result = await db.query(
      `UPDATE team_chat_messages
       SET content = $3, mentions = $4::UUID[], edit_count = edit_count + 1,
           last_edited_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND created_by = $2 AND deleted_at IS NULL`,
      [messageId, userId, content, mentionIds]
    );
    return !!result.rowCount;
  }

  /**
   * Deletes the user's own message for everyone: the text, reactions and file records really go,
   * only the "message deleted" placeholder stays. Returns the storage keys to clean up, or null.
   */
  public static async deleteMessage(messageId: string, userId: string): Promise<string[] | null> {
    const result = await db.query(
      `WITH message AS (
         UPDATE team_chat_messages
         SET content = '', mentions = '{}', deleted_at = NOW(), pinned_at = NULL, pinned_by = NULL
         WHERE id = $1 AND created_by = $2 AND deleted_at IS NULL
         RETURNING id),
       files AS (
         DELETE FROM team_chat_attachments WHERE message_id IN (SELECT id FROM message) RETURNING key),
       reactions AS (
         DELETE FROM team_chat_reactions WHERE message_id IN (SELECT id FROM message))
       SELECT (SELECT id FROM message) AS id,
              (SELECT COALESCE(ARRAY_AGG(key), '{}') FROM files) AS keys`,
      [messageId, userId]
    );
    return result.rows[0]?.id ? result.rows[0].keys : null;
  }

  public static async setPinned(messageId: string, userId: string, pinned: boolean) {
    const result = await db.query(
      `UPDATE team_chat_messages
       SET pinned_at = CASE WHEN $3 THEN NOW() END,
           pinned_by = CASE WHEN $3 THEN $2::UUID END
       WHERE id = $1 AND deleted_at IS NULL
       RETURNING id, chat_id, pinned_at, pinned_by,
         (SELECT name FROM users WHERE id = team_chat_messages.pinned_by) AS pinned_by_name`,
      [messageId, userId, pinned]
    );
    return result.rows[0] || null;
  }

  public static async setReaction(messageId: string, userId: string, emoji: string, on: boolean): Promise<void> {
    await db.query(
      on
        ? `INSERT INTO team_chat_reactions (message_id, user_id, emoji)
           SELECT id, $2, $3 FROM team_chat_messages WHERE id = $1 AND deleted_at IS NULL
           ON CONFLICT DO NOTHING`
        : "DELETE FROM team_chat_reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3",
      [messageId, userId, emoji]
    );
  }

  // ---------------------------------------------------------------- live updates

  /** Reaches every device each person has open (each socket joins `user:<id>` on connect). */
  public static emitToUsers(userIds: string[], event: string, payload: unknown): void {
    for (const id of new Set(userIds)) IO.emitToRoom(`user:${id}`, event, payload);
  }

  public static async emitToChat(chatId: string, event: string, payload: unknown): Promise<void> {
    const members = await this.getActiveMembers(chatId);
    this.emitToUsers(members.map(member => member.id), event, payload);
  }
}
