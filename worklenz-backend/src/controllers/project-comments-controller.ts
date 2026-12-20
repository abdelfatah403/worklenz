import { getUsersWanting } from "../services/notifications/notification-preferences";
import { TeamChatService } from "../services/team-chat/team-chat.service";
import { randomUUID } from "crypto";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";

import db from "../config/db";
import { ServerResponse } from "../models/server-response";
import WorklenzControllerBase from "./worklenz-controller-base";
import HandleExceptions from "../decorators/handle-exceptions";
import { escapeRegExp, getColor, slugify, sanitizeCommentContent, megabytesToBytes } from "../shared/utils";
import { HTML_TAG_REGEXP } from "../shared/constants";
import { NotificationsService } from "../services/notifications/notifications.service";
import { LinkPreviewService } from "../services/link-preview/link-preview.service";
import { IO } from "../shared/io";
import { SocketEvents } from "../socket.io/events";
import { syncProjectCommentLinks, deleteCommentLinks } from "../shared/url-extractor";
import { isValidUuid } from "../shared/validation-helpers";
import { PROJECT_ROLE_PERMISSIONS } from "../shared/organization-permissions";
import {
  getProjectRolePermissionsForPairs,
  getVisibleProjectIds,
  userProjectKey
} from "../shared/project-role-permissions";
import { buildManagesProjectMemberSql, getProjectChatParticipants } from "../shared/project-chat-access";
import {
  uploadBase64,
  getProjectCommentAttachmentKey,
  getPublicUrl,
  getRootDir,
  createPresignedUploadUrl,
  getObjectSize,
  deleteObject
} from "../shared/storage";
import { getFreePlanSettings, getUsedStorage } from "../shared/paddle-utils";
import { MAX_CHAT_UPLOAD_BYTES, MAX_CHAT_UPLOAD_LABEL, validateChatUploadMeta } from "../shared/direct-chat-upload";

// <root>/<teamId>/<projectId>/comments/<uuid>.<ext>
const COMMENT_ATTACHMENT_FILE_REGEXP = /^[0-9a-f-]{36}\.[a-z0-9]{1,16}$/i;

const getCommentAttachmentKeyPrefix = (teamId: string, projectId: string) =>
  `${getRootDir()}/${teamId}/${projectId}/comments/`;

const isOwnCommentAttachmentKey = (key: unknown, teamId: string, projectId: string): key is string => {
  if (typeof key !== "string") return false;
  const prefix = getCommentAttachmentKeyPrefix(teamId, projectId);
  return key.startsWith(prefix) && COMMENT_ATTACHMENT_FILE_REGEXP.test(key.slice(prefix.length));
};

const ALLOWED_ATTACHMENT_TYPES = [
  "image/jpeg", "image/png", "image/gif", "image/webp", "image/avif", "image/bmp", "image/heic", "image/heif",
  "video/mp4", "video/webm", "video/ogg", "video/quicktime", "video/x-msvideo", "video/x-matroska", "video/3gpp", "video/mpeg",
  // Voice messages recorded in chat, and common audio files.
  "audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/x-m4a", "audio/aac",
  "application/pdf", "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain", "text/csv"
];

interface IMention {
  id: string;
  name: string;
}

export default class ProjectCommentsController extends WorklenzControllerBase {

  private static replaceContent(messageContent: string, mentions: { id: string; name: string }[]) {
    const mentionNames = mentions.map(mention => mention.name);

    const replacedContent = mentionNames.reduce(
      (content, mentionName, index) => {
        const regex = new RegExp(`@${escapeRegExp(mentionName)}`, "g");
        return content.replace(regex, `{${index}}`);
      },
      messageContent
    );

    return replacedContent;
  }

  private static restoreMentionPlaceholders(content: string, mentions: IMention[]): string {
    if (!mentions || mentions.length === 0) return sanitizeCommentContent(content);

    let restoredContent = content;
    mentions.forEach((mention, index) => {
      restoredContent = restoredContent
        .replace(new RegExp(`\\{${index}\\}`, "g"), `@${mention.name}`)
        .replace(new RegExp(`\\[${index}\\]`, "g"), `@${mention.name}`);
    });

    return sanitizeCommentContent(restoredContent);
  }

  // Plain-text snippet for list previews and socket payloads: substitutes
  // {index} mention placeholders, strips tags, collapses whitespace.
  private static toPlainPreview(content: string, mentions?: Array<{ user_name?: string; name?: string }>, maxLength = 120): string {
    let text = content || "";
    (mentions || []).forEach((mention, index) => {
      const name = mention?.user_name || mention?.name;
      if (!name) return;
      text = text.replace(new RegExp(`\\{${index}\\}`, "g"), `@${name}`);
    });
    text = text.replace(/<br\s*\/?>/gi, " ").replace(HTML_TAG_REGEXP, "").replace(/\s+/g, " ").trim();
    return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
  }

  @HandleExceptions()
  public static async uploadAttachment(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { project_id, fileData, fileName, fileType } = req.body;
    const teamId = req.user?.team_id;

    if (!fileData || !fileName || !project_id) {
      return res.status(400).send(new ServerResponse(false, null, "File data, filename and project are required"));
    }

    const rawBase64 = fileData.includes(",") ? fileData.split(",")[1] : fileData;
    const fileSizeBytes = Math.floor((rawBase64.length * 3) / 4);
    const isVideo = typeof fileType === "string" && fileType.startsWith("video/");
    const maxSizeBytes = isVideo ? 35 * 1024 * 1024 : 10 * 1024 * 1024;
    if (fileSizeBytes > maxSizeBytes) {
      const limitMb = isVideo ? 35 : 10;
      return res.status(400).send(new ServerResponse(false, null, `File size exceeds ${limitMb}MB limit`));
    }

    if (fileType && !ALLOWED_ATTACHMENT_TYPES.includes(fileType)) {
      return res.status(400).send(new ServerResponse(false, null, "File type not allowed"));
    }

    if (req.user?.subscription_status === "free" && req.user?.owner_id) {
      const limits = await getFreePlanSettings();
      const usedStorage = await getUsedStorage(req.user.owner_id);
      if ((parseInt(usedStorage) + fileSizeBytes) > megabytesToBytes(parseInt(limits.free_tier_storage))) {
        return res.status(200).send(new ServerResponse(false, null, `Sorry, the free plan cannot exceed ${limits.free_tier_storage}MB of storage.`));
      }
    }

    const attachmentId = randomUUID();
    const ext = fileName.includes(".") ? fileName.split(".").pop() : "bin";
    const key = getProjectCommentAttachmentKey(teamId as string, project_id, attachmentId, ext);
    const dataUrl = fileData.startsWith("data:")
      ? fileData
      : `data:${fileType || "application/octet-stream"};base64,${fileData}`;
    const url = await uploadBase64(dataUrl, key);

    if (!url) {
      return res.status(500).send(new ServerResponse(false, null, "Attachment upload failed"));
    }

    return res.status(200).send(new ServerResponse(true, {
      name: fileName,
      url,
      key,
      type: fileType || null,
      size: fileSizeBytes,
    }));
  }

  /**
   * Step 1 of the direct upload flow for inbox chat attachments: returns a
   * presigned PUT URL so the browser uploads straight to object storage
   * (no body-size ceiling from Node, supports files well over 1 GB).
   */
  @HandleExceptions()
  public static async presignAttachment(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { project_id, fileName, size } = req.body;
    const teamId = req.user?.team_id;

    if (!teamId || !isValidUuid(project_id)) {
      return res.status(400).send(new ServerResponse(false, null, "Project is required"));
    }

    const meta = validateChatUploadMeta(fileName, size);
    if (meta.error) {
      return res.status(400).send(new ServerResponse(false, null, meta.error));
    }

    if (req.user?.subscription_status === "free" && req.user?.owner_id) {
      const limits = await getFreePlanSettings();
      const usedStorage = await getUsedStorage(req.user.owner_id);
      if ((parseInt(usedStorage) + size) > megabytesToBytes(parseInt(limits.free_tier_storage))) {
        return res.status(200).send(new ServerResponse(false, null, `Sorry, the free plan cannot exceed ${limits.free_tier_storage}MB of storage.`));
      }
    }

    const key = getProjectCommentAttachmentKey(teamId, project_id, randomUUID(), meta.extension);
    const uploadUrl = await createPresignedUploadUrl(key);
    if (!uploadUrl) {
      return res.status(500).send(new ServerResponse(false, null, "Failed to generate upload URL. Please try again."));
    }

    return res.status(200).send(new ServerResponse(true, { upload_url: uploadUrl, key, expires_in: 3600 }));
  }

  /**
   * Step 3 of the direct upload flow: the browser has PUT the file, so verify
   * it exists and read its real size (the declared size can't be trusted).
   */
  @HandleExceptions()
  public static async confirmAttachment(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { project_id, key, fileName, fileType } = req.body;
    const teamId = req.user?.team_id;

    if (!teamId || !isValidUuid(project_id) || !isOwnCommentAttachmentKey(key, teamId, project_id) || typeof fileName !== "string") {
      return res.status(400).send(new ServerResponse(false, null, "Invalid attachment"));
    }

    const actualSize = await getObjectSize(key);
    if (actualSize === null) {
      return res.status(400).send(new ServerResponse(false, null, "Upload verification failed. File not found in storage."));
    }

    if (actualSize > MAX_CHAT_UPLOAD_BYTES) {
      await deleteObject(key);
      return res.status(400).send(new ServerResponse(false, null, `Max file size is ${MAX_CHAT_UPLOAD_LABEL} per file.`));
    }

    return res.status(200).send(new ServerResponse(true, {
      name: fileName,
      url: getPublicUrl(key),
      key,
      type: typeof fileType === "string" && fileType ? fileType : null,
      size: actualSize,
    }));
  }

  @HandleExceptions()
  public static async create(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const userId = req.user?.id;
    const projectId = req.body.project_id;
    const teamId = req.user?.team_id;

    // Everyone taking part in the chat (members, Owners/Admins, Team Leads of members) gets the live message;
    // the in-app notification for every message goes to members and managing Team Leads only.
    const projectMembers = await getProjectChatParticipants(projectId);

    // Only members of the project can be mentioned: a mention of anyone else is dropped (the "@Name" stays as
    // plain text), however the request was made.
    const mentionableUserIds = new Set(
      projectMembers.filter(participant => participant.is_project_member).map(participant => participant.id)
    );
    const mentions: IMention[] = ((req.body.mentions || []) as IMention[]).filter(
      mention => mention?.id && mentionableUserIds.has(mention.id)
    );

    // Sanitize content to prevent XSS attacks
    let commentContent = sanitizeCommentContent(req.body.content || '');
    let previewContent = commentContent;

    // Process mentions after sanitization to ensure safe HTML
    if (mentions.length > 0) {
      commentContent = await this.replaceContent(commentContent, mentions);
      // Re-sanitize after mention processing to ensure no XSS was introduced
      commentContent = sanitizeCommentContent(commentContent);
      previewContent = this.restoreMentionPlaceholders(commentContent, mentions);
    }

    const replyToId: string | null = req.body.reply_to_id || null;
    if (replyToId) {
      if (!isValidUuid(replyToId))
        return res.status(400).send(new ServerResponse(false, null, "Invalid reply reference"));
      const parent = await db.query(
        `SELECT id FROM project_comments WHERE id = $1 AND project_id = $2 AND deleted_at IS NULL`,
        [replyToId, projectId]
      );
      if (!parent.rowCount)
        return res.status(400).send(new ServerResponse(false, null, "Invalid reply reference"));
    }

    const body = {
      project_id: projectId,
      created_by: userId,
      content: commentContent,
      mentions,
      team_id: teamId,
      reply_to_id: replyToId
    };

    const q = `SELECT create_project_comment($1) AS comment`;
    const result = await db.query(q, [JSON.stringify(body)]);
    const [data] = result.rows;

    data.comment.hide_link_preview = req.body.hide_link_preview === true;
    if (data.comment.hide_link_preview) {
      await db.query("UPDATE project_comments SET hide_link_preview = TRUE WHERE id = $1", [data.comment.id]);
    }

    // Attachments are uploaded beforehand (POST /project-comments/attachment/upload);
    // this just persists the metadata against the comment that was just created.
    // Only the storage `key` is persisted (see getPublicUrl) so the URL stays
    // reconstructible if the storage bucket/provider ever changes.
    const attachments: { name: string; key: string; type?: string; size?: number }[] = req.body.attachments || [];
    const savedAttachments = [];
    for (const attachment of attachments) {
      if (!attachment?.key || !attachment?.name) continue;
      // Only accept keys this team/project actually issued — otherwise a client
      // could attach (and later expose) any object in the bucket.
      if (!teamId || !isOwnCommentAttachmentKey(attachment.key, teamId, projectId)) continue;
      const attachmentResult = await db.query(
        `INSERT INTO project_comment_attachments (name, type, size, key, comment_id, project_id, team_id, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, name, type, size, key, created_at`,
        [attachment.name, attachment.type || null, attachment.size || null, attachment.key, data.comment.id, projectId, teamId, userId]
      );
      const { key: savedKey, ...saved } = attachmentResult.rows[0];
      savedAttachments.push({ ...saved, url: getPublicUrl(savedKey) });
    }
    data.comment.attachments = savedAttachments;

    // Extract and sync links from comment content
    if (teamId && userId) {
      void syncProjectCommentLinks(projectId, data.comment.id, teamId, commentContent, userId);
    }

    const commentMessage = `<b>${req.user?.name}</b> added a comment on <b>${data.comment.project_name}</b> (${data.comment.team_name})`;
    const mentionedUserIds = new Set((mentions || []).map(mention => mention.id).filter(Boolean));
    // Where a click on the notification lands: the Inbox conversation, scrolled to this message.
    const inboxCommentUrl = `/worklenz/home/inbox?project=${projectId}&comment=${data.comment.id}`;

    // create_project_comment() already inserted the mention notifications without a link
    // (user_notifications.comment_id references task_comments, so the project comment id cannot
    // go there); store the deep link in url so the click can reach the message.
    if (mentionedUserIds.size > 0) {
      await db.query(
        `UPDATE user_notifications
         SET url = $1
         WHERE project_id = $2
           AND notification_type_key = 'PROJECT_COMMENT_MENTION'
           AND url IS NULL
           AND user_id = ANY($3::UUID[])
           AND created_at >= $4::TIMESTAMPTZ - INTERVAL '1 minute'`,
        [inboxCommentUrl, projectId, [...mentionedUserIds], data.comment.created_at]
      );
    }

    // Enriched payload so the Inbox list can update previews/badges in place.
    // Object is truthy, so older `if (isNew)` consumers keep working.
    const newCommentPayload = {
      project_id: projectId,
      comment_id: data.comment.id,
      created_at: data.comment.created_at,
      author_id: userId,
      author_name: req.user?.name,
      preview: this.toPlainPreview(previewContent)
    };

    // Someone who muted the chat only gets the mention notification below.
    const toldOfMention = await getUsersWanting("chatMentions", "app", teamId, [...mentionedUserIds]);
    const mutedUserIds = await TeamChatService.getMutedUserIds(projectId);

    // In-app notifications only: chat is too frequent for an email per message.
    for (const member of projectMembers || []) {
      // Every open device of each participant, the author's other devices included.
      IO.emitToRoom(`user:${member.id}`, SocketEvents.NEW_PROJECT_COMMENT_RECEIVED, newCommentPayload);
      if (member.id === req.user?.id) continue;
      // A mention has a notification of its own, below.
      if (member.receives_all_messages && !mutedUserIds.has(member.id) && !toldOfMention.has(member.id)) {
        void NotificationsService.createProjectChatNotification({
          projectName: data.comment.project_name,
          userId: member.id,
          teamId: req.user?.team_id as string,
          socketId: member.socket_id as string,
          message: commentMessage,
          messageKey: "notifications.commentAdded",
          messageParams: { user: req.user?.name || "Unknown User", task: data.comment.project_name },
          notificationTypeKey: "PROJECT_COMMENT_ADDED",
          taskId: null,
          projectId,
          url: inboxCommentUrl
        });
      }
    }

    const mentionMessage = `<b>${req.user?.name}</b> has mentioned you in a comment on <b>${data.comment.project_name}</b> (${data.comment.team_name})`;
    const rdMentions = [...new Set(mentions)] as IMention[]; // remove duplicates

    for (const mention of rdMentions) {
      if (mention) {
        const member = await this.getUserDataByUserId(mention.id, projectId);
        if (!member) continue;

        NotificationsService.sendNotification({
          team: data.comment.team_name,
          receiver_socket_id: member.socket_id,
          receiver_user_id: member.id,
          message: mentionMessage,
          message_key: "notifications.mentionedInProjectComment",
          message_params: { user: req.user?.name, project: data.comment.project_name },
          notification_type_key: "PROJECT_COMMENT_MENTION",
          task_id: "",
          project_id: projectId,
          url: inboxCommentUrl,
          project: data.comment.project_name,
          project_color: member.project_color,
          team_id: req.user?.team_id as string
        });
      }
    }

    return res.status(200).send(new ServerResponse(true, data));
  }

  private static async getUserDataByUserId(informedBy: string, projectId: string) {
    const q = `
              SELECT id,
                  name,
                  email,
                  socket_id,
                  (SELECT color_code FROM projects WHERE id = $2) AS project_color
              FROM users
              WHERE id = $1
                AND users.is_deleted IS NOT TRUE;
    `;
    const result = await db.query(q, [informedBy, projectId]);
    const [data] = result.rows;
    return data;
  }

  /** Project members who can open the project: an access override or their role can shut a member out. */
  private static async getMembersList(projectId: string) {
    const q = `
            SELECT
                tm.user_id AS id,
                tm.team_id,
                (SELECT name
                FROM team_member_info_view
                WHERE team_member_info_view.team_member_id = tm.id),
                (SELECT email
                FROM team_member_info_view
                WHERE team_member_info_view.team_member_id = tm.id) AS email,
                (SELECT socket_id FROM users WHERE users.id = tm.user_id) AS socket_id
            FROM project_members
                INNER JOIN team_members tm ON project_members.team_member_id = tm.id
                LEFT JOIN users u ON tm.user_id = u.id
            WHERE project_id = $1 AND tm.user_id IS NOT NULL
              AND u.is_deleted IS NOT TRUE
            ORDER BY name
    `;
    const result = await db.query(q, [projectId]);
    if (!result.rowCount) return [];

    const granted = await getProjectRolePermissionsForPairs(
      result.rows[0].team_id,
      result.rows.map(member => ({ userId: member.id, projectId })),
      [PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT]
    );
    return result.rows
      .filter(member => granted.get(userProjectKey(member.id, projectId))?.length)
      .map(({ team_id, ...member }) => member);
  }

  /** Everyone taking part in the project chat: the "@" mention list and the "who is in this chat" list. */
  @HandleExceptions()
  public static async getChatParticipants(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const participants = await getProjectChatParticipants(req.params.id as string);
    return res.status(200).send(new ServerResponse(true, participants.map(({ socket_id: _socketId, ...participant }) => participant)));
  }

  @HandleExceptions()
  public static async getMembers(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const members = await this.getMembersList(req.params.id as string);
    return res.status(200).send(new ServerResponse(true, members || this.paginatedDatasetDefaultStruct));
  }

  @HandleExceptions()
  public static async getByProjectId(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {

    const limit = req.query.isLimit;

    // Optimized query using JOINs instead of subqueries for creator details
    const q = `
      SELECT
        pc.id,
        pc.content AS content,
        (SELECT COALESCE(JSON_AGG(rec), '[]'::JSON)
        FROM (SELECT u.id    AS user_id,
                     u.name  AS user_name,
                     u.email AS user_email
              FROM project_comment_mentions pcm
                    LEFT JOIN users u ON pcm.informed_by = u.id
              WHERE pcm.comment_id = pc.id) rec) AS mentions,
        u.id AS user_id,
        u.name AS created_by,
        u.avatar_url,
        (SELECT jt.name
         FROM team_members tm
                JOIN job_titles jt ON jt.id = tm.job_title_id
         WHERE tm.user_id = u.id
           AND tm.team_id = (SELECT team_id FROM projects WHERE id = pc.project_id)
         LIMIT 1) AS job_title,
        pc.created_at,
        pc.updated_at,
        pc.edited,
        pc.edit_count,
        pc.last_edited_at::TEXT AS last_edited_at,
        (SELECT name FROM users WHERE id = pc.last_edited_by) AS last_edited_by_name,
        get_comment_reactions(pc.id) AS reactions,
        (pc.deleted_at IS NOT NULL) AS is_deleted,
        pc.hide_link_preview,
        pc.reply_to_id,
        (CASE WHEN pc.reply_to_id IS NOT NULL THEN
          (SELECT JSON_BUILD_OBJECT(
                    'id', p2.id,
                    'author_name', (SELECT name FROM users WHERE id = p2.created_by),
                    'content_snippet', LEFT(p2.content, 150),
                    'is_deleted', p2.deleted_at IS NOT NULL,
                    'mentions', (SELECT COALESCE(JSON_AGG(rec2), '[]'::JSON)
                                FROM (SELECT u2.name AS user_name
                                      FROM project_comment_mentions pcm2
                                            LEFT JOIN users u2 ON pcm2.informed_by = u2.id
                                      WHERE pcm2.comment_id = p2.id) rec2)
                  )
          FROM project_comments p2
          WHERE p2.id = pc.reply_to_id)
        END) AS reply_to,
        pc.pinned_at,
        pc.pinned_by,
        (SELECT name FROM users WHERE id = pc.pinned_by) AS pinned_by_name,
        (SELECT COALESCE(JSON_AGG(rec3 ORDER BY rec3.created_at), '[]'::JSON)
        FROM (SELECT id, name, type, size, key, created_at
              FROM project_comment_attachments
              WHERE comment_id = pc.id) rec3) AS attachments
      FROM project_comments pc
      LEFT JOIN users u ON pc.created_by = u.id
      WHERE pc.project_id = $1 ORDER BY pc.created_at
    `;
    const result = await db.query(q, [req.params.id]);

    const data = result.rows;

    for (const comment of data) {
      // Deleted messages surface only as a placeholder — never their content.
      if (comment.is_deleted) {
        comment.content = "";
        comment.mentions = [];
        comment.reactions = [];
        comment.reply_to = null;
        comment.attachments = [];
        comment.color_code = getColor(comment.created_by);
        continue;
      }

      if (comment.reply_to) {
        comment.reply_to.content_snippet = comment.reply_to.is_deleted
          ? ""
          : this.toPlainPreview(comment.reply_to.content_snippet, comment.reply_to.mentions, 150);
        delete comment.reply_to.mentions;
      }

      if (comment.attachments?.length) {
        comment.attachments = comment.attachments.map((attachment: { key: string; [k: string]: unknown }) => {
          const { key, ...rest } = attachment;
          return { ...rest, url: getPublicUrl(key) };
        });
      }

      const { mentions } = comment;
      // Process mentions if present
      if (mentions.length > 0) {
        const placeHolders = comment.content.match(/{\d+}/g);
        if (placeHolders) {
          // Replace newlines with <br>
          comment.content = comment.content.replace(/\n/g, "</br>");

          placeHolders.forEach((placeHolder: { match: (arg0: RegExp) => string[]; }) => {
            const index = parseInt(placeHolder.match(/\d+/)[0]);
            if (index >= 0 && index < comment.mentions.length) {
              // Determine mention color - default to primary blue equivalent if not handled by CSS class
              comment.content = comment.content.replace(placeHolder, `<span class='mentions'>@${comment.mentions[index].user_name}</span>`);
            }
          });
        }
      } else {
        // Even without mentions, we should handle newlines
        comment.content = comment.content.replace(/\n/g, "</br>");
      }

      const color_code = getColor(comment.created_by);
      comment.color_code = color_code;
    }

    return res.status(200).send(new ServerResponse(true, await LinkPreviewService.attach(data)));
  }

  @HandleExceptions()
  public static async getCountByProjectId(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const q = `SELECT COUNT(*) AS total FROM project_comments WHERE project_id = $1`;
    const result = await db.query(q, [req.params.id]);
    const [data] = result.rows;
    return res.status(200).send(new ServerResponse(true, parseInt(data.total)));
  }

  @HandleExceptions()
  public static async deleteById(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const commentId = req.params.id;
    const userId = req.user?.id;

    // Soft delete (owner only) so other members see a "message deleted"
    // placeholder; reactions and edit history are retained for audit.
    const q = `
      UPDATE project_comments
      SET deleted_at = NOW(), deleted_by = $2, pinned_at = NULL, pinned_by = NULL
      WHERE id = $1 AND created_by = $2 AND deleted_at IS NULL
      RETURNING id, project_id
    `;
    const result = await db.query(q, [commentId, userId]);
    const [data] = result.rows;

    if (!data)
      return res.status(200).send(new ServerResponse(false, null, "Comment not found"));

    // Delete associated links when comment is deleted
    void deleteCommentLinks(commentId);

    const members = await this.getMembersList(data.project_id);
    for (const member of members || []) {
      IO.emitToRoom(`user:${member.id}`, SocketEvents.PROJECT_COMMENT_DELETED, {
        comment_id: data.id,
        project_id: data.project_id
      });
    }

    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async getInboxConversations(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id;
    const userId = req.user?.id;

    // Membership alone isn't enough: an access override or the role's permissions can shut a member
    // out, and opening the chat would then answer 403 (verify-project-chat-access). A Team Lead of a
    // member gets in either way.
    const visibleProjectIds = await getVisibleProjectIds(userId, teamId);

    // One row per member project that has at least one non-deleted message:
    // latest message preview + unread count (windowed to 90 days, matching
    // the Business-plan history gate).
    const q = `
      SELECT p.id,
             p.name,
             p.color_code,
             lm.comment_id AS last_comment_id,
             lm.content AS last_content,
             lm.mentions AS last_mentions,
             lm.created_at AS last_at,
             lm.author_id,
             lm.author_name,
             COALESCE(uc.cnt, 0)::INT AS unread_count
      FROM projects p
      JOIN LATERAL (
        SELECT pc.id AS comment_id,
               pc.content,
               pc.created_at,
               pc.created_by AS author_id,
               (SELECT name FROM users WHERE id = pc.created_by) AS author_name,
               (SELECT COALESCE(JSON_AGG(rec), '[]'::JSON)
                FROM (SELECT u2.name AS user_name
                      FROM project_comment_mentions pcm
                            LEFT JOIN users u2 ON pcm.informed_by = u2.id
                      WHERE pcm.comment_id = pc.id) rec) AS mentions
        FROM project_comments pc
        WHERE pc.project_id = p.id AND pc.deleted_at IS NULL
        ORDER BY pc.created_at DESC
        LIMIT 1
      ) lm ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*) AS cnt
        FROM project_comments pc
        WHERE pc.project_id = p.id
          AND pc.deleted_at IS NULL
          AND pc.created_by <> $2
          AND pc.created_at > GREATEST(
            COALESCE((SELECT last_read_at FROM project_comment_reads r
                      WHERE r.user_id = $2 AND r.project_id = p.id), '-infinity'::TIMESTAMPTZ),
            NOW() - INTERVAL '90 days')
      ) uc ON TRUE
      WHERE p.team_id = $1
        AND (p.id = ANY($3::UUID[])
             OR EXISTS (SELECT 1
                        FROM team_members tm_lead
                        WHERE tm_lead.user_id = $2
                          AND tm_lead.team_id = $1
                          AND tm_lead.active = TRUE
                          AND ${buildManagesProjectMemberSql("tm_lead.id", "p.id")}))
        AND p.deleted_at IS NULL
        AND (is_member_of_project(p.id, $2, $1)
             OR EXISTS (SELECT 1
                        FROM team_members tm_me
                                 INNER JOIN roles r_me ON r_me.id = tm_me.role_id
                        WHERE tm_me.user_id = $2
                          AND tm_me.team_id = $1
                          AND tm_me.active = TRUE
                          AND (r_me.owner IS TRUE
                               OR r_me.admin_role IS TRUE
                               OR ${buildManagesProjectMemberSql("tm_me.id", "p.id")})))
        AND NOT EXISTS (SELECT 1
                        FROM project_access_overrides pao_me
                                 INNER JOIN team_members tm_pao ON tm_pao.id = pao_me.team_member_id
                                 INNER JOIN roles r_pao ON r_pao.id = tm_pao.role_id
                        WHERE pao_me.project_id = p.id
                          AND tm_pao.user_id = $2
                          AND tm_pao.team_id = $1
                          AND pao_me.level = 'none'
                          AND r_pao.owner IS NOT TRUE
                          AND r_pao.admin_role IS NOT TRUE)
      ORDER BY lm.created_at DESC
    `;
    const result = await db.query(q, [teamId, userId, visibleProjectIds]);

    for (const row of result.rows) {
      row.last_preview = this.toPlainPreview(row.last_content || "", row.last_mentions);
      delete row.last_content;
      delete row.last_mentions;
    }

    return res.status(200).send(new ServerResponse(true, result.rows));
  }

  @HandleExceptions()
  public static async markAsRead(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const q = `
      INSERT INTO project_comment_reads (user_id, project_id)
      VALUES ($1, $2)
      ON CONFLICT (user_id, project_id) DO UPDATE SET last_read_at = NOW(), updated_at = NOW()
      RETURNING project_id, last_read_at
    `;
    const result = await db.query(q, [req.user?.id, req.params.id]);
    const [data] = result.rows;
    // Their bell notification has nothing left to tell.
    await db.query(
      `UPDATE user_notifications SET read = TRUE, updated_at = NOW()
       WHERE user_id = $1 AND project_id = $2 AND notification_type_key = 'PROJECT_COMMENT_ADDED' AND read IS FALSE`,
      [req.user?.id, req.params.id]
    );
    return res.status(200).send(new ServerResponse(true, data));
  }

  @HandleExceptions()
  public static async setPinned(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const commentId = req.params.id;
    const userId = req.user?.id;
    const pinned = !!req.body.pinned;
    const projectId = req.body.project_id;

    const q = `
      UPDATE project_comments
      SET pinned_at = CASE WHEN $3 THEN NOW() END,
          pinned_by = CASE WHEN $3 THEN $2::UUID END
      WHERE id = $1 AND project_id = $4 AND deleted_at IS NULL
      RETURNING id, project_id, pinned_at, pinned_by,
        (SELECT name FROM users WHERE id = project_comments.pinned_by) AS pinned_by_name
    `;
    const result = await db.query(q, [commentId, userId, pinned, projectId]);
    const [data] = result.rows;

    if (!data)
      return res.status(200).send(new ServerResponse(false, null, "Comment not found"));

    const payload = {
      comment_id: data.id,
      project_id: data.project_id,
      pinned: !!data.pinned_at,
      pinned_at: data.pinned_at,
      pinned_by: data.pinned_by,
      pinned_by_name: data.pinned_by_name
    };

    const members = await this.getMembersList(data.project_id);
    for (const member of members || []) {
      IO.emitToRoom(`user:${member.id}`, SocketEvents.PROJECT_COMMENT_PIN_CHANGED, payload);
    }

    return res.status(200).send(new ServerResponse(true, payload));
  }

  @HandleExceptions()
  public static async getPinnedByProjectId(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const q = `
      SELECT pc.id,
             pc.content,
             (SELECT COALESCE(JSON_AGG(rec), '[]'::JSON)
              FROM (SELECT u2.name AS user_name
                    FROM project_comment_mentions pcm
                          LEFT JOIN users u2 ON pcm.informed_by = u2.id
                    WHERE pcm.comment_id = pc.id) rec) AS mentions,
             u.id AS user_id,
             u.name AS created_by,
             u.avatar_url,
             pc.created_at,
             pc.pinned_at,
             pc.pinned_by,
             (SELECT name FROM users WHERE id = pc.pinned_by) AS pinned_by_name
      FROM project_comments pc
      LEFT JOIN users u ON pc.created_by = u.id
      WHERE pc.project_id = $1 AND pc.pinned_at IS NOT NULL AND pc.deleted_at IS NULL
      ORDER BY pc.pinned_at DESC
    `;
    const result = await db.query(q, [req.params.id]);

    for (const row of result.rows) {
      row.content_preview = this.toPlainPreview(row.content || "", row.mentions, 200);
      row.color_code = getColor(row.created_by);
      delete row.content;
      delete row.mentions;
    }

    return res.status(200).send(new ServerResponse(true, result.rows));
  }

}
