import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { createNativeSupervisorChannel } from "../../src/intercom/native-supervisor-channel.ts";

it("bounds reminders for unresolved supervisor decisions", async () => {

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'supervisor-settle-check-'));
const handlers = new Map(), tools = new Map(), wakes = [], messages = [];
const pi = {
  on(name, fn) { handlers.set(name, fn); return () => handlers.delete(name); },
  getAllTools: () => [...tools.values()],
  registerTool: tool => tools.set(tool.name, tool),
  sendMessage: (...args) => { wakes.push(args); messages.push({ ...args[0], role: "custom" }); },
  appendEntry() {},
};
const state = { supervisorOwnerSessionId: 'owner', foregroundControls: new Map(), asyncJobs: new Map() };
const channel = createNativeSupervisorChannel(pi, state, { getChannelDirs: () => ({ dirs: [dir] }) });
const settle = (overrides = {}) => handlers.get('agent_before_settle')?.({
  outcome: 'completed', entries: [], context: { canContinue: true, pendingMessages: [], contextMessages: messages }, ...overrides,
});
function request(id, overrides = {}) {
  fs.mkdirSync(path.join(dir, 'requests'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'requests', `${id}.json`), JSON.stringify({
    type: 'subagent.supervisor.request', id, createdAt: Date.now(), expiresAt: Date.now() + 60_000,
    reason: 'need_decision', message: 'Keep strict latency targets?', expectsReply: true,
    runId: 'child', agent: 'oracle', childIndex: 0, orchestratorSessionId: 'owner', ...overrides,
  }));
  channel.activateTransport();
}
try {
  channel.start();
  assert.equal(settle(), undefined, 'no requests: no continuation');
  assert.equal(handlers.has('agent_before_settle'), false, 'no requests: no settle hook');
  request('first');
  assert.equal(wakes.length, 1, 'normal wake still delivered');
  assert.equal(settle({ outcome: 'aborted' }), undefined, 'never override abort');
  assert.equal(settle({ outcome: 'error' }), undefined, 'never retry provider errors');
  assert.equal(settle({ context: { canContinue: true, pendingMessages: [{}] } }), undefined, 'queued wake gets its turn first');
  // Only silent/hidden output earns a continuation.
  messages.push({ role: "assistant", content: [{ type: "thinking", thinking: "hidden" }, { type: "text", text: "   " }] });
  const reminder = settle();
  assert.equal(reminder.continue, true);
  assert.match(reminder.entries[0].content, /explicitly ask the user/);
  assert.deepEqual(reminder.entries[0].details.requestIds, ['first']);
  assert.doesNotMatch(reminder.entries[0].content, /Keep strict latency targets/);
  const warning = settle();
  assert.equal(warning.continue, undefined, 'warning cannot force another model turn');
  assert.equal(warning.entries[0].details.blocked, true);
  assert.doesNotMatch(warning.entries[0].content, /Keep strict latency targets/);
  assert.equal(handlers.has('agent_before_settle'), false, 'exhausted wake unsubscribes');
  assert.equal(settle(), undefined, 'no infinite reminders or warning spam');
  assert.equal(fs.existsSync(path.join(dir, 'replies', 'first.json')), false, 'guard never approves');
  fs.mkdirSync(path.join(dir, 'replies'), { recursive: true });
  await tools.get('subagent_supervisor').execute('tool', { action: 'reply', replyTo: 'first', message: 'Preserve strict targets.' });
  assert.equal(settle(), undefined, 'answered request no longer blocks');
  assert.equal(handlers.has('agent_before_settle'), false);

  request('second');
  assert.equal(settle().continue, true, 'new request receives independent budget');
  fs.rmSync(path.join(dir, 'requests', 'second.json'));
  assert.equal(settle(), undefined, 'removed requests no longer block');
  assert.equal(handlers.has('agent_before_settle'), false);
  request('expired', { expiresAt: Date.now() - 1 });
  request('foreign', { orchestratorSessionId: 'other' });
  request('progress', { reason: 'progress_update', expectsReply: false });
  assert.equal(settle(), undefined, 'expired, foreign, progress excluded');
  request('inactive');
  state.asyncJobs.set('child', { status: 'complete' });
  assert.equal(settle(), undefined, 'completed child excluded');
  state.asyncJobs.clear();
  request('pre-draft-cannot-continue');
  const preDraftContext = { context: { canContinue: false, pendingMessages: [], contextMessages: messages } };
  const appendedReminder = settle(preDraftContext);
  assert.equal(appendedReminder.continue, true, 'appended reminder supplies runnable context');
  assert.equal(appendedReminder.entries[0].customType, 'subagent-supervisor-unanswered');
  const blocked = settle(preDraftContext);
  assert.equal(blocked.continue, undefined);
  assert.equal(blocked.entries[0].details.blocked, true, 'exhausted reminder budget flags instead of looping');
  assert.equal(settle(preDraftContext), undefined, 'pre-draft continuation state cannot reset budget');
  request('approval');
  messages.push({ role: 'assistant', content: [{ type: 'text', text: 'May I approve this child action?' }] });
  assert.equal(settle(), undefined, 'visible escalation does not retry');
  channel.activateTransport();
  assert.equal(handlers.has('agent_before_settle'), false, 'visible escalation stays acknowledged while request remains pending');
  assert.equal(channel.pending.has('approval'), true);
  request('reply-before-settle');
  await tools.get('subagent_supervisor').execute('tool', { action: 'reply', replyTo: 'reply-before-settle', message: 'Approved by existing authority.' });
  assert.equal(handlers.has('agent_before_settle'), false, 'reply immediately clears settle subscription');
  channel.dispose();
  assert.equal(settle(), undefined, 'disposed runtime inert');
} finally {
  channel.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
}

});
