import os from "os";
import { randomUUID } from "crypto";
import express from "express";
import multer from "multer";

import ProjectWaymarkController from "../../controllers/project-waymark-controller";
import ProjectWaymarkMediaController from "../../controllers/project-waymark-media-controller";
import { ServerResponse } from "../../models/server-response";
import { MAX_SITE_FILES, MAX_UPLOAD_BYTES } from "../../shared/waymark/waymark-site";
import safeControllerFunction from "../../shared/safe-controller-function";
import { verifyNonGuestProjectAccess } from "../../middlewares/verify-project-access";
import { requireWaymarkAccess } from "../../shared/waymark/waymark-access";

// Files are streamed to temporary files on disk (never into memory): up to 3 GB.
const diskUpload = (maxFiles: number) =>
  multer({
    storage: multer.diskStorage({
      destination: os.tmpdir(),
      filename: (_req, _file, done) => done(null, `worklenz-waymark-${randomUUID()}`),
    }),
    limits: { fileSize: MAX_UPLOAD_BYTES, files: maxFiles, fields: 8, fieldSize: 8 * 1024 * 1024 },
  });

const panoramaUpload = diskUpload(6).array("images", 6);
const siteUpload = diskUpload(MAX_SITE_FILES).array("files", MAX_SITE_FILES);

const handleUpload =
  (upload: express.RequestHandler) => (req: express.Request, res: express.Response, next: express.NextFunction) => {
    upload(req, res, err => {
      if (!err) return next();
      const message =
        err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE"
          ? "Each file must be 3 GB or less."
          : err instanceof multer.MulterError && err.code === "LIMIT_FILE_COUNT"
            ? "Too many files."
            : "Unable to process the uploaded files";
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
projectWaymarkApiRouter.post("/panoramas", handleUpload(panoramaUpload), safeControllerFunction(ProjectWaymarkMediaController.createPanorama));
projectWaymarkApiRouter.get("/panoramas/:panoramaId", safeControllerFunction(ProjectWaymarkMediaController.panoramaManifest));
projectWaymarkApiRouter.get("/panoramas/:panoramaId/:index", safeControllerFunction(ProjectWaymarkMediaController.panoramaImage));
projectWaymarkApiRouter.post("/sites", handleUpload(siteUpload), safeControllerFunction(ProjectWaymarkMediaController.createSite));
projectWaymarkApiRouter.get("/sites/:siteId", safeControllerFunction(ProjectWaymarkMediaController.siteView));
projectWaymarkApiRouter.get("/:boardId", safeControllerFunction(ProjectWaymarkController.get));
projectWaymarkApiRouter.put("/:boardId", safeControllerFunction(ProjectWaymarkController.save));
projectWaymarkApiRouter.delete("/:boardId", safeControllerFunction(ProjectWaymarkController.remove));

export default projectWaymarkApiRouter;
