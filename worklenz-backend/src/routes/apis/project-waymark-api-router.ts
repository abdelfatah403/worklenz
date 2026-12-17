import express from "express";
import multer from "multer";

import ProjectWaymarkController from "../../controllers/project-waymark-controller";
import ProjectWaymarkMediaController from "../../controllers/project-waymark-media-controller";
import { ServerResponse } from "../../models/server-response";
import { MAX_PANORAMA_FILE_BYTES } from "../../shared/waymark/waymark-panorama";
import safeControllerFunction from "../../shared/safe-controller-function";
import { verifyNonGuestProjectAccess } from "../../middlewares/verify-project-access";
import { requireWaymarkAccess } from "../../shared/waymark/waymark-access";

const panoramaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PANORAMA_FILE_BYTES, files: 6, fields: 4 },
});

const handlePanoramaUpload = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  panoramaUpload.array("images", 6)(req, res, err => {
    if (!err) return next();
    const message =
      err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE"
        ? "Each file must be 72 MB or less."
        : "Unable to process the uploaded images";
    return res.status(400).send(new ServerResponse(false, null, message));
  });
};

const projectWaymarkApiRouter = express.Router({ mergeParams: true });

// A board is a working surface for the project team, and only for the people on the Waymark list.
projectWaymarkApiRouter.use(verifyNonGuestProjectAccess("params", "projectId"));
projectWaymarkApiRouter.use(safeControllerFunction(async (req, res, next) => requireWaymarkAccess(req, res, next)));

projectWaymarkApiRouter.get("/", safeControllerFunction(ProjectWaymarkController.list));
projectWaymarkApiRouter.post("/", safeControllerFunction(ProjectWaymarkController.create));
projectWaymarkApiRouter.get("/search", safeControllerFunction(ProjectWaymarkController.search));
projectWaymarkApiRouter.get("/canvas", safeControllerFunction(ProjectWaymarkController.canvas));
projectWaymarkApiRouter.patch("/canvas", safeControllerFunction(ProjectWaymarkController.canvas));
projectWaymarkApiRouter.post("/panoramas", handlePanoramaUpload, safeControllerFunction(ProjectWaymarkMediaController.createPanorama));
projectWaymarkApiRouter.get("/panoramas/:panoramaId", safeControllerFunction(ProjectWaymarkMediaController.panoramaManifest));
projectWaymarkApiRouter.get("/panoramas/:panoramaId/:index", safeControllerFunction(ProjectWaymarkMediaController.panoramaImage));
projectWaymarkApiRouter.get("/:boardId", safeControllerFunction(ProjectWaymarkController.get));
projectWaymarkApiRouter.put("/:boardId", safeControllerFunction(ProjectWaymarkController.save));
projectWaymarkApiRouter.delete("/:boardId", safeControllerFunction(ProjectWaymarkController.remove));

export default projectWaymarkApiRouter;
