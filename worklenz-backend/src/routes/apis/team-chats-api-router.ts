import express from "express";

import TeamChatsController from "../../controllers/team-chats-controller";
import safeControllerFunction from "../../shared/safe-controller-function";
import verifyTeamChatMember, { blockTeamChatInViewAs } from "../../middlewares/verify-team-chat-member";
import { presignRateLimiter } from "../../middlewares/project-files-presign-rate-limiter";

/** Personal and group chats (Home > Inbox). Only members of a chat can reach it. */
const teamChatsApiRouter = express.Router();

teamChatsApiRouter.use(blockTeamChatInViewAs as express.RequestHandler);

const member = verifyTeamChatMember("chat");
const messageMember = verifyTeamChatMember("message");

teamChatsApiRouter.get("/", safeControllerFunction(TeamChatsController.getChats));
teamChatsApiRouter.get("/people", safeControllerFunction(TeamChatsController.getPeople));
teamChatsApiRouter.post("/direct", safeControllerFunction(TeamChatsController.openDirect));
teamChatsApiRouter.post("/groups", safeControllerFunction(TeamChatsController.createGroup));

teamChatsApiRouter.get("/flags", safeControllerFunction(TeamChatsController.getFlags));
teamChatsApiRouter.put("/flags", safeControllerFunction(TeamChatsController.setFlags));

teamChatsApiRouter.put("/messages/:id", messageMember, safeControllerFunction(TeamChatsController.editMessage));
teamChatsApiRouter.delete("/messages/:id", messageMember, safeControllerFunction(TeamChatsController.deleteMessage));
teamChatsApiRouter.put("/messages/:id/pin", messageMember, safeControllerFunction(TeamChatsController.setPinned));
teamChatsApiRouter.post("/messages/:id/reactions/add", messageMember, safeControllerFunction(TeamChatsController.addReaction));
teamChatsApiRouter.post("/messages/:id/reactions/remove", messageMember, safeControllerFunction(TeamChatsController.removeReaction));

teamChatsApiRouter.put("/:id", member, safeControllerFunction(TeamChatsController.renameGroup));
teamChatsApiRouter.delete("/:id", member, safeControllerFunction(TeamChatsController.deleteChat));
teamChatsApiRouter.put("/:id/image", member, safeControllerFunction(TeamChatsController.setGroupImage));
teamChatsApiRouter.delete("/:id/image", member, safeControllerFunction(TeamChatsController.removeGroupImage));
teamChatsApiRouter.post("/:id/members", member, safeControllerFunction(TeamChatsController.addMembers));
teamChatsApiRouter.delete("/:id/members/:userId", member, safeControllerFunction(TeamChatsController.removeMember));
teamChatsApiRouter.put("/:id/members/:userId/role", member, safeControllerFunction(TeamChatsController.setMemberRole));
teamChatsApiRouter.put("/:id/read", member, safeControllerFunction(TeamChatsController.markRead));
teamChatsApiRouter.get("/:id/messages", member, safeControllerFunction(TeamChatsController.getMessages));
teamChatsApiRouter.post("/:id/messages", member, safeControllerFunction(TeamChatsController.createMessage));
teamChatsApiRouter.get("/:id/search", member, safeControllerFunction(TeamChatsController.searchMessages));
teamChatsApiRouter.get("/:id/pinned", member, safeControllerFunction(TeamChatsController.getPinned));
teamChatsApiRouter.post("/:id/attachments/presign", presignRateLimiter, member, safeControllerFunction(TeamChatsController.presignAttachment));
teamChatsApiRouter.post("/:id/attachments/confirm", member, safeControllerFunction(TeamChatsController.confirmAttachment));
teamChatsApiRouter.post("/:id/attachments/upload", member, safeControllerFunction(TeamChatsController.uploadAttachment));

export default teamChatsApiRouter;
