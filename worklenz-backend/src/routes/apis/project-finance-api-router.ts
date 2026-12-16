import express from "express";

import ProjectfinanceController from "../../controllers/project-finance-controller";
import idParamValidator from "../../middlewares/validators/id-param-validator";
import { requireProjectPermission } from "../../middlewares/validators/require-project-permission";
import requireFinanceFromRelatedEntity from "../../middlewares/validators/require-finance-from-related-entity";
import safeControllerFunction from "../../shared/safe-controller-function";
import { requireFeature } from "../../shared/entitlements/gates";

const projectFinanceApiRouter = express.Router();

// Project finance is a Business Edition feature — gate every route server-side.
projectFinanceApiRouter.use(requireFeature("finance_module"));
const financeSources: Parameters<typeof requireProjectPermission>[1] = {
  sources: [
    "params.project_id",
    "body.project_id",
    "query.current_project_id",
    "query.project_id",
  ],
};
// Reading the Finance tab: every non-guest project member. Changing anything needs `finance`.
const requireFinanceView = requireProjectPermission("financeView", financeSources);
const requireFinance = requireProjectPermission("finance", financeSources);

projectFinanceApiRouter.get(
  "/project/:project_id/tasks",
  requireFinanceView,
  safeControllerFunction(ProjectfinanceController.getTasks)
);
projectFinanceApiRouter.get(
  "/project/:project_id/tasks/:parent_task_id/subtasks",
  requireFinanceView,
  safeControllerFunction(ProjectfinanceController.getSubTasks)
);
projectFinanceApiRouter.get(
  "/task/:id/breakdown",
  idParamValidator,
  requireFinanceFromRelatedEntity("task_param", "financeView"),
  safeControllerFunction(ProjectfinanceController.getTaskBreakdown)
);
projectFinanceApiRouter.put(
  "/task/:task_id/fixed-cost",
  requireFinanceFromRelatedEntity("task"),
  safeControllerFunction(ProjectfinanceController.updateTaskFixedCost)
);

projectFinanceApiRouter.put(
  "/project/:project_id/currency",
  requireFinance,
  safeControllerFunction(ProjectfinanceController.updateProjectCurrency)
);
projectFinanceApiRouter.put(
  "/project/:project_id/budget",
  requireFinance,
  safeControllerFunction(ProjectfinanceController.updateProjectBudget)
);
projectFinanceApiRouter.put(
  "/project/:project_id/calculation-method",
  requireFinance,
  safeControllerFunction(
    ProjectfinanceController.updateProjectCalculationMethod
  )
);
projectFinanceApiRouter.put(
  "/rate-card-role/:rate_card_role_id/man-day-rate",
  requireFinanceFromRelatedEntity("rate_card_role"),
  safeControllerFunction(ProjectfinanceController.updateRateCardManDayRate)
);
projectFinanceApiRouter.get(
  "/project/:project_id/export",
  requireFinanceView,
  safeControllerFunction(ProjectfinanceController.exportFinanceData)
);

export default projectFinanceApiRouter;
