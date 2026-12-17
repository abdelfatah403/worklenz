import express from "express";

import PersonalTodosController from "../../controllers/personal-todos-controller";
import safeControllerFunction from "../../shared/safe-controller-function";

/** The Todo List page: one user's own to-dos and lists. Every query is scoped to req.user.id. */
const personalTodosApiRouter = express.Router();

personalTodosApiRouter.get("/", safeControllerFunction(PersonalTodosController.get));
personalTodosApiRouter.post("/", safeControllerFunction(PersonalTodosController.create));
personalTodosApiRouter.put("/move", safeControllerFunction(PersonalTodosController.move));
personalTodosApiRouter.post("/lists", safeControllerFunction(PersonalTodosController.createList));
personalTodosApiRouter.put("/lists/:id", safeControllerFunction(PersonalTodosController.updateList));
personalTodosApiRouter.delete("/lists/:id", safeControllerFunction(PersonalTodosController.deleteList));
personalTodosApiRouter.put("/:id/restore", safeControllerFunction(PersonalTodosController.restore));
personalTodosApiRouter.put("/:id", safeControllerFunction(PersonalTodosController.update));
personalTodosApiRouter.delete("/:id", safeControllerFunction(PersonalTodosController.remove));

export default personalTodosApiRouter;
