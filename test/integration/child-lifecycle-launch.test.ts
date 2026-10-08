import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { DIRS } from "../../src/shared/types.ts";
import { listChildLifecycleDeclarations, readChildLifecycleDeclaration, writeChildLifecycleDeclaration, type ChildLifecycleDeclaration } from "../../src/runs/shared/child-lifecycle-declaration.ts";
import { asyncStatusChildIdentity } from "../../src/runs/shared/child-identity.ts";
import { childSessionFactory, setChildSessionFactory } from "../../src/runs/shared/child-session.ts";
import { makeAgent, makeMinimalCtx } from "../support/helpers.ts";
import { nestedRunScope } from "../../src/runs/shared/nested-events.ts";
import { installSingleExecutionHooks, makeExecutor, mockPi, tempDir } from "../support/single-execution-fixture.ts";

function retained(runId: string): ChildLifecycleDeclaration {
	const declarations = listChildLifecycleDeclarations(path.join(DIRS.async, runId)).items;
	assert.equal(declarations.length, 1, `one declaration for ${runId}`);
	const declaration = declarations[0]!;
	assert.equal(declaration.providerRunId, runId);
	assert.equal(declaration.parentSessionIdentity, "session-123");
	assert.equal(declaration.readiness, "header-ready");
	assert.ok(declaration.sessionFile);
	assert.equal(JSON.parse(fs.readFileSync(declaration.sessionFile, "utf8").split("\n")[0]!).type, "session");
	return declaration;
}

async function waitForResult(runId: string): Promise<void> {
	const file = path.join(DIRS.results, `${runId}.json`);
	for (let attempt = 0; attempt < 500 && !fs.existsSync(file); attempt++) await new Promise((resolve) => setTimeout(resolve, 20));
	assert.ok(fs.existsSync(file), `runner settled ${runId}`);
}

const signal = () => new AbortController().signal;

describe("provider child lifecycle launch publication", () => {
	installSingleExecutionHooks();

	it("foreground single declares before creation and publishes only after the header", async () => {
		const base = childSessionFactory();
		let launchDeclaration: ChildLifecycleDeclaration | undefined;
		setChildSessionFactory({
			async create(launch) {
				const runId = launch.runtime.runId!;
				launchDeclaration = readChildLifecycleDeclaration(path.join(DIRS.async, runId), "foreground-index:0");
				assert.equal(launchDeclaration?.readiness, "declared");
				assert.equal(launchDeclaration?.producerRunId, `foreground-index:${launch.runtime.childIndex}`);
				assert.equal(launch.storage.kind, "file");
				if (launch.storage.kind === "file") assert.equal(launchDeclaration?.sessionFile, launch.storage.sessionFile);
				return base.create(launch);
			},
			dispose: () => base.dispose(),
		});
		try {
			mockPi.onCall({ output: "done", sessionHeader: true });
			const result = await makeExecutor().execute("lifecycle-single", { agent: "echo", task: "declared task", async: false, acceptance: false }, signal(), undefined, makeMinimalCtx(tempDir));
			assert.equal(result.isError, undefined);
			const declaration = retained(result.details.runId!);
			assert.equal(declaration.sessionFile, result.details.results[0]?.sessionFile);
			assert.equal(declaration.sessionOwnerId, result.details.results[0]?.sessionOwnerId);
			assert.equal(declaration.task, "declared task");
			assert.equal(launchDeclaration?.launchToolCallId, "lifecycle-single");
			assert.equal(declaration.launchToolCallId, "lifecycle-single");
			assert.ok(launchDeclaration);
		} finally { setChildSessionFactory(base); }

		// Negative control: a completed child without a header must never claim readiness.
		mockPi.onCall({ output: "no header" });
		const failedHeader = await makeExecutor().execute("lifecycle-no-header", { agent: "echo", task: "no header", async: false, acceptance: false }, signal(), undefined, makeMinimalCtx(tempDir));
		assert.equal(readChildLifecycleDeclaration(path.join(DIRS.async, failedHeader.details.runId!), "foreground-index:0")?.readiness, "declared");
	});

	it("async background runner publishes the exact status child identity", async () => {
		mockPi.onCall({ output: "background done", sessionHeader: true });
		const result = await makeExecutor().execute("lifecycle-async", { agent: "echo", task: "background task", async: true, acceptance: false }, signal(), undefined, makeMinimalCtx(tempDir));
		assert.equal(result.isError, undefined);
		await waitForResult(result.details.asyncId!);
		const declaration = retained(result.details.asyncId!);
		assert.equal(declaration.launchToolCallId, "lifecycle-async");
		const status = JSON.parse(fs.readFileSync(path.join(result.details.asyncDir!, "status.json"), "utf8"));
		assert.equal(declaration.producerRunId, asyncStatusChildIdentity(status.steps[0], 0));
		assert.equal(declaration.sessionFile, status.steps[0].sessionFile);
		assert.equal(declaration.sessionOwnerId, status.steps[0].sessionOwnerId);
	});

	it("tool-invoked resume records its new call while automatic management revival has no tool id", async () => {
		for (let index = 0; index < 3; index++) mockPi.onCall({ output: "resume done", sessionHeader: true });
		const executor = makeExecutor();
		const ctx = makeMinimalCtx(tempDir);
		const original = await executor.execute("original-call", { agent: "echo", task: "original", async: true, acceptance: false }, signal(), undefined, ctx);
		await waitForResult(original.details.asyncId!);
		const originalDeclaration = retained(original.details.asyncId!);
		assert.equal(originalDeclaration.launchToolCallId, "original-call");
		for (const launchToolCallId of ["resume-call", null]) {
			const resumed = await executor.execute("resume-call", { action: "resume", id: original.details.asyncId!, message: "continue", launchToolCallId }, signal(), undefined, ctx);
			assert.equal(resumed.isError, undefined, resumed.content[0]?.text);
			await waitForResult(resumed.details.asyncId!);
			const declaration = retained(resumed.details.asyncId!);
			if (launchToolCallId === null) assert.equal(Object.hasOwn(declaration, "launchToolCallId"), false, "automatic management revival has no tool execution");
			else assert.equal(declaration.launchToolCallId, "resume-call");
			assert.notEqual(declaration.providerRunId, originalDeclaration.providerRunId);
		}
		assert.deepEqual(retained(original.details.asyncId!), originalDeclaration);
	});

	it("workflow runs.run, runs.all and runs.lanes resolve their owned row edges to declarations", async () => {
		for (let index = 0; index < 4; index++) mockPi.onCall({ output: "workflow done", sessionHeader: true });
		const result = await makeExecutor().execute("lifecycle-workflow", { async: false, workflowScript: `
			await runs.run("single", { agent: "echo", task: "single", acceptance: false, output: false });
			await runs.all([{ key: "all", agent: "echo", task: "all", acceptance: false, output: false }]);
			return runs.lanes([{ key: "lane", stages: [
				{ key: "fresh", agent: "echo", task: "fresh", acceptance: false, output: false },
				{ key: "continued", resume: "previous", task: "continued", output: false }
			] }]);
		` }, signal(), undefined, makeMinimalCtx(tempDir));
		assert.equal(result.isError, undefined, result.content[0]?.text);
		const workflowRunId = result.details.workflow!.receipt!.workflowRunId;
		const entries = Object.values(result.details.workflow!.receipt!.entries);
		assert.equal(entries.length, 4);
		const declarations = entries.map((step) => {
			const declaration = retained(step.latestRunId!);
			assert.deepEqual(declaration.workflowEdge, { workflowRunId, workflowKey: step.key });
			assert.equal(declaration.launchToolCallId, "lifecycle-workflow");
			assert.equal(declaration.sessionFile, step.sessionFile);
			assert.equal(declaration.sessionOwnerId, step.sessionOwnerId);
			return declaration;
		});
		assert.equal(declarations[2].sessionFile, declarations[3].sessionFile);
		assert.equal(declarations[2].sessionOwnerId, declarations[3].sessionOwnerId);
		assert.notEqual(declarations[2].providerRunId, declarations[3].providerRunId);
		assert.equal(listChildLifecycleDeclarations(path.join(DIRS.async, workflowRunId)).items.length, 0, "workflow never duplicates child declarations");
		assert.throws(() => writeChildLifecycleDeclaration(path.join(DIRS.async, declarations[0].providerRunId), {
			...declarations[0], workflowEdge: { workflowRunId, workflowKey: "foreign-key" },
		}), /Conflicting/, "a child cannot be rebound to a different workflow edge");
	});

	it("workflow resumes by run id and keyed receipt retain the original transcript owner", async () => {
		for (let index = 0; index < 3; index++) mockPi.onCall({ output: "resume done", sessionHeader: true });
		const executor = makeExecutor([makeAgent("echo")], {}, false, undefined, true, new Map(), undefined, undefined, undefined, undefined, undefined, () => {});
		const ctx = makeMinimalCtx(tempDir);
		const first = await executor.execute("lifecycle-original", { async: true, workflowScript: `return runs.run("original", { agent: "echo", task: "original", async: false, acceptance: false, output: false });` }, signal(), undefined, ctx);
		assert.equal(first.isError, undefined, first.content[0]?.text);
		await waitForResult(first.details.asyncId!);
		const firstResult = JSON.parse(fs.readFileSync(path.join(DIRS.results, `${first.details.asyncId}.json`), "utf8"));
		const original = retained(firstResult.workflow.value.runId);
		assert.equal(original.launchToolCallId, "lifecycle-original");
		const result = await executor.execute("lifecycle-resumes", { async: false, workflowScript: `
			await runs.run("by-id", { resume: ${JSON.stringify(original.providerRunId)}, task: "by id", output: false });
			return runs.all([{ key: "by-key", resume: { workflowRunId: ${JSON.stringify(first.details.asyncId)}, key: "original", latest: true }, task: "by key", output: false }]);
		` }, signal(), undefined, ctx);
		assert.equal(result.isError, undefined, result.content[0]?.text);
		const workflowRunId = result.details.workflow!.receipt!.workflowRunId;
		for (const step of Object.values(result.details.workflow!.receipt!.entries)) {
			
			const declaration = retained(step.latestRunId!);
			assert.equal(declaration.sessionFile, original.sessionFile);
			assert.equal(declaration.sessionOwnerId, original.sessionOwnerId);
			assert.notEqual(declaration.providerRunId, original.providerRunId);
			assert.equal(declaration.launchToolCallId, "lifecycle-resumes");
			assert.deepEqual(declaration.workflowEdge, { workflowRunId, workflowKey: step.key });
		}
		assert.deepEqual(retained(original.providerRunId), original, "resume leaves original declaration untouched");
	});
	it("parallel and chain provider launch paths publish every positional child", async () => {
		for (let index = 0; index < 4; index++) mockPi.onCall({ output: "done", sessionHeader: true });
		for (const params of [
			{ tasks: [{ agent: "echo", task: "left" }, { agent: "echo", task: "right" }] },
			{ chain: [{ agent: "echo", task: "first" }, { agent: "echo", task: "second" }] },
		]) {
			const result = await makeExecutor([makeAgent("echo")], { disabledFeatures: ["workflow-scripts"] }).executePublic("lifecycle-structured", { ...params, async: false }, signal(), undefined, makeMinimalCtx(tempDir));
			assert.equal(result.isError, undefined, result.content[0]?.text);
			const entries = Object.values(result.details.workflow!.receipt!.entries);
			assert.equal(entries.length, 2);
			assert.equal(new Set(entries.map((entry) => entry.latestRunId)).size, 2, "siblings have distinct child runs");
			for (const entry of entries) {
				const declaration = retained(entry.latestRunId!);
				assert.equal(declaration.launchToolCallId, "lifecycle-structured");
				assert.equal(declaration.sessionFile, entry.sessionFile);
				assert.equal(declaration.sessionOwnerId, entry.sessionOwnerId);
			}
		}
	});

	it("fork context declares the canonical branched file and immediate parent", async () => {
		const parentFile = path.join(tempDir, "parent.jsonl");
		const forkFile = path.join(tempDir, "fork.jsonl");
		fs.writeFileSync(parentFile, `${JSON.stringify({ type: "session", version: 3, id: "session-123", cwd: tempDir })}\n`);
		const ctx = {
			...makeMinimalCtx(tempDir),
			sessionManager: {
				getSessionId: () => "session-123",
				getSessionFile: () => parentFile,
				getLeafId: () => "parent-leaf",
				openSession: () => ({ createBranchedSession: () => {
					fs.writeFileSync(forkFile, `${JSON.stringify({ type: "session", version: 3, id: "fork-child", cwd: tempDir, parentSession: parentFile })}\n`);
					return forkFile;
				} }),
			},
		};
		mockPi.onCall({ output: "fork done" });
		const result = await makeExecutor().execute("lifecycle-fork", { agent: "echo", task: "fork task", context: "fork", async: false, acceptance: false }, signal(), undefined, ctx);
		assert.equal(result.isError, undefined, result.content[0]?.text);
		const declaration = retained(result.details.runId!);
		assert.equal(declaration.sessionFile, result.details.results[0]?.sessionFile);
		assert.equal(declaration.sessionOwnerId, result.details.results[0]?.sessionOwnerId);
		assert.equal(declaration.launchToolCallId, "lifecycle-fork");
		assert.equal(JSON.parse(fs.readFileSync(declaration.sessionFile!, "utf8").split("\n")[0]!).parentSession, parentFile);
	});

	it("nested launch declares its immediate child-session parent, not the viewing root", async () => {
		const base = childSessionFactory();
		let nestedDeclaration: ChildLifecycleDeclaration | undefined;
		let immediateParent: string | undefined;
		setChildSessionFactory({
			async create(launch) {
				const session = await base.create(launch);
				if (launch.runtime.agent === "delegator") {
					const prompt = session.prompt.bind(session);
					session.prompt = async (text) => {
						immediateParent = session.sessionId;
						const ctx = makeMinimalCtx(tempDir);
						ctx.sessionManager.getSessionId = () => session.sessionId;
						const executor = makeExecutor([makeAgent("echo")], {}, false, undefined, true, new Map(), undefined, undefined, undefined, undefined, launch.runtime);
						const result = await executor.executeDelegated("codemode-nested-execute", { agent: "echo", task: "nested", async: false, acceptance: false }, signal(), undefined, ctx);
						assert.equal(result.isError, undefined, result.content[0]?.text);
						const owner = path.join(nestedRunScope(launch.runtime.nestedRoute!.rootRunId).asyncDirRoot, result.details.runId!);
						nestedDeclaration = readChildLifecycleDeclaration(owner, "foreground-index:0");
						assert.equal(nestedDeclaration?.sessionFile, result.details.results[0]?.sessionFile);
						assert.equal(nestedDeclaration?.sessionOwnerId, result.details.results[0]?.sessionOwnerId);
						await prompt(text);
					};
				}
				return session;
			},
			dispose: () => base.dispose(),
		});
		try {
			mockPi.onCall({ output: "nested done", sessionHeader: true });
			mockPi.onCall({ output: "parent done", sessionHeader: true });
			const result = await makeExecutor([makeAgent("delegator", { tools: ["read", "subagent"] })]).execute("lifecycle-parent", { agent: "delegator", task: "delegate", async: false, acceptance: false }, signal(), undefined, makeMinimalCtx(tempDir));
			assert.equal(result.isError, undefined, result.content[0]?.text);
			assert.equal(nestedDeclaration?.readiness, "header-ready");
			assert.equal(nestedDeclaration?.parentSessionIdentity, immediateParent);
			assert.equal(nestedDeclaration?.launchToolCallId, "codemode-nested-execute");
			assert.equal(retained(result.details.runId!).launchToolCallId, "lifecycle-parent");
			assert.notEqual(nestedDeclaration?.parentSessionIdentity, "session-123");
		} finally { setChildSessionFactory(base); }
	});

});
