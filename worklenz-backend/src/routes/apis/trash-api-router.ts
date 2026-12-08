import express from "express";

import TrashController from "../../controllers/trash-controller";
import idParamValidator from "../../middlewares/validators/id-param-validator";
import teamOwnerOrAdminValidator from "../../middlewares/validators/team-owner-or-admin-validator";
import safeControllerFunction from "../../shared/safe-controller-function";

const trashApiRouter = express.Router();

// The trash holds deleted work from the whole team, so only owners and admins can see or act on it.
trashApiRouter.use(teamOwnerOrAdminValidator);

trashApiRouter.get("/", safeControllerFunction(TrashController.get));
// Registered before "/:type/:id" so "empty" is never read as an item type.
trashApiRouter.delete("/empty", safeControllerFunction(TrashController.empty));
trashApiRouter.put("/:type/:id/restore", idParamValidator, safeControllerFunction(TrashController.restore));
trashApiRouter.delete("/:type/:id", idParamValidator, safeControllerFunction(TrashController.purge));

export default trashApiRouter;
