import express from "express";
import MeetingsController from "../../controllers/meetings-controller";
import ScheduledMeetingsController from "../../controllers/scheduled-meetings-controller";
import safeControllerFunction from "../../shared/safe-controller-function";

const meetingsApiRouter = express.Router();

// Scheduled meetings come first so "/scheduled" isn't read as a room id.
meetingsApiRouter.get("/scheduled", safeControllerFunction(ScheduledMeetingsController.list));
meetingsApiRouter.post("/scheduled", safeControllerFunction(ScheduledMeetingsController.create));
meetingsApiRouter.put("/scheduled/:id", safeControllerFunction(ScheduledMeetingsController.update));
meetingsApiRouter.delete("/scheduled/:id", safeControllerFunction(ScheduledMeetingsController.cancel));
meetingsApiRouter.post("/scheduled/:id/respond", safeControllerFunction(ScheduledMeetingsController.respond));
meetingsApiRouter.post("/scheduled/:id/start", safeControllerFunction(ScheduledMeetingsController.start));

meetingsApiRouter.get("/", safeControllerFunction(MeetingsController.listMeetings));
meetingsApiRouter.post("/", safeControllerFunction(MeetingsController.createMeeting));
meetingsApiRouter.get("/:id", safeControllerFunction(MeetingsController.getMeeting));
meetingsApiRouter.delete("/:id", safeControllerFunction(MeetingsController.deleteMeeting));

meetingsApiRouter.post("/:id/join-request", safeControllerFunction(MeetingsController.requestToJoin));
meetingsApiRouter.delete("/:id/join-request", safeControllerFunction(MeetingsController.cancelJoinRequest));

meetingsApiRouter.get("/:id/requests", safeControllerFunction(MeetingsController.listJoinRequests));
meetingsApiRouter.post(
  "/:id/requests/:requestId/respond",
  safeControllerFunction(MeetingsController.respondToJoinRequest)
);

meetingsApiRouter.put("/:id/lock", safeControllerFunction(MeetingsController.setLocked));
meetingsApiRouter.put("/:id/waiting-note", safeControllerFunction(MeetingsController.setWaitingNote));
meetingsApiRouter.put("/:id/settings", safeControllerFunction(MeetingsController.setRoomSettings));
meetingsApiRouter.post("/:id/extend", safeControllerFunction(MeetingsController.extendMeeting));
meetingsApiRouter.post(
  "/:id/participants/:userId/allow-mic",
  safeControllerFunction(MeetingsController.allowParticipantMic)
);

meetingsApiRouter.post(
  "/:id/mute-all",
  safeControllerFunction(MeetingsController.muteAllParticipants)
);
meetingsApiRouter.post(
  "/:id/participants/:userId/mute",
  safeControllerFunction(MeetingsController.muteParticipant)
);
meetingsApiRouter.post(
  "/:id/participants/:userId/remove",
  safeControllerFunction(MeetingsController.removeParticipant)
);

meetingsApiRouter.post("/:id/token", safeControllerFunction(MeetingsController.getMeetingToken));

export default meetingsApiRouter;
