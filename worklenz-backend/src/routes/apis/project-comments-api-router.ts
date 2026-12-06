import express from "express";

import ProjectCommentsController from "../../controllers/project-comments-controller";
import safeControllerFunction from "../../shared/safe-controller-function";
import idParamValidator from "../../middlewares/validators/id-param-validator";
import verifyProjectAccess from "../../middlewares/verify-project-access";
import { presignRateLimiter } from "../../middlewares/project-files-presign-rate-limiter";

const projectCommentsApiRouter = express.Router();

projectCommentsApiRouter.post("/", verifyProjectAccess('body', 'project_id'), safeControllerFunction(ProjectCommentsController.create));
projectCommentsApiRouter.post("/attachment/upload", verifyProjectAccess('body', 'project_id'), safeControllerFunction(ProjectCommentsController.uploadAttachment));
// Direct-to-storage upload for large inbox attachments: presign -> PUT to storage -> confirm
projectCommentsApiRouter.post("/attachment/presign", presignRateLimiter, verifyProjectAccess('body', 'project_id'), safeControllerFunction(ProjectCommentsController.presignAttachment));
projectCommentsApiRouter.post("/attachment/confirm", verifyProjectAccess('body', 'project_id'), safeControllerFunction(ProjectCommentsController.confirmAttachment));
projectCommentsApiRouter.get("/inbox/conversations", safeControllerFunction(ProjectCommentsController.getInboxConversations));
projectCommentsApiRouter.get("/project-members/:id", idParamValidator, verifyProjectAccess('params', 'id'), safeControllerFunction(ProjectCommentsController.getMembers));
projectCommentsApiRouter.get("/project-comments/:id", idParamValidator, verifyProjectAccess('params', 'id'), safeControllerFunction(ProjectCommentsController.getByProjectId));
projectCommentsApiRouter.get("/comments-count/:id", idParamValidator, verifyProjectAccess('params', 'id'), safeControllerFunction(ProjectCommentsController.getCountByProjectId));
projectCommentsApiRouter.get("/pinned/:id", idParamValidator, verifyProjectAccess('params', 'id'), safeControllerFunction(ProjectCommentsController.getPinnedByProjectId));
projectCommentsApiRouter.put("/read/:id", idParamValidator, verifyProjectAccess('params', 'id'), safeControllerFunction(ProjectCommentsController.markAsRead));
projectCommentsApiRouter.put("/pin/:id", idParamValidator, verifyProjectAccess('body', 'project_id'), safeControllerFunction(ProjectCommentsController.setPinned));
projectCommentsApiRouter.delete("/delete/:id", idParamValidator, safeControllerFunction(ProjectCommentsController.deleteById));

export default projectCommentsApiRouter;
