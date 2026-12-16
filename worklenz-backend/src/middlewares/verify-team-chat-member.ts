import { NextFunction } from "express";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import { log_error } from "../shared/utils";
import { isValidUuid } from "../shared/validation-helpers";
import { TeamChatService } from "../services/team-chat/team-chat.service";

/**
 * Lets only members of a personal or group chat through, whatever their role in the team: Owners
 * and Admins get no exception. `:id` is a chat id, or the id of a message in it.
 * The resolved ITeamChatAccess is left in `res.locals.teamChat`.
 */
export default function verifyTeamChatMember(by: "chat" | "message" = "chat") {
  return async (req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) => {
    const teamId = req.user?.team_id;
    const userId = req.user?.id;
    const { id } = req.params;

    if (!teamId || !userId) {
      return res.status(401).send(new ServerResponse(false, null, "Authentication required"));
    }
    if (!isValidUuid(id as string)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid ID format. Must be a valid UUID"));
    }

    try {
      const chat = await TeamChatService.getAccess(teamId, userId, id as string, by);
      // The same answer for "doesn't exist" and "not yours".
      if (!chat) return res.status(404).send(new ServerResponse(false, null, "Chat not found"));
      res.locals.teamChat = chat;
      return next();
    } catch (error) {
      log_error(error);
      return res.status(500).send(new ServerResponse(false, null, "An error occurred while verifying access"));
    }
  };
}

/**
 * "View as" lets an Admin browse as another member, with that member's access. Private
 * conversations stay out of it: the list is empty and everything else is refused.
 */
export function blockTeamChatInViewAs(req: IWorkLenzRequest, res: IWorkLenzResponse, next: NextFunction) {
  if (!req.viewAsActor) return next();
  if (req.method === "GET" && (req.path === "/" || req.path === "/flags")) return res.status(200).send(new ServerResponse(true, []));
  return res
    .status(403)
    .send(new ServerResponse(false, null, "Private chats are not available while viewing as another user"));
}
