import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { it } from "node:test";
import {
	CHILD_LIFECYCLE_CONTRACT_VERSION,
	listChildLifecycleDeclarations,
	publishChildLifecycleHeaderReady,
	readChildLifecycleDeclaration,
	writeChildLifecycleDeclaration,
	type ChildLifecycleDeclaration,
} from "../../src/runs/shared/child-lifecycle-declaration.ts";

function declaration(producerRunId: string): ChildLifecycleDeclaration {
	return {
		contractVersion: CHILD_LIFECYCLE_CONTRACT_VERSION,
		providerRunId: "provider-run",
		producerRunId,
		parentSessionIdentity: "parent-session",
		launchToolCallId: "launch-tool-call",
		sessionOwnerId: "session-owner",
		sessionFile: `/sessions/${producerRunId}.jsonl`,
		task: `task ${producerRunId}`,
		lifecycleState: "running",
		readiness: "declared",
	};
}

it("persists one versioned lifecycle declaration per producer and paginates retained owner records", () => {
	const ownerDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "child-lifecycle-owner-"));
	try {
		for (let index = 0; index < 40; index++) writeChildLifecycleDeclaration(ownerDirectory, declaration(`producer-${index}`));
		const first = listChildLifecycleDeclarations(ownerDirectory, { limit: 32 });
		assert.equal(first.items.length, 32);
		assert.ok(first.nextCursor);
		const second = listChildLifecycleDeclarations(ownerDirectory, { limit: 32, cursor: first.nextCursor });
		assert.equal(second.items.length, 8);
		assert.equal(new Set([...first.items, ...second.items].map((item) => item.producerRunId)).size, 40);
		assert.equal(readChildLifecycleDeclaration(ownerDirectory, "producer-39")?.sessionFile, "/sessions/producer-39.jsonl");
		assert.equal(readChildLifecycleDeclaration(ownerDirectory, "producer-39/../../other"), undefined);
	} finally {
		fs.rmSync(ownerDirectory, { recursive: true, force: true });
	}
});

it("publishes header readiness only after the canonical Pi session header is complete", () => {
	const ownerDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "child-lifecycle-header-"));
	const sessionDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "child-lifecycle-session-"));
	try {
		const sessionFile = path.join(sessionDirectory, "session.jsonl");
		const candidate = { ...declaration("producer-header"), sessionFile, readiness: "declared" as const };
		writeChildLifecycleDeclaration(ownerDirectory, candidate);
		assert.throws(() => publishChildLifecycleHeaderReady(ownerDirectory, candidate.producerRunId), /header is not ready/i);
		fs.writeFileSync(sessionFile, '{"type":"session","id":"session-id"}\n');
		assert.equal(publishChildLifecycleHeaderReady(ownerDirectory, candidate.producerRunId).readiness, "header-ready");
		fs.writeFileSync(sessionFile, "{truncated");
		assert.throws(() => publishChildLifecycleHeaderReady(ownerDirectory, candidate.producerRunId), /header is not ready/i);
	} finally {
		fs.rmSync(ownerDirectory, { recursive: true, force: true });
		fs.rmSync(sessionDirectory, { recursive: true, force: true });
	}
});

it("rejects malformed declarations and conflicting producer identity", () => {
	const ownerDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "child-lifecycle-invalid-"));
	try {
		const valid = declaration("producer-a");
		writeChildLifecycleDeclaration(ownerDirectory, valid);
		assert.throws(() => writeChildLifecycleDeclaration(ownerDirectory, { ...valid, providerRunId: "foreign" }), /conflict/i);
		assert.throws(() => writeChildLifecycleDeclaration(ownerDirectory, { ...valid, launchToolCallId: "foreign-call" }), /conflict/i);
		assert.throws(() => writeChildLifecycleDeclaration(ownerDirectory, { ...valid, launchToolCallId: "" }), /Invalid/);
		assert.throws(() => writeChildLifecycleDeclaration(ownerDirectory, { ...valid, contractVersion: 1 } as unknown as ChildLifecycleDeclaration), /Invalid/);
		const recordPath = path.join(ownerDirectory, "child-lifecycle", `${createHash("sha256").update("producer-a").digest("hex")}.json`);
		fs.writeFileSync(recordPath, JSON.stringify({ ...valid, contractVersion: 1 }));
		assert.equal(readChildLifecycleDeclaration(ownerDirectory, "producer-a"), undefined);
	} finally {
		fs.rmSync(ownerDirectory, { recursive: true, force: true });
	}
});
