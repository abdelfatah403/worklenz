import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import WorklenzControllerBase from "./worklenz-controller-base";
import { isMcpEnabled } from "../mcp/config";
import { canUseFeature } from "../shared/entitlements/gates";
import { log_error } from "../shared/utils";
import {
  AssistantEvent,
  AssistantInputError,
  AssistantMode,
  IPendingState,
  readConversation,
  runAssistantTurn,
} from "../services/assistant/assistant.service";
import { ClaudeError, assistantModel, isAssistantConfigured } from "../services/assistant/claude-client";
import { IPassportSession } from "../interfaces/passport-session";

/** Why the assistant cannot be used by this person, or null when it can. */
function unavailableReason(user: IPassportSession | undefined): string | null {
  if (!user?.id || !user.team_id) return "not_signed_in";
  if (user.is_guest) return "guest";
  if (!isAssistantConfigured()) return "not_configured";
  if (!isMcpEnabled()) return "mcp_disabled";
  if (!canUseFeature(user, "mcp_hosted")) return "plan_required";
  return null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export default class AssistantController extends WorklenzControllerBase {
  public static async status(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const reason = unavailableReason(req.user);
    return res.status(200).send(new ServerResponse(true, { enabled: !reason, reason, model: reason ? null : assistantModel() }));
  }

  /**
   * One turn of the chat, answered as a stream of server-sent events: `status` while it works, then
   * `done` (the updated conversation, the reply and any change waiting for confirmation) or `error`.
   */
  public static async chat(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse | void> {
    const reason = unavailableReason(req.user);
    if (reason) return res.status(403).send(new ServerResponse(false, { code: reason }, "The assistant is not available."));
    const body = isRecord(req.body) ? req.body : {};
    const mode: AssistantMode = body.mode === "reports" ? "reports" : "home";
    let messages;
    try {
      messages = readConversation(body.messages);
    } catch (error) {
      const code = error instanceof AssistantInputError ? error.code : "invalid";
      return res.status(400).send(new ServerResponse(false, { code }, (error as Error).message));
    }
    const pending = isRecord(body.pending) ? (body.pending as unknown as IPendingState) : null;
    const decisions = isRecord(body.decisions)
      ? Object.fromEntries(Object.entries(body.decisions).map(([key, value]) => [key, value === true]))
      : undefined;
    const today = typeof body.today === "string" && /^\d{4}-\d{2}-\d{2}/.test(body.today)
      ? body.today.slice(0, 40)
      : new Date().toISOString().slice(0, 10);

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    let closed = false;
    // The response's "close" means the browser went away (the request's fires once its body is read).
    res.on("close", () => { closed = true; });
    const emit = (event: AssistantEvent) => {
      if (closed) return;
      res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      (res as unknown as { flush?: () => void }).flush?.();
    };

    try {
      await runAssistantTurn({
        user: req.user as IPassportSession,
        mode,
        messages,
        pending,
        decisions,
        today,
        isAborted: () => closed,
        emit,
      });
    } catch (error) {
      if (error instanceof AssistantInputError) emit({ type: "error", message: error.message, code: error.code });
      else if (error instanceof ClaudeError) {
        log_error(error);
        emit({ type: "error", message: error.status === 429 ? "The assistant is busy. Try again in a minute." : "The assistant could not answer right now. Try again.", code: "ai_service" });
      } else {
        log_error(error);
        emit({ type: "error", message: "Something went wrong. Try again.", code: "server_error" });
      }
    }
    res.end();
  }
}
