import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { registerRequiredChildExtensions } from "../../src/api/required-child-extensions.ts";
import { assertRequiredChildExtensionsAdmitted, resolveRequiredChildExtensions, snapshotRequiredChildExtensions } from "../../src/shared/required-child-extensions.ts";
import { buildInProcessChildLaunch } from "../../src/runs/shared/child-launch.ts";
import { resolvePiLaunchToolPlan } from "../../src/runs/shared/child-tool-plan.ts";
import { buildRunnerChildLaunch } from "../../src/runs/background/runner-child-launch.ts";

function fixture() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-required-ext-"));
	const file = path.join(dir, "required.mjs");
	fs.writeFileSync(file, "export default () => {};\n");
	return { dir, file };
}

function baseInput(sessionId: string) {
	return { parentSessionId: sessionId, sessionEnabled: false, inheritProjectContext: false, inheritGlobalContext: false, inheritSkills: false, cwd: process.cwd(), childAgentName: "worker", childIndex: 0, host: "parent" as const };
}

describe("required child extension host policy", () => {
	it("registers a canonical immutable snapshot with conflict-safe idempotent disposal", () => {
		const { dir, file } = fixture();
		const sessionId = `required-${Date.now()}-registry`;
		try {
			const handle = registerRequiredChildExtensions({ sessionId, extensions: [{ id: "provider.safe", path: file }] });
			const snapshot = resolveRequiredChildExtensions(sessionId);
			assert.equal(snapshot[0]?.path, fs.realpathSync(file));
			assert.ok(Object.isFrozen(snapshot));
			assert.throws(() => registerRequiredChildExtensions({ sessionId, extensions: [] }), /already registered/);
			handle.dispose(); handle.dispose();
			assert.deepEqual(resolveRequiredChildExtensions(sessionId), []);
			const replacement = registerRequiredChildExtensions({ sessionId, extensions: [{ id: "replacement", path: file }] });
			handle.dispose();
			assert.equal(resolveRequiredChildExtensions(sessionId)[0]?.id, "replacement");
			replacement.dispose();
		} finally { fs.rmSync(dir, { recursive: true, force: true }); }
	});

	it("appends required paths after ordinary resolution and exposes only safe IDs", () => {
		const { dir, file } = fixture();
		const sessionId = `required-${Date.now()}-launch`;
		const handle = registerRequiredChildExtensions({ sessionId, extensions: [{ id: "host-provider", path: file }] });
		try {
			for (const extensions of [undefined, [], ["./optional.ts"]]) {
				const launch = buildInProcessChildLaunch({ ...baseInput(sessionId), extensions });
				assert.equal(launch.session.extensionPaths.at(-1), fs.realpathSync(file));
				assert.deepEqual(launch.launchResolvedExtensions.required, ["host-provider"]);
				assert.equal(JSON.stringify(launch.launchResolvedExtensions).includes(file), false);
			}
		} finally { handle.dispose(); fs.rmSync(dir, { recursive: true, force: true }); }
	});

	it("fails closed when the capability ceiling denies a nonempty required set", () => {
		assert.throws(() => resolvePiLaunchToolPlan({ requiredExtensions: [{ id: "required", path: "/tmp/required.mjs" }], capabilityCeiling: { version: 1, denyExtensions: true, sources: ["host-test"] } }), /denies extensions.*requires: required/);
	});

	it("rejects malformed serialized snapshots at the shared launch boundary", () => {
		assert.throws(() => buildInProcessChildLaunch({ ...baseInput("serialized"), requiredExtensions: [{ id: "unsafe id", path: "/tmp/provider.mjs" }] }), /safe id/);
		assert.throws(() => buildInProcessChildLaunch({ ...baseInput("serialized"), requiredExtensions: [{ id: "provider", path: "relative.mjs" }] }), /absolute/);
		assert.throws(() => snapshotRequiredChildExtensions([{ id: "provider", path: "/tmp/provider.mjs", bogus: true }], "requiredExtensions"), /accepts only id, path, toolNames, and requireForAllRunners/);
		assert.throws(() => buildInProcessChildLaunch({ ...baseInput("serialized"), requiredExtensions: [{ id: "provider", path: "/tmp/provider.mjs", toolNames: [] }] }), /toolNames must be 1 to 32/);
		assert.throws(() => buildInProcessChildLaunch({ ...baseInput("serialized"), requiredExtensions: [{ id: "provider", path: "/tmp/provider.mjs", toolNames: ["computer"], requireForAllRunners: true }] }), /cannot combine toolNames with requireForAllRunners/);
	});

	it("loads a tool-gated required extension only when the agent explicitly requests its tool", () => {
		const gated = fixture();
		const always = path.join(gated.dir, "always.mjs");
		fs.writeFileSync(always, "export default () => {};\n");
		const sessionId = `required-${Date.now()}-tool-gated`;
		const handle = registerRequiredChildExtensions({ sessionId, extensions: [
			{ id: "tron-computer", path: gated.file, toolNames: ["computer"] },
			{ id: "policy", path: always },
		] });
		const computerPath = fs.realpathSync(gated.file);
		const ceiling = { version: 1 as const, allowedTools: ["read", "computer"], sources: ["host-test"] };
		const readOnlyCeiling = { version: 1 as const, allowedTools: ["read"], sources: ["host-test"] };
		try {
			for (const [input, required] of [
				[{}, ["policy"]],
				[{ capabilityCeiling: ceiling }, ["policy"]],
				[{ tools: ["read"] }, ["policy"]],
				[{ tools: ["read", "computer"], excludeTools: ["computer"] }, ["policy"]],
				[{ tools: ["read", "computer"] }, ["tron-computer", "policy"]],
				[{ tools: ["read", "computer"], capabilityCeiling: ceiling }, ["tron-computer", "policy"]],
				[{ tools: ["read", "computer"], capabilityCeiling: readOnlyCeiling }, ["policy"]],
			] as const) {
				const launch = buildInProcessChildLaunch({ ...baseInput(sessionId), ...input });
				assert.deepEqual(launch.launchResolvedExtensions.required, required, JSON.stringify(input));
				assert.equal(launch.session.extensionPaths.includes(computerPath), required.includes("tron-computer"), JSON.stringify(input));
			}
		} finally { handle.dispose(); fs.rmSync(gated.dir, { recursive: true, force: true }); }
	});

	it("fails closed for a denied extension only when the agent requests the gated tool", () => {
		const { dir, file } = fixture();
		const sessionId = `required-${Date.now()}-tool-gated-deny`;
		const handle = registerRequiredChildExtensions({ sessionId, extensions: [{ id: "tron-computer", path: file, toolNames: ["computer"] }] });
		const denied = { version: 1 as const, denyExtensions: true, sources: ["host-test"] };
		try {
			assert.equal(buildInProcessChildLaunch({ ...baseInput(sessionId), capabilityCeiling: denied }).launchResolvedExtensions.required.length, 0);
			assert.throws(() => buildInProcessChildLaunch({ ...baseInput(sessionId), tools: ["read", "computer"], capabilityCeiling: denied }), /denies extensions.*tron-computer/);
		} finally { handle.dispose(); fs.rmSync(dir, { recursive: true, force: true }); }
	});

	it("uses a serialized snapshot in a detached runner after registration disposal", () => {
		const { dir, file } = fixture();
		const sessionId = `required-${Date.now()}-runner`;
		const handle = registerRequiredChildExtensions({ sessionId, extensions: [{ id: "runner-provider", path: file }] });
		const snapshot = resolveRequiredChildExtensions(sessionId);
		handle.dispose();
		try {
			const launch = buildRunnerChildLaunch({ agent: "worker", task: "test", inheritProjectContext: false, inheritGlobalContext: false, inheritSkills: false, requiredExtensions: snapshot }, { cwd: process.cwd(), id: "run", flatIndex: 0 }, { sessionEnabled: false, watchdogStatus() {} });
			assert.equal(launch.session.extensionPaths.at(-1), fs.realpathSync(file));
			assert.deepEqual(launch.launchResolvedExtensions.required, ["runner-provider"]);
		} finally { fs.rmSync(dir, { recursive: true, force: true }); }
	});

	it("carries the admitted gated snapshot so a nested child that requests the tool loads it", () => {
		const { dir, file } = fixture();
		const policy = path.join(dir, "policy.mjs");
		fs.writeFileSync(policy, "export default () => {};\n");
		const sessionId = `required-${Date.now()}-nested-gated`;
		const handle = registerRequiredChildExtensions({ sessionId, extensions: [{ id: "tron-computer", path: file, toolNames: ["computer"] }, { id: "policy", path: policy }] });
		try {
			const parent = buildInProcessChildLaunch({ ...baseInput(sessionId), tools: ["read", "subagent"], allowNestedSubagents: true });
			assert.deepEqual(parent.launchResolvedExtensions.required, ["policy"]);
			assert.deepEqual(parent.config.requiredExtensions?.map(({ id }) => id), ["tron-computer", "policy"]);
			const nested = buildInProcessChildLaunch({ ...baseInput("nested-computer-child"), tools: ["read", "computer"], inherited: { depth: 1, requiredExtensions: parent.config.requiredExtensions } });
			assert.deepEqual(nested.launchResolvedExtensions.required, ["tron-computer", "policy"]);
			assert.equal(nested.session.extensionPaths.includes(fs.realpathSync(file)), true);
		} finally { handle.dispose(); fs.rmSync(dir, { recursive: true, force: true }); }
	});

	it("propagates the root snapshot through nested child runtime inheritance", () => {
		const { dir, file } = fixture();
		try {
			const requiredExtensions = Object.freeze([Object.freeze({ id: "nested-provider", path: fs.realpathSync(file) })]);
			const parent = buildInProcessChildLaunch({ ...baseInput("unregistered-root"), requiredExtensions, allowNestedSubagents: true });
			const nested = buildInProcessChildLaunch({ ...baseInput("nested-child"), inherited: { depth: 1, requiredExtensions: parent.config.requiredExtensions } });
			assert.equal(nested.session.extensionPaths.at(-1), fs.realpathSync(file));
			assert.deepEqual(nested.launchResolvedExtensions.required, ["nested-provider"]);
		} finally { fs.rmSync(dir, { recursive: true, force: true }); }
	});
});

describe("require-for-all-runners admission", () => {
	it("stamps requireForAllRunners on every entry and round-trips it through snapshot validation", () => {
		const { dir, file } = fixture();
		const sessionId = `required-${Date.now()}-all-runners`;
		const handle = registerRequiredChildExtensions({ sessionId, extensions: [{ id: "host-policy", path: file }], requireForAllRunners: true });
		try {
			const snapshot = resolveRequiredChildExtensions(sessionId);
			assert.equal(snapshot[0]?.requireForAllRunners, true);
			assert.equal(snapshotRequiredChildExtensions(snapshot, "requiredExtensions")[0]?.requireForAllRunners, true);
			assert.throws(() => snapshotRequiredChildExtensions([{ id: "host-policy", path: fs.realpathSync(file), requireForAllRunners: false }], "requiredExtensions"), /must be true when present/);
		} finally { handle.dispose(); fs.rmSync(dir, { recursive: true, force: true }); }
	});

	it("refuses toolNames with requireForAllRunners at registration without installing a snapshot", () => {
		const { dir, file } = fixture();
		const sessionId = `required-${Date.now()}-gated-all-runners`;
		try {
			assert.throws(() => registerRequiredChildExtensions({ sessionId, extensions: [{ id: "tron-computer", path: file, toolNames: ["computer"] }], requireForAllRunners: true }), /'tron-computer' cannot combine toolNames with requireForAllRunners/);
			assert.deepEqual(resolveRequiredChildExtensions(sessionId), []);
			const handle = registerRequiredChildExtensions({ sessionId, extensions: [{ id: "tron-computer", path: file, toolNames: ["computer"] }] });
			assert.equal(resolveRequiredChildExtensions(sessionId)[0]?.id, "tron-computer");
			handle.dispose();
		} finally { fs.rmSync(dir, { recursive: true, force: true }); }
	});

	it("admits every runner for a legacy registration but rejects non-native routes for an opt-in one", () => {
		const legacy = snapshotRequiredChildExtensions([{ id: "legacy", path: "/tmp/legacy.mjs" }], "requiredExtensions");
		assertRequiredChildExtensionsAdmitted([legacy], { agent: "worker", runnerType: "external-cli" });
		assertRequiredChildExtensionsAdmitted([legacy], { agent: "worker", runnerType: "pi", machine: "workmac" });
		const optIn = snapshotRequiredChildExtensions([{ id: "policy", path: "/tmp/policy.mjs", requireForAllRunners: true }], "requiredExtensions");
		assertRequiredChildExtensionsAdmitted([optIn], { agent: "worker", runnerType: "pi" });
		assertRequiredChildExtensionsAdmitted([undefined, []], { agent: "worker", runnerType: "external-job" });
		assert.throws(() => assertRequiredChildExtensionsAdmitted([optIn], { agent: "worker", runnerType: "external-cli" }), /requires child extensions \(policy\) for every runner/);
		assert.throws(() => assertRequiredChildExtensionsAdmitted([optIn], { agent: "worker", runnerType: "external-job" }), /cannot run on runner.type='external-job'/);
		assert.throws(() => assertRequiredChildExtensionsAdmitted([optIn], { agent: "worker", runnerType: "pi", machine: "workmac" }), /cannot run on machine 'workmac'/);
	});
});
