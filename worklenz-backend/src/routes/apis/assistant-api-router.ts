import express from "express";

import AssistantController from "../../controllers/assistant-controller";
import safeControllerFunction from "../../shared/safe-controller-function";

/** Worklenz Assistant: the chat on Home and Reports (see services/assistant). */
const assistantApiRouter = express.Router();

assistantApiRouter.get("/status", safeControllerFunction(AssistantController.status));
assistantApiRouter.post("/chat", safeControllerFunction(AssistantController.chat));

export default assistantApiRouter;
