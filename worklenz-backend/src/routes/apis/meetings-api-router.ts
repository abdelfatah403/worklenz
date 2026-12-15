import express from "express";
import MeetingsController from "../../controllers/meetings-controller";
import safeControllerFunction from "../../shared/safe-controller-function";

const meetingsApiRouter = express.Router();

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

meetingsApiRouter.post(
  "/:id/mute-all",
  safeControllerFunction(MeetingsController.muteAllParticipants)
);
meetingsApiRouter.post(
  "/:id/participants/:userId/remove",
  safeControllerFunction(MeetingsController.removeParticipant)
);

meetingsApiRouter.post("/:id/token", safeControllerFunction(MeetingsController.getMeetingToken));

export default meetingsApiRouter;
