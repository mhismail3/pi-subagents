import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { DIRS, TEMP_ARTIFACTS_DIR, type ArtifactPaths, type ArtifactDirPreference } from "./types.ts";
import { getAgentDir, getConfigDirName, readStatus } from "./utils.ts";
import { acquireSessionLease, type SessionLeaseHandle } from "../runs/shared/session-lease.ts";
const CLEANUP_MARKER_FILE = ".last-cleanup";
// Pi lists only directories under its sessions root, so a marker file there is invisible to it.
const FORK_CLEANUP_MARKER_FILE = ".pi-subagents-fork-cleanup";
const DAY_MS = 24 * 60 * 60 * 1000;
// Kept worktrees can outlive cleanupDays; their handoff record and the patches it points to must stay with them.
const RETAINED_ARTIFACT_DIRS = new Set(["handoffs", "worktree-diffs"]);
export const PROJECT_SUBAGENTS_RELATIVE_DIR = ".pi/subagents";

const PROJECT_ARTIFACT_PATHS = [
	`${PROJECT_SUBAGENTS_RELATIVE_DIR}/artifacts/output.md`,
	`${PROJECT_SUBAGENTS_RELATIVE_DIR}/artifacts/run_worker_input.md`,
	`${PROJECT_SUBAGENTS_RELATIVE_DIR}/artifacts/run_worker_output.md`,
	`${PROJECT_SUBAGENTS_RELATIVE_DIR}/artifacts/run_worker.jsonl`,
	`${PROJECT_SUBAGENTS_RELATIVE_DIR}/artifacts/run_worker_transcript.jsonl`,
	`${PROJECT_SUBAGENTS_RELATIVE_DIR}/artifacts/run_worker_meta.json`,
	`${PROJECT_SUBAGENTS_RELATIVE_DIR}/artifacts/progress/run/progress.md`,
	`${PROJECT_SUBAGENTS_RELATIVE_DIR}/artifacts/outputs/output.md`,
	`${PROJECT_SUBAGENTS_RELATIVE_DIR}/artifacts/outputs/run/output.md`,
];

function globMatchesPath(pattern: string, filePath: string): boolean {
	let expression = "^";
	for (let index = 0; index < pattern.length; index += 1) {
		const character = pattern[index];
		if (character === undefined) break;
		if (character === "*" && pattern[index + 1] === "*") {
			index += 1;
			if (pattern[index + 1] === "/") {
				index += 1;
				expression += "(?:.*/)?";
			} else {
				expression += ".*";
			}
		} else if (character === "*") {
			expression += "[^/]*";
		} else if (character === "?") {
			expression += "[^/]";
		} else if (character === "[") {
			const end = pattern.indexOf("]", index + 1);
			if (end === -1) expression += "\\[";
			else {
				expression += pattern.slice(index, end + 1);
				index = end;
			}
		} else {
			expression += character.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
		}
	}
	try {
		return new RegExp(`${expression}$`).test(filePath);
	} catch {
		return false;
	}
}

function normalizePattern(pattern: string): string {
	return pattern.replace(/^\.\//, "").replace(/^\//, "").replace(/\/+$/, "");
}

function patternMatchesArtifactPath(pattern: string, artifactPath: string): boolean {
	const normalized = normalizePattern(pattern);
	return normalized === PROJECT_SUBAGENTS_RELATIVE_DIR
		|| normalized === "*"
		|| artifactPath.startsWith(`${normalized}/`)
		|| globMatchesPath(normalized, artifactPath);
}

function ignoreFileExcludesProjectArtifacts(filePath: string): boolean {
	if (!fs.existsSync(filePath)) return false;
	try {
		const excluded = new Set<string>();
		for (const rawLine of fs.readFileSync(filePath, "utf-8").split(/\r?\n/)) {
			const line = rawLine.trim();
			if (!line || line.startsWith("#")) continue;
			const negated = line.startsWith("!");
			const pattern = negated ? line.slice(1) : line;
			for (const artifactPath of PROJECT_ARTIFACT_PATHS) {
				if (!patternMatchesArtifactPath(pattern, artifactPath)) continue;
				if (negated) excluded.delete(artifactPath);
				else excluded.add(artifactPath);
			}
		}
		return excluded.size === PROJECT_ARTIFACT_PATHS.length;
	} catch {
		return false;
	}
}

function filesIncludeProjectArtifacts(files: unknown): boolean | undefined {
	if (!Array.isArray(files)) return undefined;
	const included = new Set<string>();
	for (const entry of files) {
		if (typeof entry !== "string") continue;
		const negated = entry.startsWith("!");
		const pattern = negated ? entry.slice(1) : entry;
		for (const artifactPath of PROJECT_ARTIFACT_PATHS) {
			if (!patternMatchesArtifactPath(pattern, artifactPath)) continue;
			if (negated) included.delete(artifactPath);
			else included.add(artifactPath);
		}
	}
	return included.size > 0;
}

/** Returns a package-publishing warning when project artifacts can enter npm packages. */
export function getProjectArtifactPackagingWarning(cwd: string): string | undefined {
	const packagePath = path.join(cwd, "package.json");
	if (!fs.existsSync(packagePath)) return undefined;

	let packageJson: Record<string, unknown>;
	try {
		const parsed: unknown = JSON.parse(fs.readFileSync(packagePath, "utf-8"));
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
		packageJson = parsed as Record<string, unknown>;
	} catch {
		return undefined;
	}

	const filesIncludeArtifacts = filesIncludeProjectArtifacts(packageJson.files);
	if (filesIncludeArtifacts === false) return undefined;

	const npmIgnorePath = path.join(cwd, ".npmignore");
	const ignorePath = fs.existsSync(npmIgnorePath) ? npmIgnorePath : path.join(cwd, ".gitignore");
	if (filesIncludeArtifacts === undefined && ignoreFileExcludesProjectArtifacts(ignorePath)) return undefined;

	return "Project-scoped subagent artifacts can be included when this package is published. Add '.pi/subagents/' to .npmignore, restrict package.json files, or set artifactDir to 'session' or 'temp'.";
}

export function getProjectSubagentsDir(cwd: string): string {
	return path.join(cwd, PROJECT_SUBAGENTS_RELATIVE_DIR);
}

export function getProjectArtifactsDir(cwd: string): string {
	return path.join(getProjectSubagentsDir(cwd), "artifacts");
}

/**
 * The physical path a write to `target` reaches: segments are resolved one by
 * one as the kernel does, so a symlink is followed before any `..` after it, and
 * a dangling link is followed to the file a write through it would create.
 * The tail after the first missing segment is kept as written.
 */
export function existingRealPath(target: string): string {
	const split = (value: string) => value.split(process.platform === "win32" ? /[\\/]+/ : /\/+/);
	const raw = path.isAbsolute(target) ? target : `${process.cwd()}${path.sep}${target}`;
	let current = path.parse(raw).root;
	const pending = split(raw.slice(current.length)).reverse();
	let links = 0;
	let missing = false;
	while (pending.length > 0) {
		const segment = pending.pop()!;
		if (!segment || segment === ".") continue;
		if (segment === "..") { current = path.dirname(current); continue; }
		const next = path.join(current, segment);
		let stat: fs.Stats | undefined;
		if (!missing) { try { stat = fs.lstatSync(next); } catch { missing = true; } }
		if (stat?.isSymbolicLink() && links++ < 40) {
			const link = fs.readlinkSync(next);
			if (path.isAbsolute(link)) current = path.parse(link).root;
			pending.push(...split(path.isAbsolute(link) ? link.slice(current.length) : link).reverse());
			continue;
		}
		current = next;
	}
	return current;
}

/** Pi project state is any path inside a project config directory (`.pi`), except the user's own agent directory. */
function isPiProjectState(target: string): boolean {
	const agentDirs = [path.resolve(getAgentDir()), existingRealPath(getAgentDir())];
	// Case-folded: a case-insensitive volume opens `.PI` as `.pi`.
	const configDirs = new Set([".pi", getConfigDirName().toLowerCase()]);
	return [path.resolve(target), existingRealPath(target)].some((candidate) =>
		candidate.split(path.sep).some((segment) => configDirs.has(segment.toLowerCase()))
		&& !agentDirs.some((dir) => candidate === dir || candidate.startsWith(`${dir}${path.sep}`)));
}

/**
 * The one trust gate for subagent run writes: Pi project state is written only
 * while the session's project is trusted now. It reads the path itself, never a
 * recorded project root, so worktree, machine, subfolder and resumed runs agree.
 */
export function projectWriteAdmitted(target: string, projectTrusted: boolean): boolean {
	return projectTrusted || !isPiProjectState(target);
}

export interface RunWriteScope {
	projectTrusted: boolean;
	/** The run's artifacts root; a refused path moves here (or to temp artifacts). */
	artifactsDir?: string;
}

/** Returns the admitted path, or a stable session-side path for a refused project write. */
export function admitRunWritePath(target: string, scope: RunWriteScope): string {
	if (projectWriteAdmitted(target, scope.projectTrusted)) return target;
	const root = scope.artifactsDir && projectWriteAdmitted(scope.artifactsDir, false) ? scope.artifactsDir : TEMP_ARTIFACTS_DIR;
	const resolved = path.resolve(target);
	const digest = createHash("sha256").update(path.dirname(resolved)).digest("hex").slice(0, 16);
	return path.join(root, "untrusted-project-writes", digest, path.basename(resolved));
}

export function getArtifactsDir(
	sessionFile: string | null,
	projectCwd?: string,
	dirPreference: ArtifactDirPreference = "session",
	projectTrusted = false,
): string {
	switch (dirPreference) {
		case "session":
			if (sessionFile) {
				const sessionDir = path.dirname(sessionFile);
				return path.join(sessionDir, "subagent-artifacts");
			}
			return TEMP_ARTIFACTS_DIR;
		case "temp":
			return TEMP_ARTIFACTS_DIR;
		case "project":
			if (projectCwd && projectWriteAdmitted(getProjectArtifactsDir(projectCwd), projectTrusted)) return getProjectArtifactsDir(projectCwd);
			if (sessionFile) {
				const sessionDir = path.dirname(sessionFile);
				return path.join(sessionDir, "subagent-artifacts");
			}
			return TEMP_ARTIFACTS_DIR;
		default:
			throw new Error(`Unsupported artifactDir ${JSON.stringify(dirPreference)}; expected "project", "session", or "temp".`);
	}
}

export function getArtifactPaths(artifactsDir: string, runId: string, agent: string, index?: number): ArtifactPaths {
	const suffix = index !== undefined ? `_${index}` : "";
	const safeAgent = agent.replace(/[^\w.-]/g, "_");
	const base = `${runId}_${safeAgent}${suffix}`;
	return {
		inputPath: path.join(artifactsDir, `${base}_input.md`),
		outputPath: path.join(artifactsDir, `${base}_output.md`),
		jsonlPath: path.join(artifactsDir, `${base}.jsonl`),
		transcriptPath: path.join(artifactsDir, `${base}_transcript.jsonl`),
		metadataPath: path.join(artifactsDir, `${base}_meta.json`),
	};
}

export function ensureArtifactsDir(dir: string): void {
	fs.mkdirSync(dir, { recursive: true });
}

export function writeArtifact(filePath: string, content: string): void {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	fs.writeFileSync(filePath, content, "utf-8");
}

export function formatOutputArtifactContent(input: {
	output: string;
	error?: string;
	transcriptPath?: string;
	metadataPath?: string;
}): string {
	if (input.output.trim() || !input.error) return input.output;
	const lines = ["Subagent run failed before producing output.", "", "Error:", input.error];
	if (input.transcriptPath) lines.push("", `Transcript: ${input.transcriptPath}`);
	if (input.metadataPath) lines.push(`Metadata: ${input.metadataPath}`);
	return lines.join("\n");
}

export function writeMetadata(filePath: string, metadata: object): void {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	fs.writeFileSync(filePath, JSON.stringify(metadata, null, 2), "utf-8");
}

export function appendJsonl(filePath: string, line: string): void {
	fs.appendFileSync(filePath, `${line}\n`);
}

export function cleanupOldArtifacts(dir: string, maxAgeDays: number): void {
	if (maxAgeDays <= 0 || !fs.existsSync(dir)) return;

	const markerPath = path.join(dir, CLEANUP_MARKER_FILE);
	const now = Date.now();

	if (ranWithinDay(markerPath, now)) return;

	const cutoff = now - maxAgeDays * DAY_MS;

	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === CLEANUP_MARKER_FILE || (entry.isDirectory() && RETAINED_ARTIFACT_DIRS.has(entry.name))) continue;
		removeOldEntry(path.join(dir, entry.name), cutoff);
	}

	fs.writeFileSync(markerPath, String(now));
}

function removeOldEntry(entryPath: string, cutoff: number): void {
	try {
		const stat = fs.lstatSync(entryPath);
		// Read the folder's age before emptying it: removing its files makes it look new.
		const old = stat.mtimeMs < cutoff;
		if (!stat.isDirectory()) {
			if (old) fs.unlinkSync(entryPath);
			return;
		}
		for (const name of fs.readdirSync(entryPath)) removeOldEntry(path.join(entryPath, name), cutoff);
		if (old && fs.readdirSync(entryPath).length === 0) fs.rmdirSync(entryPath);
	} catch {
		// Artifact cleanup is best-effort housekeeping. Skip entries that disappear
		// or become unreadable while scanning so one bad entry does not block the rest.
	}
}

export function cleanupAllArtifactDirs(maxAgeDays: number): void {
	cleanupOldArtifacts(TEMP_ARTIFACTS_DIR, maxAgeDays);

	const sessionsBase = path.join(getAgentDir(), "sessions");
	if (!fs.existsSync(sessionsBase)) return;

	let dirs: string[];
	try {
		dirs = fs.readdirSync(sessionsBase);
	} catch {
		// Session artifact cleanup is best-effort. If the sessions root cannot be read,
		// skip cleanup instead of failing extension startup.
		return;
	}

	const forkMarkerPath = path.join(sessionsBase, FORK_CLEANUP_MARKER_FILE);
	const now = Date.now();
	const pruneForks = maxAgeDays > 0 && !ranWithinDay(forkMarkerPath, now);

	for (const dir of dirs) {
		const artifactsDir = path.join(sessionsBase, dir, "subagent-artifacts");
		try {
			cleanupOldArtifacts(artifactsDir, maxAgeDays);
		} catch {
			// Session cleanup is best-effort. Keep going so one unreadable session dir
			// does not block cleanup for the rest.
		}
		if (pruneForks) removeOldForkCopies(path.join(sessionsBase, dir), now - maxAgeDays * DAY_MS);
	}
	if (!pruneForks) return;
	try {
		fs.writeFileSync(forkMarkerPath, String(now));
	} catch {
		// Without the marker the next load scans again; cleanup must not fail startup.
	}
}

function ranWithinDay(markerPath: string, now: number): boolean {
	try {
		return now - fs.statSync(markerPath).mtimeMs < DAY_MS;
	} catch {
		return false;
	}
}

function removeOldForkCopies(projectDir: string, cutoff: number): void {
	let sessions: fs.Dirent[];
	try {
		sessions = fs.readdirSync(projectDir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const session of sessions) {
		if (!session.isDirectory()) continue;
		const forksDir = path.join(projectDir, session.name, "forks");
		let runIds: string[];
		try {
			// Never follow a symlinked forks folder: the deletes below would land in its target.
			if (!fs.lstatSync(forksDir).isDirectory()) continue;
			runIds = fs.readdirSync(forksDir);
		} catch {
			continue;
		}
		for (const runId of runIds) {
			const runDir = path.join(forksDir, runId);
			const leases: SessionLeaseHandle[] = [];
			try {
				const sessionFiles = idleSessionFiles(runDir, cutoff);
				if (!sessionFiles || asyncRunActive(runId)) continue;
				// A resumed run writes into its old copy under a new run id and holds that file's session lease.
				// Holding the leases while deleting means a resume elsewhere finds either the lease taken or the file gone.
				for (const file of sessionFiles) leases.push(acquireSessionLease({ sessionFile: file, runId: "fork-cleanup", sourceRunId: runId }));
				fs.rmSync(runDir, { recursive: true, force: true });
			} catch {
				// Best-effort like artifact cleanup: a leased copy, or an entry that vanishes or can't be read, is left for the next pass.
			} finally {
				for (const lease of leases) lease.release();
			}
		}
	}
}

// Undefined when anything inside, including a nested fork's copy, was written since cutoff: that keeps the whole folder.
function idleSessionFiles(entryPath: string, cutoff: number, files: string[] = []): string[] | undefined {
	const stat = fs.lstatSync(entryPath);
	if (stat.mtimeMs >= cutoff) return undefined;
	if (!stat.isDirectory()) {
		if (stat.isFile() && entryPath.endsWith(".jsonl")) files.push(entryPath);
		return files;
	}
	for (const name of fs.readdirSync(entryPath)) {
		if (!idleSessionFiles(path.join(entryPath, name), cutoff, files)) return undefined;
	}
	return files;
}

// An async run waiting on a long tool call or a reply can leave its session file untouched for a long time.
function asyncRunActive(runId: string): boolean {
	try {
		const state = readStatus(path.join(DIRS.async, runId))?.state;
		return state === "queued" || state === "running";
	} catch {
		// A status that can't be read may still belong to a live run.
		return true;
	}
}

export function missingForkCopyNote(sessionFile: string): string {
	if (path.basename(path.dirname(path.dirname(sessionFile))) !== "forks") return "";
	return ". It was a forked child's copy of the parent session; such copies are deleted once nothing has written to them for artifactConfig.cleanupDays days (default 7).";
}
