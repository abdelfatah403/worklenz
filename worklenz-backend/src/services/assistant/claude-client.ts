/**
 * Minimal client for the Claude Messages API (https://platform.claude.com/docs). The key stays on
 * the server (ANTHROPIC_API_KEY); browsers never see it.
 */

export type ClaudeBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };

export interface IClaudeMessage {
  role: "user" | "assistant";
  content: string | ClaudeBlock[];
}

export interface IClaudeTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface IClaudeResponse {
  content: ClaudeBlock[];
  stop_reason: string;
  usage?: { input_tokens?: number; output_tokens?: number };
}

export class ClaudeError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export const assistantModel = (): string => process.env.ASSISTANT_MODEL?.trim() || "claude-sonnet-5-5";
export const isAssistantConfigured = (): boolean => Boolean(process.env.ANTHROPIC_API_KEY?.trim());

const REQUEST_TIMEOUT_MS = 120_000;

export async function callClaude(input: {
  system: string;
  messages: IClaudeMessage[];
  tools: IClaudeTool[];
  maxTokens?: number;
}): Promise<IClaudeResponse> {
  const baseUrl = (process.env.ANTHROPIC_BASE_URL?.trim() || "https://api.anthropic.com").replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY?.trim() ?? "",
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: assistantModel(),
        max_tokens: input.maxTokens ?? 4096,
        system: input.system,
        messages: input.messages,
        tools: input.tools,
      }),
    });
    const text = await response.text();
    let payload: { error?: { message?: string } } & Partial<IClaudeResponse> = {};
    try { payload = JSON.parse(text); } catch { /* not JSON */ }
    if (!response.ok) {
      throw new ClaudeError(response.status, payload.error?.message || `The AI service answered ${response.status}.`);
    }
    return { content: payload.content ?? [], stop_reason: payload.stop_reason ?? "end_turn", usage: payload.usage };
  } catch (error) {
    if (error instanceof ClaudeError) throw error;
    if ((error as Error).name === "AbortError") throw new ClaudeError(504, "The AI service took too long to answer.");
    throw new ClaudeError(502, "Could not reach the AI service.");
  } finally {
    clearTimeout(timer);
  }
}
