import express from "express";

import ProjectWaymarkMediaController from "../controllers/project-waymark-media-controller";
import safeControllerFunction from "../shared/safe-controller-function";

/**
 * Copies of local websites shown in Waymark nodes, by the unguessable token of each copy. Public on
 * purpose (a sandboxed page cannot send the session), mounted before CORS and the session: these
 * pages run with an opaque origin and ask for their own files with `Origin: null`.
 */
const waymarkSitesRouter = express.Router();

waymarkSitesRouter.get("/:token/*", safeControllerFunction(ProjectWaymarkMediaController.serveSite));
waymarkSitesRouter.get("/:token", (req, res) => res.redirect(302, `${req.baseUrl}/${encodeURIComponent(req.params.token)}/`));

export default waymarkSitesRouter;
