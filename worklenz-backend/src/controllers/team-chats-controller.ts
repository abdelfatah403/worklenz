import { getUsersWanting, type NotificationKind } from "../services/notifications/notification-preferences";
import { randomUUID } from "crypto";

import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import WorklenzControllerBase from "./worklenz-controller-base";
import HandleExceptions from "../decorators/handle-exceptions";
import { NotificationsService } from "../services/notifications/notifications.service";
import {
  ITeamChatAccess,
  MAX_GROUP_MEMBERS,
  MAX_GROUP_NAME_LENGTH,
  MAX_MESSAGE_LENGTH,
  MAX_SEARCH_LENGTH,
  TEAM_CHAT_SOCKET,
  TeamChatService,
} from "../services/team-chat/team-chat.service";
import { createPresignedUploadUrl, deleteObject, getObjectSize, getPublicUrl, uploadBase64 } from "../shared/storage";
import { getFreePlanSettings, getUsedStorage } from "../shared/paddle-utils";
import { MAX_CHAT_UPLOAD_BYTES, MAX_CHAT_UPLOAD_LABEL, validateChatUploadMeta } from "../shared/direct-chat-upload";
import { log_error, megabytesToBytes } from "../shared/utils";
import { isValidUuid } from "../shared/validation-helpers";

const REACTION_EMOJIS = new Set(["👍", "❤️", "😄", "😂", "😮", "😢", "🙏", "🎉", "🚀", "👀", "🔥", "💯"]);

/** Base64 uploads are only the fallback for when direct-to-storage uploads are unavailable. */
const MAX_BASE64_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_BASE64_VIDEO_BYTES = 35 * 1024 * 1024;

/** The browser sends a 512px square, far below this. */
const MAX_GROUP_IMAGE_BYTES = 2 * 1024 * 1024;
const GROUP_IMAGE_REGEXP = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

const badRequest = (res: IWorkLenzResponse, message: string) =>
  res.status(400).send(new ServerResponse(false, null, message));

const forbidden = (res: IWorkLenzResponse, message: string) =>
  res.status(403).send(new ServerResponse(false, null, message));

/** Set by verify-team-chat-member, which runs before every handler that uses it. */
const chatOf = (res: IWorkLenzResponse): ITeamChatAccess => res.locals.teamChat;

export default class TeamChatsController extends WorklenzControllerBase {

  // ---------------------------------------------------------------- chats

  @HandleExceptions()
  public static async getPeople(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    if (req.user?.is_guest) return res.status(200).send(new ServerResponse(true, []));
    const people = await TeamChatService.getPeople(req.user?.team_id as string, req.user?.id as string);
    return res.status(200).send(new ServerResponse(true, people));
  }

  @HandleExceptions()
  public static async getChats(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const chats = await TeamChatService.getChats(req.user?.team_id as string, req.user?.id as string);
    return res.status(200).send(new ServerResponse(true, chats));
  }

  @HandleExceptions()
  public static async openDirect(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id as string;
    const userId = req.user?.id as string;
    const otherUserId = req.body.user_id;

    if (req.user?.is_guest) return forbidden(res, "Guests can't start chats");
    if (!isValidUuid(otherUserId) || otherUserId === userId) return badRequest(res, "Choose a team member");
    if (!(await TeamChatService.filterEligible(teamId, [otherUserId])).length) {
      return badRequest(res, "This person is not in your team");
    }

    const chatId = await TeamChatService.openDirect(teamId, userId, otherUserId);
    return res.status(200).send(new ServerResponse(true, await TeamChatService.getChat(teamId, userId, chatId)));
  }

  @HandleExceptions()
  public static async createGroup(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = req.user?.team_id as string;
    const userId = req.user?.id as string;

    if (req.user?.is_guest) return forbidden(res, "Guests can't start chats");
    const name = TeamChatService.cleanGroupName(req.body.name);
    if (!name) return badRequest(res, `Group name must be 1 to ${MAX_GROUP_NAME_LENGTH} characters`);

    const requested = TeamChatService.cleanUserIds(req.body.member_ids).filter(id => id !== userId);
    const memberIds = await TeamChatService.filterEligible(teamId, requested);
    if (!memberIds.length) return badRequest(res, "Add at least one team member");
    if (memberIds.length >= MAX_GROUP_MEMBERS) {
      return badRequest(res, `A group can have up to ${MAX_GROUP_MEMBERS} members`);
    }

    const chatId = await TeamChatService.createGroup(teamId, userId, name, memberIds);
    await TeamChatService.emitToChat(chatId, TEAM_CHAT_SOCKET.UPDATED, { chat_id: chatId });
    return res.status(200).send(new ServerResponse(true, await TeamChatService.getChat(teamId, userId, chatId)));
  }

  /** Sends the group's new state to the caller, and tells every member to refresh it. */
  private static async respondWithGroup(req: IWorkLenzRequest, res: IWorkLenzResponse, chatId: string) {
    await TeamChatService.emitToChat(chatId, TEAM_CHAT_SOCKET.UPDATED, { chat_id: chatId });
    const chat = await TeamChatService.getChat(req.user?.team_id as string, req.user?.id as string, chatId);
    return res.status(200).send(new ServerResponse(true, chat));
  }

  @HandleExceptions()
  public static async renameGroup(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const chat = chatOf(res);
    if (chat.type !== "group") return badRequest(res, "Only groups have a name");
    if (chat.role !== "admin") return forbidden(res, "Only group admins can do this");
    const name = TeamChatService.cleanGroupName(req.body.name);
    if (!name) return badRequest(res, `Group name must be 1 to ${MAX_GROUP_NAME_LENGTH} characters`);

    await TeamChatService.renameGroup(chat.id, name);
    return TeamChatsController.respondWithGroup(req, res, chat.id);
  }

  /** A personal chat is deleted for the caller only. A group is deleted for everyone, by its admins. */
  @HandleExceptions()
  public static async deleteChat(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const chat = chatOf(res);
    const userId = req.user?.id as string;

    if (chat.type === "direct") {
      await TeamChatService.clearDirect(chat.id, userId);
      TeamChatService.emitToUsers([userId], TEAM_CHAT_SOCKET.REMOVED, { chat_id: chat.id });
      return res.status(200).send(new ServerResponse(true, null));
    }

    if (chat.role !== "admin") return forbidden(res, "Only group admins can do this");
    const members = await TeamChatService.getActiveMembers(chat.id);
    await TeamChatsController.deleteGroupWithFiles(chat.id);
    TeamChatService.emitToUsers(members.map(member => member.id), TEAM_CHAT_SOCKET.REMOVED, { chat_id: chat.id });
    return res.status(200).send(new ServerResponse(true, null));
  }

  private static async deleteGroupWithFiles(chatId: string): Promise<void> {
    const keys = await TeamChatService.deleteGroup(chatId);
    for (const key of keys) void Promise.resolve(deleteObject(key)).catch(log_error);
  }

  @HandleExceptions()
  public static async setMemberRole(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const chat = chatOf(res);
    const userId = req.params.userId as string;
    const { role } = req.body;

    if (chat.type !== "group") return badRequest(res, "Only groups have admins");
    if (chat.role !== "admin") return forbidden(res, "Only group admins can do this");
    if (!isValidUuid(userId)) return badRequest(res, "Choose a group member");
    if (role !== "admin" && role !== "member") return badRequest(res, "Invalid role");
    if (!(await TeamChatService.setMemberRole(chat.id, userId, role))) {
      return badRequest(res, role === "admin" ? "Choose a group member" : "A group needs at least one admin");
    }
    return TeamChatsController.respondWithGroup(req, res, chat.id);
  }

  // ---------------------------------------------------------------- archive and favorites

  @HandleExceptions()
  public static async getFlags(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const flags = await TeamChatService.getFlags(req.user?.team_id as string, req.user?.id as string);
    return res.status(200).send(new ServerResponse(true, flags));
  }

  @HandleExceptions()
  public static async setFlags(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { key, is_favorite: isFavorite, is_archived: isArchived, is_muted: isMuted } = req.body;
    if (typeof key !== "string" || !key || key.length > 100) return badRequest(res, "Invalid chat");

    const userId = req.user?.id as string;
    const flags = await TeamChatService.setFlags(
      req.user?.team_id as string,
      userId,
      key,
      typeof isFavorite === "boolean" ? isFavorite : null,
      typeof isArchived === "boolean" ? isArchived : null,
      typeof isMuted === "boolean" ? isMuted : null
    );
    TeamChatService.emitToUsers([userId], TEAM_CHAT_SOCKET.FLAGS, flags);
    return res.status(200).send(new ServerResponse(true, flags));
  }

  private static async changeGroupImage(req: IWorkLenzRequest, res: IWorkLenzResponse, key: string | null) {
    const chat = chatOf(res);
    const oldKey = await TeamChatService.setGroupImage(chat.id, key);
    if (oldKey) void Promise.resolve(deleteObject(oldKey)).catch(log_error);
    return TeamChatsController.respondWithGroup(req, res, chat.id);
  }

  @HandleExceptions()
  public static async setGroupImage(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const chat = chatOf(res);
    if (chat.type !== "group") return badRequest(res, "Only groups have an image");
    if (chat.role !== "admin") return forbidden(res, "Only group admins can do this");

    const { fileData } = req.body;
    if (typeof fileData !== "string" || fileData.length * 0.75 > MAX_GROUP_IMAGE_BYTES) {
      return badRequest(res, "The image is too large");
    }
    const [, type] = GROUP_IMAGE_REGEXP.exec(fileData) || [];
    if (!type) return badRequest(res, "Choose a JPG, PNG or WebP image");

    const key = TeamChatService.groupImageKey(req.user?.team_id as string, chat.id, type === "jpeg" ? "jpg" : type);
    if (!(await uploadBase64(fileData, key))) {
      return res.status(500).send(new ServerResponse(false, null, "Image upload failed"));
    }
    return TeamChatsController.changeGroupImage(req, res, key);
  }

  @HandleExceptions()
  public static async removeGroupImage(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const chat = chatOf(res);
    if (chat.type !== "group") return badRequest(res, "Only groups have an image");
    if (chat.role !== "admin") return forbidden(res, "Only group admins can do this");
    return TeamChatsController.changeGroupImage(req, res, null);
  }

  @HandleExceptions()
  public static async addMembers(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const chat = chatOf(res);
    if (chat.type !== "group") return badRequest(res, "Only groups can have more members");
    if (chat.role !== "admin") return forbidden(res, "Only group admins can do this");

    const userIds = await TeamChatService.filterEligible(
      req.user?.team_id as string,
      TeamChatService.cleanUserIds(req.body.member_ids)
    );
    if (!userIds.length) return badRequest(res, "Add at least one team member");
    const current = await TeamChatService.getActiveMembers(chat.id);
    if (new Set([...current.map(member => member.id), ...userIds]).size > MAX_GROUP_MEMBERS) {
      return badRequest(res, `A group can have up to ${MAX_GROUP_MEMBERS} members`);
    }

    await TeamChatService.addMembers(chat.id, userIds);
    return TeamChatsController.respondWithGroup(req, res, chat.id);
  }

  /** An admin removes someone, or a member leaves (their own id). */
  @HandleExceptions()
  public static async removeMember(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const chat = chatOf(res);
    const userId = req.params.userId as string;
    const isLeaving = userId === req.user?.id;

    if (chat.type !== "group") return badRequest(res, "You can only leave a group");
    if (!isValidUuid(userId)) return badRequest(res, "Choose a group member");
    if (!isLeaving && chat.role !== "admin") return forbidden(res, "Only group admins can do this");
    if (!(await TeamChatService.removeMember(chat.id, userId))) return badRequest(res, "Choose a group member");

    TeamChatService.emitToUsers([userId], TEAM_CHAT_SOCKET.REMOVED, { chat_id: chat.id });
    if (!isLeaving) return TeamChatsController.respondWithGroup(req, res, chat.id);
    if (!(await TeamChatService.hasMembers(chat.id))) {
      await TeamChatsController.deleteGroupWithFiles(chat.id); // the last one left: nobody could ever open it
      return res.status(200).send(new ServerResponse(true, null));
    }
    await TeamChatService.emitToChat(chat.id, TEAM_CHAT_SOCKET.UPDATED, { chat_id: chat.id });
    return res.status(200).send(new ServerResponse(true, null));
  }

  @HandleExceptions()
  public static async markRead(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    await TeamChatService.markRead(chatOf(res).id, req.user?.id as string);
    return res.status(200).send(new ServerResponse(true, null));
  }

  // ---------------------------------------------------------------- messages

  @HandleExceptions()
  public static async getMessages(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { before, until } = req.query;
    if ((before && !isValidUuid(before as string)) || (until && !isValidUuid(until as string))) {
      return badRequest(res, "Invalid message reference");
    }
    const messages = await TeamChatService.getMessages(
      chatOf(res),
      (before as string) || null,
      (until as string) || null
    );
    return res.status(200).send(new ServerResponse(true, messages));
  }

  @HandleExceptions()
  public static async searchMessages(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const query = typeof req.query.q === "string" ? req.query.q.trim().slice(0, MAX_SEARCH_LENGTH) : "";
    const results = query ? await TeamChatService.searchMessages(chatOf(res), query) : [];
    return res.status(200).send(new ServerResponse(true, results));
  }

  @HandleExceptions()
  public static async getPinned(_req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    return res.status(200).send(new ServerResponse(true, await TeamChatService.getPinned(chatOf(res))));
  }

  @HandleExceptions()
  public static async createMessage(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const chat = chatOf(res);
    const teamId = req.user?.team_id as string;
    const userId = req.user?.id as string;
    const replyToId: string | null = req.body.reply_to_id || null;

    const members = await TeamChatService.getActiveMembers(chat.id);
    const memberIds = new Set(members.map(member => member.id));

    // Anyone outside the chat stays plain "@Name" text.
    const mentions: { id: string; name: string }[] = [];
    for (const mention of Array.isArray(req.body.mentions) ? req.body.mentions : []) {
      if (!memberIds.has(mention?.id) || typeof mention.name !== "string") continue;
      if (!mentions.some(item => item.id === mention.id)) mentions.push({ id: mention.id, name: mention.name });
    }

    const content = TeamChatService.prepareContent(req.body.content, mentions);
    const attachments = TeamChatService.cleanAttachments(req.body.attachments, teamId, chat.id);
    if (!content && !attachments.length) return badRequest(res, "Message is empty");
    if (content.length > MAX_MESSAGE_LENGTH) return badRequest(res, "Message is too long");

    if (replyToId) {
      const parent = isValidUuid(replyToId)
        ? await TeamChatService.getAccess(teamId, userId, replyToId, "message")
        : null;
      if (parent?.id !== chat.id) return badRequest(res, "Invalid reply reference");
    }

    const messageId = await TeamChatService.createMessage({
      chatId: chat.id,
      userId,
      content,
      mentionIds: mentions.map(mention => mention.id),
      replyToId,
      attachments,
      hideLinkPreview: req.body.hide_link_preview === true,
    });
    const message = await TeamChatService.getMessage(messageId);
    const preview = TeamChatService.toPreview(message.content, message.mentions, message.attachments[0]);

    TeamChatService.emitToUsers([...memberIds], TEAM_CHAT_SOCKET.MESSAGE, { chat_id: chat.id, message, preview });
    const muted = await TeamChatService.getMutedUserIds(chat.id);
    // Someone who doesn't want mentions still gets this as a normal message, unless the chat is muted.
    const mentioned = await getUsersWanting("chatMentions", "app", teamId, mentions.map(mention => mention.id));
    const listening = [...memberIds].filter(id => !muted.has(id) && !mentioned.has(id));
    TeamChatsController.notifyMembers(req, chat, [...mentioned], "chatMentions", messageId, preview);
    TeamChatsController.notifyMembers(req, chat, listening, chat.type === "group" ? "chatGroup" : "chatDirect", messageId, preview);

    return res.status(200).send(new ServerResponse(true, { comment: message }));
  }

  /**
   * Pop-up and browser notification only. Nothing is stored in the bell: the inbox already keeps
   * the unread count, and the text of a private chat shouldn't be copied elsewhere.
   */
  private static notifyMembers(
    req: IWorkLenzRequest,
    chat: ITeamChatAccess,
    memberIds: string[],
    kind: NotificationKind,
    messageId: string,
    preview: string
  ): void {
    const author = `<b>${TeamChatService.escapeHtml(req.user?.name || "")}</b>`;
    const source = chat.type === "group" ? `${author} · <b>${TeamChatService.escapeHtml(chat.name || "")}</b>` : author;

    for (const memberId of memberIds) {
      if (memberId === req.user?.id) continue;
      NotificationsService.sendNotification({
        receiver_socket_id: "",
        receiver_user_id: memberId,
        team: req.user?.team_name || "",
        team_id: req.user?.team_id as string,
        message: `${source}: ${TeamChatService.escapeHtml(preview)}`,
        notification_type_key: "TEAM_CHAT_MESSAGE",
        kind,
        url: `/worklenz/home/inbox?chat=${chat.id}&comment=${messageId}`,
        tag: chat.id,
      });
    }
  }

  @HandleExceptions()
  public static async editMessage(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const chat = chatOf(res);
    const messageId = req.params.id as string;
    const content = TeamChatService.prepareContent(req.body.content, []);
    if (!content) return badRequest(res, "Message is empty");
    if (content.length > MAX_MESSAGE_LENGTH) return badRequest(res, "Message is too long");

    const members = new Set((await TeamChatService.getActiveMembers(chat.id)).map(member => member.id));
    const mentionIds = TeamChatService.cleanUserIds(req.body.mention_ids).filter(id => members.has(id));

    if (!(await TeamChatService.editMessage(messageId, req.user?.id as string, content, mentionIds))) {
      return forbidden(res, "You can only edit your own messages");
    }

    const message = await TeamChatService.getMessage(messageId);
    const payload = {
      chat_id: chat.id,
      comment_id: messageId,
      content: message.content,
      mentions: message.mentions,
      edited: true,
      edit_count: message.edit_count,
      last_edited_at: message.last_edited_at,
      last_edited_by_name: message.last_edited_by_name,
    };
    TeamChatService.emitToUsers([...members], TEAM_CHAT_SOCKET.EDITED, payload);
    return res.status(200).send(new ServerResponse(true, payload));
  }

  @HandleExceptions()
  public static async deleteMessage(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const chat = chatOf(res);
    const messageId = req.params.id as string;
    const keys = await TeamChatService.deleteMessage(messageId, req.user?.id as string);
    if (!keys) return forbidden(res, "You can only delete your own messages");

    await TeamChatService.emitToChat(chat.id, TEAM_CHAT_SOCKET.DELETED, { chat_id: chat.id, comment_id: messageId });
    for (const key of keys) void Promise.resolve(deleteObject(key)).catch(log_error);
    return res.status(200).send(new ServerResponse(true, { id: messageId }));
  }

  @HandleExceptions()
  public static async setPinned(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const row = await TeamChatService.setPinned(req.params.id as string, req.user?.id as string, !!req.body.pinned);
    if (!row) return badRequest(res, "Message not found");

    const payload = {
      chat_id: row.chat_id,
      comment_id: row.id,
      pinned: !!row.pinned_at,
      pinned_at: row.pinned_at,
      pinned_by: row.pinned_by,
      pinned_by_name: row.pinned_by_name,
    };
    await TeamChatService.emitToChat(row.chat_id, TEAM_CHAT_SOCKET.PIN, payload);
    return res.status(200).send(new ServerResponse(true, payload));
  }

  private static async react(req: IWorkLenzRequest, res: IWorkLenzResponse, on: boolean) {
    const chat = chatOf(res);
    const messageId = req.params.id as string;
    if (!REACTION_EMOJIS.has(req.body.emoji)) return badRequest(res, "Invalid emoji");

    await TeamChatService.setReaction(messageId, req.user?.id as string, req.body.emoji, on);
    const message = await TeamChatService.getMessage(messageId);
    await TeamChatService.emitToChat(chat.id, TEAM_CHAT_SOCKET.REACTION, {
      chat_id: chat.id,
      comment_id: messageId,
      reactions: message.reactions,
    });
    return res.status(200).send(new ServerResponse(true, message.reactions));
  }

  @HandleExceptions()
  public static async addReaction(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    return TeamChatsController.react(req, res, true);
  }

  @HandleExceptions()
  public static async removeReaction(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    return TeamChatsController.react(req, res, false);
  }

  // ---------------------------------------------------------------- attachments

  /** The free plan's storage message when a file doesn't fit, otherwise null. */
  private static async storageLimitMessage(req: IWorkLenzRequest, size: number): Promise<string | null> {
    if (req.user?.subscription_status !== "free" || !req.user?.owner_id) return null;
    const limits = await getFreePlanSettings();
    const used = parseInt(await getUsedStorage(req.user.owner_id));
    return used + size > megabytesToBytes(parseInt(limits.free_tier_storage))
      ? `Sorry, the free plan cannot exceed ${limits.free_tier_storage}MB of storage.`
      : null;
  }

  private static newAttachmentKey(req: IWorkLenzRequest, chatId: string, extension: string): string {
    return `${TeamChatService.attachmentKeyPrefix(req.user?.team_id as string, chatId)}${randomUUID()}.${extension}`;
  }

  /** Step 1 of an upload: a URL the browser PUTs the file to, straight to storage. */
  @HandleExceptions()
  public static async presignAttachment(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { fileName, size } = req.body;
    const meta = validateChatUploadMeta(fileName, size);
    if (meta.error) return badRequest(res, meta.error);

    const limitMessage = await TeamChatsController.storageLimitMessage(req, size);
    if (limitMessage) return res.status(200).send(new ServerResponse(false, null, limitMessage));

    const key = TeamChatsController.newAttachmentKey(req, chatOf(res).id, meta.extension);
    const uploadUrl = await createPresignedUploadUrl(key);
    if (!uploadUrl) {
      return res.status(500).send(new ServerResponse(false, null, "Failed to generate upload URL. Please try again."));
    }
    return res.status(200).send(new ServerResponse(true, { upload_url: uploadUrl, key, expires_in: 3600 }));
  }

  /** Step 3: the file is in storage, so check it and read its real size. */
  @HandleExceptions()
  public static async confirmAttachment(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { key, fileName, fileType } = req.body;
    if (!TeamChatService.isOwnAttachmentKey(key, req.user?.team_id as string, chatOf(res).id) || typeof fileName !== "string") {
      return badRequest(res, "Invalid attachment");
    }

    const size = await getObjectSize(key);
    if (size === null) return badRequest(res, "Upload verification failed. File not found in storage.");
    if (size > MAX_CHAT_UPLOAD_BYTES) {
      await deleteObject(key);
      return badRequest(res, `Max file size is ${MAX_CHAT_UPLOAD_LABEL} per file.`);
    }

    return res.status(200).send(new ServerResponse(true, {
      name: fileName,
      url: getPublicUrl(key),
      key,
      type: typeof fileType === "string" && fileType ? fileType : null,
      size,
    }));
  }

  @HandleExceptions()
  public static async uploadAttachment(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { fileData, fileName, fileType } = req.body;
    if (typeof fileData !== "string" || !fileData) return badRequest(res, "File data is required");

    const base64 = fileData.includes(",") ? fileData.split(",")[1] : fileData;
    const size = Math.floor((base64.length * 3) / 4);
    const meta = validateChatUploadMeta(fileName, size);
    if (meta.error) return badRequest(res, meta.error);

    const type = typeof fileType === "string" && fileType ? fileType : "application/octet-stream";
    const limit = type.startsWith("video/") ? MAX_BASE64_VIDEO_BYTES : MAX_BASE64_UPLOAD_BYTES;
    if (size > limit) return badRequest(res, `File size exceeds ${limit / 1024 / 1024}MB limit`);

    const limitMessage = await TeamChatsController.storageLimitMessage(req, size);
    if (limitMessage) return res.status(200).send(new ServerResponse(false, null, limitMessage));

    const key = TeamChatsController.newAttachmentKey(req, chatOf(res).id, meta.extension);
    // Rebuilt from the checked parts, so the stored content type is never a blocked one.
    const safeType = /html|svg|xml|javascript/i.test(type) ? "application/octet-stream" : type;
    const url = await uploadBase64(`data:${safeType};base64,${base64}`, key);
    if (!url) return res.status(500).send(new ServerResponse(false, null, "Attachment upload failed"));

    return res.status(200).send(new ServerResponse(true, { name: fileName, url, key, type: fileType || null, size }));
  }
}
