import express from "express";

import HomePageController from "../../controllers/home-page-controller";
import HomePreferencesController from "../../controllers/home-preferences-controller";
import HomeWidgetsController from "../../controllers/home-widgets-controller";
import safeControllerFunction from "../../shared/safe-controller-function";

const homePageApiRouter = express.Router();

homePageApiRouter.post("/personal-task", safeControllerFunction(HomePageController.createPersonalTask));
homePageApiRouter.get("/tasks", safeControllerFunction(HomePageController.getTasks));
homePageApiRouter.get("/tasks/filter-options", safeControllerFunction(HomePageController.getTaskFilterOptions));
homePageApiRouter.get("/tasks/overview", safeControllerFunction(HomePageController.getMyTasksOverview));
homePageApiRouter.get("/unassigned-tasks", safeControllerFunction(HomePageController.getUnassignedTasks));
homePageApiRouter.get("/task-stats", safeControllerFunction(HomePageController.getTaskStats));
homePageApiRouter.get("/week", safeControllerFunction(HomePageController.getWeek));
homePageApiRouter.get("/next-up", safeControllerFunction(HomePageController.getNextUp));
homePageApiRouter.get("/needs-you", safeControllerFunction(HomeWidgetsController.getNeedsYou));
homePageApiRouter.put("/needs-you/:taskId/read", safeControllerFunction(HomeWidgetsController.markNeedsYouRead));
homePageApiRouter.get("/project-progress", safeControllerFunction(HomeWidgetsController.getProjectProgress));
homePageApiRouter.get("/time-week", safeControllerFunction(HomeWidgetsController.getTimeWeek));
homePageApiRouter.get("/team-today", safeControllerFunction(HomeWidgetsController.getTeamToday));
homePageApiRouter.get("/team-member-projects/:teamMemberId", safeControllerFunction(HomeWidgetsController.getMemberProjects));
homePageApiRouter.get("/waiting", safeControllerFunction(HomeWidgetsController.getWaiting));
homePageApiRouter.post("/waiting/:taskId/nudge", safeControllerFunction(HomeWidgetsController.nudge));
homePageApiRouter.get("/task-counts", safeControllerFunction(HomePageController.getTaskCountsByMonth));
homePageApiRouter.get("/tasks-by-date-range", safeControllerFunction(HomePageController.getTasksByDateRange));
homePageApiRouter.get("/personal-tasks", safeControllerFunction(HomePageController.getPersonalTasks));
homePageApiRouter.get("/projects", safeControllerFunction(HomePageController.getProjects));
homePageApiRouter.get("/team-projects", safeControllerFunction(HomePageController.getProjectsByTeam));
homePageApiRouter.post("/pinned-tasks/:taskId", safeControllerFunction(HomePageController.pinTask));
homePageApiRouter.delete("/pinned-tasks/:taskId", safeControllerFunction(HomePageController.unpinTask));
homePageApiRouter.get("/preferences", safeControllerFunction(HomePreferencesController.getPreferences));
homePageApiRouter.put("/preferences", safeControllerFunction(HomePreferencesController.updatePreferences));
homePageApiRouter.put("/update-personal-task", safeControllerFunction(HomePageController.updatePersonalTask));

export default homePageApiRouter;
