import express from "express";

import WaymarkAccessController from "../../controllers/waymark-access-controller";
import safeControllerFunction from "../../shared/safe-controller-function";

const waymarkAccessApiRouter = express.Router();

waymarkAccessApiRouter.get("/", safeControllerFunction(WaymarkAccessController.me));
waymarkAccessApiRouter.put("/", safeControllerFunction(WaymarkAccessController.update));

export default waymarkAccessApiRouter;
