import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, it } from "node:test";
import {
	getArtifactsDir,
	getProjectArtifactPackagingWarning,
	getProjectArtifactsDir,
	getProjectSubagentsDir,
	projectWriteAdmitted,
} from "../../src/shared/artifacts.ts";
import { TEMP_ARTIFACTS_DIR } from "../../src/shared/types.ts";

describe("project write gate", () => {
	it("refuses Pi project state while untrusted, by any case or symlink, and admits the agent dir", () => {
		const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pi-subagents-gate-")));
		const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
		try {
			const project = path.join(root, "project");
			fs.mkdirSync(path.join(project, ".pi", "subagents"), { recursive: true });
			fs.symlinkSync(path.join(project, ".pi"), path.join(root, "alias"), "dir");
			fs.symlinkSync(path.join(".pi", "subagents", "missing.md"), path.join(project, "dangling.md"));
			fs.symlinkSync(path.join(".pi", "subagents"), path.join(project, "link"), "dir");
			fs.symlinkSync(path.join("..", "escaped.md"), path.join(project, ".pi", "subagents", "dl.md"));
			process.env.PI_CODING_AGENT_DIR = path.join(root, "home", ".pi", "agent");
			for (const target of [
				path.join(project, ".pi", "subagents", "artifacts", "out.md"),
				path.join(project, ".PI", "subagents", "out.md"),
				path.join(root, "alias", "subagents", "out.md"),
				path.join(project, "dangling.md"),
				// Raw strings: the kernel resolves `link` before `..`, so both land in `.pi`.
				`${project}${path.sep}link${path.sep}..${path.sep}escaped.md`,
				`${project}${path.sep}link${path.sep}dl.md`,
				`${project}${path.sep}missing${path.sep}..${path.sep}link${path.sep}escaped.md`,
			]) {
				assert.equal(projectWriteAdmitted(target, false), false, target);
				assert.equal(projectWriteAdmitted(target, true), true, target);
			}
			assert.equal(projectWriteAdmitted(path.join(project, "report.md"), false), true);
			assert.equal(projectWriteAdmitted(path.join(root, "home", ".pi", "agent", "sessions", "x.jsonl"), false), true);
		} finally {
			if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
			fs.rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("project-local artifact paths", () => {
	const tempDirs: string[] = [];

	afterEach(() => {
		for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
	});

	function packageDir(packageJson: object, ignore?: { name: ".npmignore" | ".gitignore"; content: string }): string {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-subagents-artifacts-"));
		tempDirs.push(dir);
		fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify(packageJson), "utf-8");
		if (ignore) fs.writeFileSync(path.join(dir, ignore.name), ignore.content, "utf-8");
		return dir;
	}

	it("warns only when package settings can include project artifacts", () => {
		assert.match(getProjectArtifactPackagingWarning(packageDir({ name: "unsafe" })) ?? "", /\.npmignore/);
		assert.equal(getProjectArtifactPackagingWarning(packageDir({ name: "gitignored" }, { name: ".gitignore", content: ".pi/subagents/\n" })), undefined);
		assert.equal(getProjectArtifactPackagingWarning(packageDir({ name: "globignored" }, { name: ".npmignore", content: "**/.pi/subagents/**\n" })), undefined);
		assert.equal(getProjectArtifactPackagingWarning(packageDir({ name: "classignored" }, { name: ".npmignore", content: "[.]pi/subagents/**\n" })), undefined);
		assert.match(getProjectArtifactPackagingWarning(packageDir({ name: "explicit-files-over-ignore", files: [".pi/subagents/**"] }, { name: ".npmignore", content: ".pi/subagents/\n" })) ?? "", /artifactDir/);
		assert.equal(getProjectArtifactPackagingWarning(packageDir({ name: "restricted", files: ["src/**"] })), undefined);
		assert.equal(getProjectArtifactPackagingWarning(packageDir({ name: "malformed-pattern", files: ["[z-a]"] })), undefined);
		assert.match(getProjectArtifactPackagingWarning(packageDir({ name: "broad", files: ["**/*"] })) ?? "", /artifactDir/);
		assert.match(getProjectArtifactPackagingWarning(packageDir({ name: "root-wildcard", files: ["*"] })) ?? "", /artifactDir/);
		assert.match(getProjectArtifactPackagingWarning(packageDir({ name: "included", files: [".pi/subagents/**"] })) ?? "", /artifactDir/);
		assert.equal(getProjectArtifactPackagingWarning(packageDir({ name: "excluded-after-include", files: [".pi/subagents/**", "!.pi/subagents/**"] })), undefined);
		assert.match(getProjectArtifactPackagingWarning(packageDir({ name: "artifacts-included", files: [".pi/subagents/artifacts/**"] })) ?? "", /artifactDir/);
		assert.match(getProjectArtifactPackagingWarning(packageDir({ name: "artifacts-directory-included", files: [".pi/subagents/artifacts"] })) ?? "", /artifactDir/);
		assert.match(getProjectArtifactPackagingWarning(packageDir({ name: "dynamic-input-included", files: [".pi/subagents/artifacts/*_input.md"] })) ?? "", /artifactDir/);
		assert.match(getProjectArtifactPackagingWarning(packageDir({ name: "dynamic-output-included", files: [".pi/subagents/artifacts/*_output.md"] })) ?? "", /artifactDir/);
		assert.match(getProjectArtifactPackagingWarning(packageDir({ name: "dynamic-jsonl-included", files: [".pi/subagents/artifacts/*.jsonl"] })) ?? "", /artifactDir/);
		assert.match(getProjectArtifactPackagingWarning(packageDir({ name: "dynamic-meta-included", files: [".pi/subagents/artifacts/*_meta.json"] })) ?? "", /artifactDir/);
		assert.match(getProjectArtifactPackagingWarning(packageDir({ name: "progress-included", files: [".pi/subagents/artifacts/progress/**"] })) ?? "", /artifactDir/);
		assert.match(getProjectArtifactPackagingWarning(packageDir({ name: "outputs-included", files: [".pi/subagents/artifacts/outputs/**"] })) ?? "", /artifactDir/);
		assert.match(getProjectArtifactPackagingWarning(packageDir({ name: "nested-output-included", files: [".pi/subagents/artifacts/outputs/*/*.md"] })) ?? "", /artifactDir/);
	});

	it("keeps project-scoped paths available as an explicit opt-in", () => {
		const cwd = path.join("tmp", "repo");
		assert.equal(getProjectSubagentsDir(cwd), path.join(cwd, ".pi/subagents"));
		assert.equal(getProjectArtifactsDir(cwd), path.join(cwd, ".pi/subagents", "artifacts"));
		assert.equal(getArtifactsDir(null, cwd, "project", true), path.join(cwd, ".pi/subagents", "artifacts"));
	});

	it("defaults artifacts to the session directory and falls back to temp", () => {
		const cwd = path.join("tmp", "repo");
		const sessionFile = path.join("tmp", "sessions", "parent.jsonl");
		assert.equal(getArtifactsDir(sessionFile, cwd), path.join("tmp", "sessions", "subagent-artifacts"));
		assert.equal(getArtifactsDir(null, cwd), path.join(TEMP_ARTIFACTS_DIR));
	});
});
