import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { SubagentWaitParams } from "../../extension/schemas.ts";
import type { Details, SubagentState } from "../../shared/types.ts";
import { resolveWaitToolConfig, waitForSubagents } from "./subagent-wait.ts";
import type { WaitSubscriptionManager } from "./wait-subscriptions.ts";
import { finalizeToolResult } from "../../extension/tool-result.ts";

export function registerWaitTool(
	pi: ExtensionAPI,
	state: SubagentState,
	enabled = resolveWaitToolConfig().enabled,
	subscriptions?: Pick<WaitSubscriptionManager, "arm">,
	defaultTimeoutMs?: number,
	child?: { nestedRootRunId?: string },
	hasPendingSupervisorRequest?: () => boolean,
): void {
	const description = `Wait for tracked background work, then return. ${child ? "This child gets no native completion notification: use a blocking wait to collect the descendants it owns before synthesizing their results." : "Async subagent runs already wake this session natively; use bg_wait only for provider jobs, detached runs or other work without that notification, when this turn needs the result."}
{} returns when the first run or provider item finishes or needs attention; {all:true} waits for all work active at the call; {id} waits for one run (id or prefix); {id, nonBlocking:true} subscribes a wake for that run and returns at once.${enabled ? "" : " Disabled by config.waitTool: returns immediately."}`;
	const execute: ToolDefinition<typeof SubagentWaitParams, Details>["execute"] = async (_id, params, signal, onUpdate, ctx) => finalizeToolResult(await waitForSubagents(params, signal, {
		state,
		nestedRootRunId: child?.nestedRootRunId,
		events: pi.events,
		enabled,
		hasPendingSupervisorRequest,
		...(defaultTimeoutMs !== undefined ? { defaultTimeoutMs } : {}),
		onUpdate,
		...(subscriptions && ctx?.hasUI ? { subscribe: (input) => subscriptions.arm(input) } : {}),
	}));
	const primaryTool: ToolDefinition<typeof SubagentWaitParams, Details> = {
		name: "bg_wait",
		label: "Background Wait",
		description,
		parameters: SubagentWaitParams,
		execute,
	};
	pi.registerTool(primaryTool);
}
