import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { createSubagentExecutor } from "../../src/runs/foreground/subagent-executor.ts";
import { createChildSafeState } from "../../src/extension/fanout-child.ts";
import { makeMinimalCtx } from "../support/helpers.ts";

describe("workflow status artifact", () => {
	it("stamps lifecycleArtifactVersion 3 on every workflow status.json write", async () => {
		const state = createChildSafeState();
		const executor = createSubagentExecutor({
			pi: { events: { emit() {}, on() { return () => {}; } }, getSessionName() { return "parent"; } } as never,
			state,
			config: { maxSubagentDepth: 2, control: {}, intercomBridge: {} } as never,
			asyncByDefault: false,
			tempArtifactsDir: os.tmpdir(),
			getSubagentSessionRoot: () => os.tmpdir(),
			expandTilde: (value) => value,
			discoverAgents: () => ({ agents: [] as never[] }),
		});
		const result = await executor.executePublic("workflow-version", { workflowScript: "return [];", async: true }, new AbortController().signal, undefined, makeMinimalCtx(os.tmpdir()) as never);
		assert.equal(result.isError, undefined, JSON.stringify(result));
		const asyncDir = state.asyncJobs.get(result.details!.asyncId!)!.asyncDir;
		const read = () => JSON.parse(fs.readFileSync(path.join(asyncDir, "status.json"), "utf-8")) as { state: string; lifecycleArtifactVersion?: number };
		assert.equal(read().lifecycleArtifactVersion, 3);
		const deadline = Date.now() + 10_000;
		while (read().state === "running" && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
		assert.notEqual(read().state, "running");
		assert.equal(read().lifecycleArtifactVersion, 3);
		fs.rmSync(asyncDir, { recursive: true, force: true });
	});
});
