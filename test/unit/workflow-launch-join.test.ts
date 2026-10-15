import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runWorkflowScript } from "../../src/workflows/scripted-workflow.ts";
import { createWorkflowLaunchJoin } from "../../src/workflows/workflow-launch-join.ts";

describe("workflow launch join (Tron #1078)", () => {
	it("holds a stopped workflow's outcome until a launch still stopping its child has settled", async () => {
		const controller = new AbortController();
		const launchJoin = createWorkflowLaunchJoin();
		const events: string[] = [];
		let markStarted!: () => void;
		const started = new Promise<void>((resolve) => { markStarted = resolve; });
		const workflow = runWorkflowScript({
			script: `await runs.run("slow", { agent: "worker", task: "wait" });`,
			signal: controller.signal,
			launch: launchJoin.wrap((key, _params, signal) => {
				markStarted();
				// Like a launch that records its stopped child's outcome only after the child stopped.
				return new Promise((resolve) => signal.addEventListener("abort", () => setTimeout(() => {
					events.push("child outcome recorded");
					resolve({ key, ok: false, output: "stopped", artifactPaths: [], stopped: true });
				}, 200), { once: true }));
			}),
			async status(key) { return { key, ok: true, output: "ok", artifactPaths: [] }; },
		}).finally(async () => { assert.equal(await launchJoin.join(), 0); });
		await started;
		controller.abort(new Error("Workflow stopped by user."));
		await assert.rejects(workflow.then(() => undefined, (error: unknown) => { events.push("outcome published"); throw error; }));
		assert.deepEqual(events, ["child outcome recorded", "outcome published"]);
	});

	it("reports, rather than awaits, a launch that never settles past its bound", async () => {
		const launchJoin = createWorkflowLaunchJoin(50);
		const launch = launchJoin.wrap(() => new Promise(() => {}));
		void launch("never", {}, new AbortController().signal, { admitted: true, batch: false });
		assert.equal(await launchJoin.join(), 1);
	});
});
