import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { registerAgent } from "../../src/api/agents.ts";
import { clearAgentDiscoveryCache, discoverAgentSnapshot, discoverAgents, discoverAgentsAll } from "../../src/agents/agents.ts";
import { projectDiscoveryCwd } from "../../src/shared/utils.ts";
import { mergeRuntimeAgents, clearRuntimeAgentsForPi } from "../../src/agents/runtime-agent-registry.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { recordFsAccessUnder } from "../support/helpers.ts";

let tempRoot = "";
let home = "";
let project = "";
let pi: ExtensionAPI;
const previousEnv: Record<string, string | undefined> = {};
const managedEnv = ["HOME", "USERPROFILE", "PI_CODING_AGENT_DIR", "PI_SUBAGENT_EXTRA_AGENT_DIRS", "PI_OFFLINE"];

function writeAgent(filePath: string, name: string, description: string): void {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	fs.writeFileSync(filePath, `---\nname: ${name}\ndescription: ${description}\n---\n\n${description}.\n`, "utf-8");
}

function writeJson(filePath: string, value: unknown): void {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	fs.writeFileSync(filePath, JSON.stringify(value, null, 2), "utf-8");
}

function makePi(): ExtensionAPI {
	return { on() {}, registerTool() {} } as unknown as ExtensionAPI;
}

describe("agent discovery snapshots", () => {
	beforeEach(() => {
		tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pi-agent-discovery-cache-"));
		home = path.join(tempRoot, "home");
		project = path.join(tempRoot, "project");
		for (const name of managedEnv) previousEnv[name] = process.env[name];
		process.env.HOME = home;
		process.env.USERPROFILE = home;
		process.env.PI_CODING_AGENT_DIR = path.join(home, ".pi", "agent");
		process.env.PI_OFFLINE = "true";
		delete process.env.PI_SUBAGENT_EXTRA_AGENT_DIRS;
		pi = makePi();
		clearAgentDiscoveryCache();
	});

	afterEach(() => {
		clearRuntimeAgentsForPi(pi);
		clearAgentDiscoveryCache();
		for (const name of managedEnv) {
			const value = previousEnv[name];
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
		fs.rmSync(tempRoot, { recursive: true, force: true });
	});

	it("does not inspect project files for discovery or its cache fingerprint while untrusted", () => {
		writeAgent(path.join(project, ".pi", "agents", "hidden.md"), "hidden", "Project only");
		writeJson(path.join(project, ".pi", "settings.json"), { subagents: { agents: [] } });
		fs.writeFileSync(path.join(project, "package.json"), JSON.stringify({ name: "project", pi: { subagents: ["./agents"] } }), "utf-8");
		for (const projectTrusted of [false, undefined]) {
			clearAgentDiscoveryCache();
			const first = recordFsAccessUnder(project, () => discoverAgents(project, "both", undefined, { globalNpmRoot: null, ...(projectTrusted === undefined ? {} : { projectTrusted }) }));
			const cached = recordFsAccessUnder(project, () => discoverAgents(project, "both", undefined, { globalNpmRoot: null, ...(projectTrusted === undefined ? {} : { projectTrusted }) }));
			assert.equal(first.result.agents.some((agent) => agent.name === "hidden"), false);
			assert.deepEqual(first.touched, []);
			assert.deepEqual(cached.touched, []);
		}
		clearAgentDiscoveryCache();
		assert.equal(discoverAgents(project, "both", undefined, { globalNpmRoot: null, projectTrusted: true }).agents.some((agent) => agent.name === "hidden"), true);
	});

	it("keeps effective and all-source projections distinct in one snapshot", () => {
		const userAgentPath = path.join(home, ".pi", "agent", "agents", "shared.md");
		const projectAgentPath = path.join(project, ".pi", "agents", "shared.md");
		writeAgent(userAgentPath, "shared", "User shared");
		writeAgent(projectAgentPath, "shared", "Project shared");
		writeAgent(path.join(home, ".pi", "agent", "agents", "scope-hidden.md"), "scope-hidden", "User hidden");
		writeJson(path.join(project, ".pi", "settings.json"), {
			subagents: { agentOverrides: { "scope-hidden": { disabled: true } } },
		});

		const snapshot = discoverAgentSnapshot(project, "both", undefined, { projectTrusted: true, includeChains: false });
		assert.equal(snapshot.effective.agents.find((agent) => agent.name === "shared")?.source, "project");
		assert.equal(snapshot.effective.agents.some((agent) => agent.name === "scope-hidden"), false);
		assert.equal(snapshot.all.user.some((agent) => agent.name === "shared"), true);
		assert.equal(snapshot.all.project.some((agent) => agent.name === "shared"), true);
		assert.equal(snapshot.all.user.some((agent) => agent.name === "scope-hidden"), true);
		assert.equal(snapshot.all.project.some((agent) => agent.name === "scope-hidden"), false);
		assert.equal(snapshot.effective.directories.some((directory) => directory.source === "project"), true);
	});

	it("retains hidden definitions for runtime collision checks", () => {
		const hiddenPath = path.join(home, ".pi", "agent", "agents", "scope-hidden.md");
		writeAgent(hiddenPath, "scope-hidden", "User hidden");
		const registration = registerAgent({
			pi,
			name: "scope-hidden",
			definition: { description: "Runtime hidden collision", systemPrompt: "Runtime." },
		});
		try {
			const snapshot = discoverAgentSnapshot(project, "project", undefined, { projectTrusted: true, includeChains: false });
			const configured = [...snapshot.all.builtin, ...snapshot.all.package, ...snapshot.all.user, ...snapshot.all.project];
			assert.equal(snapshot.effective.agents.some((agent) => agent.name === "scope-hidden"), false);
			assert.throws(
				() => mergeRuntimeAgents(pi, snapshot.effective, configured),
				/collides with configured agent 'scope-hidden'/,
			);
		} finally {
			registration.dispose();
		}
	});

	it("invalidates agent and chain projections when files change or appear", () => {
		const agentPath = path.join(project, ".pi", "agents", "fresh.md");
		const chainPath = path.join(project, ".pi", "chains", "fresh.chain.md");
		writeAgent(agentPath, "fresh", "Initial agent");
		fs.mkdirSync(path.dirname(chainPath), { recursive: true });
		fs.writeFileSync(chainPath, "---\nname: fresh-chain\ndescription: Initial chain\n---\n\n## fresh\nInspect\n", "utf-8");

		const first = discoverAgentSnapshot(project, "both", undefined, { projectTrusted: true });
		assert.equal(first.effective.agents.find((agent) => agent.name === "fresh")?.description, "Initial agent");
		assert.equal(first.all.chains.find((chain) => chain.name === "fresh-chain")?.description, "Initial chain");

		writeAgent(agentPath, "fresh", "Updated agent");
		fs.writeFileSync(chainPath, "---\nname: fresh-chain\ndescription: Updated chain\n---\n\n## fresh\nInspect\n", "utf-8");
		const updated = discoverAgentSnapshot(project, "both", undefined, { projectTrusted: true });
		assert.equal(updated.effective.agents.find((agent) => agent.name === "fresh")?.description, "Updated agent");
		assert.equal(updated.all.chains.find((chain) => chain.name === "fresh-chain")?.description, "Updated chain");

		fs.rmSync(agentPath);
		const addedPath = path.join(project, ".pi", "agents", "added.md");
		writeAgent(addedPath, "added", "Added agent");
		const changedFiles = discoverAgents(project, "both", undefined, { projectTrusted: true });
		assert.equal(changedFiles.agents.some((agent) => agent.name === "fresh"), false);
		assert.equal(changedFiles.agents.some((agent) => agent.name === "added"), true);
	});

	it("matches scoped discovery settings and precedence for user and project views", () => {
		writeAgent(path.join(home, ".pi", "agent", "agents", "shared.md"), "shared", "User shared");
		writeAgent(path.join(project, ".pi", "agents", "shared.md"), "shared", "Project shared");
		writeAgent(path.join(home, ".pi", "agent", "agents", "user-only.md"), "user-only", "User only");
		writeAgent(path.join(project, ".pi", "agents", "project-only.md"), "project-only", "Project only");
		writeJson(path.join(home, ".pi", "agent", "settings.json"), { subagents: { agentOverrides: { shared: { description: "User override" } } } });
		writeJson(path.join(project, ".pi", "settings.json"), { subagents: { agentOverrides: { shared: { description: "Project override" } } } });

		for (const scope of ["user", "project"] as const) {
			const direct = discoverAgents(project, scope, undefined, { projectTrusted: true });
			const snapshot = discoverAgentSnapshot(project, scope, undefined, { projectTrusted: true, includeChains: false }).effective;
			assert.deepEqual(snapshot, direct);
		}
	});

	it("invalidates when a new agent appears in a previously inspected nested directory", () => {
		const nestedDir = path.join(project, ".pi", "agents", "nested");
		fs.mkdirSync(nestedDir, { recursive: true });

		const initial = discoverAgents(project, "both", undefined, { projectTrusted: true });
		assert.equal(initial.agents.some((agent) => agent.name === "nested-agent"), false);

		writeAgent(path.join(nestedDir, "nested-agent.md"), "nested-agent", "Nested agent");
		const updated = discoverAgents(project, "both", undefined, { projectTrusted: true });
		assert.equal(updated.agents.some((agent) => agent.name === "nested-agent"), true);
	});

	it("does not read out-of-scope user settings for a project snapshot", () => {
		writeAgent(path.join(project, ".pi", "agents", "project-agent.md"), "project-agent", "Project agent");
		const userSettingsPath = path.join(home, ".pi", "agent", "settings.json");
		fs.mkdirSync(path.dirname(userSettingsPath), { recursive: true });
		fs.writeFileSync(userSettingsPath, "{ malformed", "utf-8");

		const snapshot = discoverAgentSnapshot(project, "project", undefined, { projectTrusted: true, includeChains: false });
		assert.equal(snapshot.effective.agents.some((agent) => agent.name === "project-agent"), true);
		assert.equal(snapshot.all.project.some((agent) => agent.name === "project-agent"), true);
	});

	it("keeps shared package agent metadata scoped to the selected settings source", () => {
		const userPackageRoot = path.join(tempRoot, "user-package");
		const projectPackageRoot = path.join(tempRoot, "project-package");
		const sharedAgentDir = path.join(tempRoot, "shared-package-agents");
		writeJson(path.join(home, ".pi", "agent", "settings.json"), { packages: [userPackageRoot] });
		writeJson(path.join(project, ".pi", "settings.json"), { packages: [projectPackageRoot] });
		writeJson(path.join(userPackageRoot, "package.json"), {
			name: "user-package",
			"pi-subagents": { agents: [path.relative(userPackageRoot, sharedAgentDir)] },
		});
		writeJson(path.join(projectPackageRoot, "package.json"), {
			name: "project-package",
			"pi-subagents": { agents: [path.relative(projectPackageRoot, sharedAgentDir)] },
		});
		writeAgent(path.join(sharedAgentDir, "shared.md"), "shared", "Shared package agent");

		const directUser = discoverAgents(project, "user", undefined, { projectTrusted: true }).agents.find((agent) => agent.name === "shared");
		const directProject = discoverAgents(project, "project", undefined, { projectTrusted: true }).agents.find((agent) => agent.name === "shared");
		const snapshotUser = discoverAgentSnapshot(project, "user", undefined, { projectTrusted: true, includeChains: false }).effective.agents.find((agent) => agent.name === "shared");
		const snapshotProject = discoverAgentSnapshot(project, "project", undefined, { projectTrusted: true, includeChains: false }).effective.agents.find((agent) => agent.name === "shared");

		assert.equal(directUser?.packageSourceName, "user-package");
		assert.equal(directProject?.packageSourceName, "project-package");
		assert.equal(snapshotUser?.packageSourceName, directUser?.packageSourceName);
		assert.equal(snapshotProject?.packageSourceName, directProject?.packageSourceName);
	});

	it("surfaces malformed in-scope settings while collecting package roots", () => {
		const settingsPath = path.join(home, ".pi", "agent", "settings.json");
		fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
		fs.writeFileSync(settingsPath, "{ malformed", "utf-8");

		assert.throws(
			() => discoverAgentSnapshot(project, "both", undefined, { projectTrusted: true, includeChains: false }),
			(error: unknown) => error instanceof Error
				&& error.message.includes(settingsPath)
				&& error.message.includes("Failed to parse settings file"),
		);
	});

	it("invalidates when project-root policy changes", () => {
		const outer = path.join(tempRoot, "outer");
		const nested = path.join(outer, "nested");
		fs.mkdirSync(path.join(outer, ".git"), { recursive: true });
		writeAgent(path.join(outer, ".pi", "agents", "outer.md"), "outer", "Outer agent");
		writeAgent(path.join(nested, ".pi", "agents", "nested.md"), "nested", "Nested agent");
		writeJson(path.join(nested, ".pi", "settings.json"), { subagents: { projectRootResolution: "git-root" } });

		const gitRoot = discoverAgents(nested, "both", undefined, { projectTrusted: true });
		assert.equal(gitRoot.projectAgentsDir, path.join(outer, ".pi", "agents"));
		assert.equal(gitRoot.agents.some((agent) => agent.name === "outer"), true);
		assert.equal(gitRoot.agents.some((agent) => agent.name === "nested"), false);

		writeJson(path.join(nested, ".pi", "settings.json"), { subagents: { projectRootResolution: "nearest" } });
		const nearest = discoverAgents(nested, "both", undefined, { projectTrusted: true });
		assert.equal(nearest.projectAgentsDir, path.join(nested, ".pi", "agents"));
		assert.equal(nearest.agents.some((agent) => agent.name === "nested"), true);
		assert.equal(nearest.agents.some((agent) => agent.name === "outer"), false);
	});

	it("does not parse chains on the ordinary effective discovery fast path", () => {
		const agentPath = path.join(project, ".pi", "agents", "worker.md");
		const chainPath = path.join(project, ".pi", "chains", "broken.chain.md");
		writeAgent(agentPath, "worker", "Worker");
		fs.mkdirSync(path.dirname(chainPath), { recursive: true });
		fs.writeFileSync(chainPath, "not a valid chain", "utf-8");

		assert.equal(discoverAgents(project, "both", undefined, { projectTrusted: true }).agents.some((agent) => agent.name === "worker"), true);
		assert.equal(discoverAgentsAll(project, undefined, { projectTrusted: true }).chainDiagnostics.some((diagnostic) => diagnostic.filePath === chainPath), true);
	});

	it("discovers from the session's Project root, not a nested .pi/agents under the chat cwd", () => {
		const nested = path.join(project, "packages", "app");
		writeAgent(path.join(project, ".pi", "agents", "root-agent.md"), "root-agent", "Root agent");
		writeAgent(path.join(nested, ".pi", "agents", "nested-agent.md"), "nested-agent", "Nested agent");
		const names = (cwd: string) => discoverAgents(cwd, "both", undefined, { projectTrusted: true }).agents.filter((agent) => agent.source === "project").map((agent) => agent.name);
		assert.deepEqual(names(projectDiscoveryCwd(nested, project)), ["root-agent"]);
		assert.deepEqual(names(projectDiscoveryCwd(nested, undefined)), ["nested-agent"]);
		const outside = path.join(tempRoot, "elsewhere");
		writeAgent(path.join(outside, ".pi", "agents", "outside-agent.md"), "outside-agent", "Outside agent");
		assert.deepEqual(names(projectDiscoveryCwd(outside, project)), ["outside-agent"]);
		assert.equal(projectDiscoveryCwd(path.join(project, "..x"), project), project);
	});

	it("does not parse an untrusted project's settings file, so a malformed one cannot break discovery", () => {
		writeAgent(path.join(home, ".pi", "agent", "agents", "user-agent.md"), "user-agent", "User agent");
		fs.mkdirSync(path.join(project, ".pi"), { recursive: true });
		fs.writeFileSync(path.join(project, ".pi", "settings.json"), "{ bad json", "utf-8");
		assert.ok(discoverAgents(project, "both", undefined, { projectTrusted: false }).agents.some((agent) => agent.name === "user-agent"));
		assert.ok(discoverAgentsAll(project, undefined, { projectTrusted: false }).user.some((agent) => agent.name === "user-agent"));
		assert.throws(() => discoverAgents(project, "both", undefined, { projectTrusted: true }));
	});

	it("reads no Project-root agent source unless the project is trusted, and the cache keys on trust", () => {
		writeAgent(path.join(project, ".pi", "agents", "root-agent.md"), "root-agent", "Root agent");
		writeAgent(path.join(project, ".agents", "legacy-agent.md"), "legacy-agent", "Legacy agent");
		writeJson(path.join(project, ".pi", "settings.json"), { subagents: { agentOverrides: { "root-agent": { disabled: false } } } });
		const projectNames = (projectTrusted?: boolean) => discoverAgents(project, "both", undefined, projectTrusted === undefined ? {} : { projectTrusted }).agents.filter((agent) => agent.source === "project").map((agent) => agent.name).sort();
		assert.deepEqual(projectNames(), []);
		assert.deepEqual(projectNames(false), []);
		assert.deepEqual(projectNames(true), ["legacy-agent", "root-agent"]);
		const all = discoverAgentsAll(project, undefined, { projectTrusted: false });
		assert.deepEqual(all.project, []);
		assert.equal(all.projectSettingsPath, null);
		assert.deepEqual(discoverAgents(project, "project", undefined, { projectTrusted: false }).agents.filter((agent) => agent.source === "project"), []);
	});
});
