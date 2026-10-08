import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { it } from "node:test";
import {
	CHILD_LIFECYCLE_CONTRACT_VERSION,
	listChildLifecycleDeclarations,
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

it("rejects malformed declarations and conflicting producer identity", () => {
	const ownerDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "child-lifecycle-invalid-"));
	try {
		const valid = declaration("producer-a");
		writeChildLifecycleDeclaration(ownerDirectory, valid);
		assert.throws(() => writeChildLifecycleDeclaration(ownerDirectory, { ...valid, providerRunId: "foreign" }), /conflict/i);
		const recordPath = path.join(ownerDirectory, "child-lifecycle", "producer-a.json");
		fs.writeFileSync(recordPath, JSON.stringify({ ...valid, contractVersion: 999 }));
		assert.equal(readChildLifecycleDeclaration(ownerDirectory, "producer-a"), undefined);
	} finally {
		fs.rmSync(ownerDirectory, { recursive: true, force: true });
	}
});
