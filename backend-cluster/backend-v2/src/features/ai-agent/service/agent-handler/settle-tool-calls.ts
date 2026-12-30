import {
  getToolName,
  isToolUIPart,
  type Tool,
  type UIMessage,
  type UIMessageChunk,
} from "ai";
import type { AgentAccessMode } from "../../agent-access";

/** An approved tool call this request answers with an error instead of running. */
interface SettledToolCall {
  toolCallId: string;
  errorText: string;
}

const STOPPED_AFTER_APPROVAL =
  "Stopped after approval, before its result arrived. The change may have been applied: read the affected file or query the ledger before repeating it.";
const NO_WRITE_ACCESS =
  "Not applied: this conversation no longer has write access to the ledger.";
const TOOL_UNAVAILABLE =
  "Not applied: this tool is not available in this conversation.";
const NEVER_ASKED =
  "Not run: this tool does not ask for approval. Call it again if it is still needed.";

type Part = UIMessage["parts"][number];

/**
 * Gives every approved tool call in the client's history a result unless this
 * request runs it (w31-routine/485). Ask sends the whole conversation each
 * turn, and a Stop leaves calls in it with no result. The AI SDK sends an
 * approved call to the provider without one, expecting to run it in this
 * request, but it runs only an approval in the last step of a trailing
 * assistant message whose tool is in this turn's tool set
 * (`collectToolApprovals`). Of those, only a tool that asks for approval may
 * run here. Anthropic and OpenAI reject any other unanswered call, so each
 * gets an error result that says what became of it. Calls in the
 * trailing message, which the client is continuing, are also returned so the
 * stream can settle their cards.
 *
 * Calls that never reached approval (input streaming or available, approval
 * requested) are left to `convertToModelMessages`'s `ignoreIncompleteToolCalls`,
 * which drops them: none ran a write, because writes wait for approval.
 * Denials and the approvals this request runs are left alone.
 */
export function settleApprovedToolCalls(
  messages: UIMessage[],
  tools: Readonly<Record<string, Pick<Tool, "needsApproval">>>,
  accessMode: AgentAccessMode,
): { messages: UIMessage[]; inTrailingMessage: SettledToolCall[] } {
  const inTrailingMessage: SettledToolCall[] = [];
  const settled = messages.map((message, index) => {
    if (message.role !== "assistant") return message;
    const trailing = index === messages.length - 1;
    const lastStep = trailing
      ? message.parts.findLastIndex((part) => part.type === "step-start")
      : Infinity;
    const parts = message.parts.map((part, partIndex): Part => {
      if (
        !isToolUIPart(part) ||
        part.state !== "approval-responded" ||
        !part.approval.approved
      )
        return part;
      let errorText = STOPPED_AFTER_APPROVAL;
      if (partIndex > lastStep) {
        const name = getToolName(part);
        const known = Object.hasOwn(tools, name);
        if (known && tools[name].needsApproval) return part;
        errorText = known
          ? NEVER_ASKED
          : accessMode === "read"
            ? NO_WRITE_ACCESS
            : TOOL_UNAVAILABLE;
      }
      if (trailing)
        inTrailingMessage.push({ toolCallId: part.toolCallId, errorText });
      return {
        ...part,
        state: "output-error",
        errorText,
        approval: { ...part.approval, approved: true },
      };
    });
    return { ...message, parts };
  });
  return { messages: settled, inTrailingMessage };
}

/** Streams a `tool-output-error` for each settled call right after `start`. */
export function streamSettledToolCalls(
  stream: ReadableStream<UIMessageChunk>,
  calls: SettledToolCall[],
): ReadableStream<UIMessageChunk> {
  if (calls.length === 0) return stream;
  return stream.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, controller) {
        controller.enqueue(chunk);
        if (chunk.type !== "start") return;
        for (const { toolCallId, errorText } of calls)
          controller.enqueue({
            type: "tool-output-error",
            toolCallId,
            errorText,
          });
      },
    }),
  );
}
