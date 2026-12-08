import express from "express";

import NotificationController from "../../controllers/notification-controller";
import safeControllerFunction from "../../shared/safe-controller-function";

const notificationsApiRouter = express.Router();

notificationsApiRouter.get("/", safeControllerFunction(NotificationController.get));
notificationsApiRouter.get("/unread-count", safeControllerFunction(NotificationController.getUnreadCount));

// Web Push (browser background notifications). Kept above the /:id routes.
notificationsApiRouter.get("/push/public-key", safeControllerFunction(NotificationController.getPushPublicKey));
notificationsApiRouter.post("/push/subscribe", safeControllerFunction(NotificationController.subscribePush));
notificationsApiRouter.delete("/push/unsubscribe", safeControllerFunction(NotificationController.unsubscribePush));
notificationsApiRouter.post("/push/test", safeControllerFunction(NotificationController.testPush));

notificationsApiRouter.delete("/:id", safeControllerFunction(NotificationController.delete));
notificationsApiRouter.put("/read-all", safeControllerFunction(NotificationController.readAll));
notificationsApiRouter.put("/:id", safeControllerFunction(NotificationController.update));

export default notificationsApiRouter;
