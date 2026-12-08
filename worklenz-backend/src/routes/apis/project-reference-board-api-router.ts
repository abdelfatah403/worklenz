import express from "express";
import multer from "multer";

import ProjectReferenceBoardController from "../../controllers/project-reference-board-controller";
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

const projectReferenceBoardApiRouter = express.Router({ mergeParams: true });

// The board is a working surface for the project team: guests have no access.
projectReferenceBoardApiRouter.use(verifyNonGuestProjectAccess("params", "projectId"));

projectReferenceBoardApiRouter.get("/", safeControllerFunction(ProjectReferenceBoardController.get));

projectReferenceBoardApiRouter.post("/items", safeControllerFunction(ProjectReferenceBoardController.createItems));
projectReferenceBoardApiRouter.put("/items", safeControllerFunction(ProjectReferenceBoardController.updateItems));
projectReferenceBoardApiRouter.post("/items/delete", safeControllerFunction(ProjectReferenceBoardController.deleteItems));

projectReferenceBoardApiRouter.post("/images", handleUpload, safeControllerFunction(ProjectReferenceBoardController.uploadImage));
projectReferenceBoardApiRouter.get("/images/:imageId", safeControllerFunction(ProjectReferenceBoardController.getImage));

projectReferenceBoardApiRouter.post("/comments", safeControllerFunction(ProjectReferenceBoardController.createComment));
projectReferenceBoardApiRouter.put("/comments/:commentId", safeControllerFunction(ProjectReferenceBoardController.updateComment));
projectReferenceBoardApiRouter.delete("/comments/:commentId", safeControllerFunction(ProjectReferenceBoardController.deleteComment));

export default projectReferenceBoardApiRouter;
