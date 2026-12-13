import os from "os";
import { randomUUID } from "crypto";
import express from "express";
import multer from "multer";

import ProjectReferenceBoardController, {
  MAX_REFERENCE_VIDEO_BYTES,
} from "../../controllers/project-reference-board-controller";
import ProjectReferenceBoardTemplatesController from "../../controllers/project-reference-board-templates-controller";
import safeControllerFunction from "../../shared/safe-controller-function";
import { verifyNonGuestProjectAccess } from "../../middlewares/verify-project-access";
import { ServerResponse } from "../../models/server-response";

const MAX_IMAGE_SIZE_BYTES = 25 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_SIZE_BYTES, files: 1 },
});

const handleUpload = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  upload.single("file")(req, res, err => {
    if (!err) return next();
    const message =
      err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE"
        ? "Max image size is 25 MB."
        : "Unable to process the uploaded image";
    return res.status(400).send(new ServerResponse(false, null, message));
  });
};

// Videos are large: they are streamed to a temporary file instead of memory.
// The controller moves the file to storage and removes the temporary copy.
const videoUpload = multer({
  storage: multer.diskStorage({
    destination: os.tmpdir(),
    filename: (_req, _file, done) => done(null, `worklenz-reference-video-${randomUUID()}`),
  }),
  limits: { fileSize: MAX_REFERENCE_VIDEO_BYTES, files: 1 },
});

const handleVideoUpload = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  videoUpload.single("file")(req, res, err => {
    if (!err) return next();
    const message =
      err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE"
        ? "Max video size is 3 GB."
        : "Unable to process the uploaded video";
    return res.status(400).send(new ServerResponse(false, null, message));
  });
};

const projectReferenceBoardApiRouter = express.Router({ mergeParams: true });

// The board is a working surface for the project team: guests have no access.
projectReferenceBoardApiRouter.use(verifyNonGuestProjectAccess("params", "projectId"));

projectReferenceBoardApiRouter.get("/", safeControllerFunction(ProjectReferenceBoardController.get));
projectReferenceBoardApiRouter.get("/export", safeControllerFunction(ProjectReferenceBoardController.exportArchive));

projectReferenceBoardApiRouter.post("/items", safeControllerFunction(ProjectReferenceBoardController.createItems));
projectReferenceBoardApiRouter.put("/items", safeControllerFunction(ProjectReferenceBoardController.updateItems));
projectReferenceBoardApiRouter.post("/items/delete", safeControllerFunction(ProjectReferenceBoardController.deleteItems));

projectReferenceBoardApiRouter.post("/images", handleUpload, safeControllerFunction(ProjectReferenceBoardController.uploadImage));
projectReferenceBoardApiRouter.get("/images/:imageId", safeControllerFunction(ProjectReferenceBoardController.getImage));

projectReferenceBoardApiRouter.post("/videos", handleVideoUpload, safeControllerFunction(ProjectReferenceBoardController.uploadVideo));
projectReferenceBoardApiRouter.get("/videos/:videoId", safeControllerFunction(ProjectReferenceBoardController.getVideo));

projectReferenceBoardApiRouter.post("/comments", safeControllerFunction(ProjectReferenceBoardController.createComment));
projectReferenceBoardApiRouter.put("/comments/:commentId", safeControllerFunction(ProjectReferenceBoardController.updateComment));
projectReferenceBoardApiRouter.delete("/comments/:commentId", safeControllerFunction(ProjectReferenceBoardController.deleteComment));

// Team templates: a board saved for reuse by the whole team (limited to the project's team).
projectReferenceBoardApiRouter.get("/templates", safeControllerFunction(ProjectReferenceBoardTemplatesController.list));
projectReferenceBoardApiRouter.post("/templates", safeControllerFunction(ProjectReferenceBoardTemplatesController.create));
projectReferenceBoardApiRouter.get("/templates/:templateId/thumbnail", safeControllerFunction(ProjectReferenceBoardTemplatesController.thumbnail));
projectReferenceBoardApiRouter.post("/templates/:templateId/insert", safeControllerFunction(ProjectReferenceBoardTemplatesController.insert));
projectReferenceBoardApiRouter.put("/templates/:templateId", safeControllerFunction(ProjectReferenceBoardTemplatesController.update));
projectReferenceBoardApiRouter.delete("/templates/:templateId", safeControllerFunction(ProjectReferenceBoardTemplatesController.remove));

export default projectReferenceBoardApiRouter;
