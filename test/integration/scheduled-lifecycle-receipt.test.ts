import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { createScheduledRunManager, scheduledRunStorePath, type ScheduleRunRecord } from "../../src/runs/background/scheduled-runs.ts";
import { DIRS } from "../../src/shared/types.ts";
import { listChildLifecycleDeclarations } from "../../src/runs/shared/child-lifecycle-declaration.ts";
import { makeMinimalCtx } from "../support/helpers.ts";
import { installSingleExecutionHooks, makeExecutor, mockPi, tempDir } from "../support/single-execution-fixture.ts";

async function waitFor(check: () => boolean): Promise<void> {
	for (let attempt = 0; attempt < 500 && !check(); attempt++) await new Promise((resolve) => setTimeout(resolve, 20));
	assert.ok(check(), "scheduled workflow settled");
}

function readRun(root: string): ScheduleRunRecord {
	return JSON.parse(fs.readFileSync(path.join(root, "timer", "runs", "fire.json"), "utf8"));
}

describe("scheduled workflow durable launch receipt", () => {
	installSingleExecutionHooks();

	for (const [parentState, statusState] of [
		["valid", "valid"], ["missing", "valid"], ["mismatched", "valid"],
		["valid", "missing"], ["valid", "mismatched"], ["valid", "malformed"],
	] as const) {
		it(`timer restart with ${parentState} canonical parent and ${statusState} root status`, async () => {
			const parentFile = path.join(tempDir, "scheduled-parent.jsonl");
			if (parentState !== "missing") fs.writeFileSync(parentFile, `${JSON.stringify({ type: "session", version: 3, id: parentState === "valid" ? "session-123" : "foreign-parent", cwd: tempDir })}\n`);
			const ctx = makeMinimalCtx(tempDir);
			ctx.sessionManager.getSessionFile = () => parentFile;
			const storeRoot = path.join(tempDir, "schedule-store");
			const root = scheduledRunStorePath(tempDir, undefined, storeRoot);
			let now = Date.parse("2030-01-01T00:00:00Z");
			let fire: (() => void) | undefined;
			const executor = makeExecutor();
			const deps = {
				config: {}, storeRoot, now: () => now, randomId: () => "fire",
				timers: {
					setTimeout: ((callback: () => void) => { fire = callback; return { unref() {} }; }) as typeof setTimeout,
					clearTimeout: (() => { fire = undefined; }) as typeof clearTimeout,
				},
				launch: (params: Parameters<typeof executor.execute>[1], launchCtx: typeof ctx, signal: AbortSignal) => executor.execute("timer-workflow", params, signal, undefined, launchCtx),
			};
			const manager = createScheduledRunManager(deps);
			let restarted: ReturnType<typeof createScheduledRunManager> | undefined;
			try {
				mockPi.onCall({ output: "scheduled done", sessionHeader: true });
				const created = await manager.handleToolCall({ action: "schedule.create", id: "timer", at: "+1s", workflowScript: `return runs.run("main", { agent: "echo", task: "scheduled task", async: false, acceptance: false, output: false });` }, ctx);
				assert.equal(created.isError, undefined, created.content[0]?.text);
				now += 1_000;
				assert.ok(fire);
				fire();
				await waitFor(() => {
					let run: ScheduleRunRecord;
					try { run = readRun(root); } catch { return false; }
					assert.notEqual(run.state, "failed_launch", run.error);
					return Boolean(run.asyncId && fs.existsSync(path.join(DIRS.results, `${run.asyncId}.json`)));
				});
				const launched = readRun(root);
				assert.equal(launched.dueReason, "timer");
				assert.equal(launched.launchReceipt?.providerRunId, launched.asyncId);
				manager.stop();
				// Simulate a crash after launch but before async attachment; only the receipt survives.
				const runFile = path.join(root, "timer", "runs", "fire.json");
				fs.writeFileSync(runFile, JSON.stringify({ ...launched, asyncId: undefined, asyncDir: undefined }));
				fs.writeFileSync(path.join(root, "timer", "history.json"), JSON.stringify({ schemaVersion: 1, runs: [] }));
				const statusFile = path.join(launched.asyncDir!, "status.json");
				if (statusState === "missing") fs.rmSync(statusFile);
				if (statusState === "mismatched") fs.writeFileSync(statusFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(statusFile, "utf8")), runId: "foreign-run" }));
				if (statusState === "malformed") fs.writeFileSync(statusFile, "{truncated");
				now += 6 * 60_000;
				restarted = createScheduledRunManager(deps);
				restarted.bindSession(ctx);
				const recovered = readRun(root);
				assert.deepEqual(recovered.launchReceipt, launched.launchReceipt);
				if (statusState !== "valid") {
					assert.equal(recovered.asyncId, undefined, "unproven root status is not attached");
					assert.equal(recovered.asyncDir, undefined);
					assert.equal(recovered.state, "failed_launch", "existing stale claim handling is preserved");
					return;
				}
				assert.equal(recovered.asyncId, launched.asyncId);
				assert.equal(recovered.state, "completed");
				const result = JSON.parse(fs.readFileSync(path.join(DIRS.results, `${recovered.launchReceipt!.providerRunId}.json`), "utf8"));
				const childRunId = result.workflow.value.runId;
				const declarations = listChildLifecycleDeclarations(path.join(DIRS.async, childRunId)).items;
				if (parentState === "valid") {
					assert.equal(declarations.length, 1);
					const child = declarations[0]!;
					assert.equal(child.workflowEdge?.workflowRunId, recovered.launchReceipt!.providerRunId);
					assert.equal(child.parentSessionIdentity, "session-123");
					assert.equal(Object.hasOwn(child, "launchToolCallId"), false, "scheduler timer launch has no causing tool call");
					assert.equal(child.readiness, "header-ready");
					assert.equal(JSON.parse(fs.readFileSync(child.sessionFile!, "utf8").split("\n")[0]!).type, "session");
					assert.deepEqual(recovered.launchReceipt, { contractVersion: 2, scheduleId: "timer", providerRunId: launched.asyncId, producerRunId: launched.asyncId, available: true, parentSessionIdentity: "session-123", parentSessionFile: parentFile });
				} else {
					assert.equal(recovered.launchReceipt?.available, false);
					assert.equal(recovered.launchReceipt && "reason" in recovered.launchReceipt ? recovered.launchReceipt.reason : undefined, "canonical-parent-unavailable");
					assert.deepEqual(declarations, [], "unproven scheduled parent never admits a child declaration");
				}
			} finally { manager.stop(); restarted?.stop(); }
		});
	}
});
