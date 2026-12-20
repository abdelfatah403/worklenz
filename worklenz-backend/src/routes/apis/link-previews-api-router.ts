import express from "express";
import rateLimit from "express-rate-limit";
import LinkPreviewsController from "../../controllers/link-previews-controller";
import safeControllerFunction from "../../shared/safe-controller-function";

/** Each new link makes the server open a page, so nobody may ask for them without end. */
const linkPreviewRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { done: false, body: null, message: null },
  keyGenerator: req => (req as any).user?.id || req.ip || "unknown",
});

const linkPreviewsApiRouter = express.Router();

linkPreviewsApiRouter.get("/", linkPreviewRateLimiter, safeControllerFunction(LinkPreviewsController.get));

export default linkPreviewsApiRouter;
