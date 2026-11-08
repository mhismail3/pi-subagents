import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runWorkflowScript, validateWorkflowScript, WorkflowScriptError } from "../../src/workflows/scripted-workflow.ts";

const host = {
  async launch(key: string) { return { key, ok: true, output: "done", runId: `run-${key}`, artifactPaths: [] }; },
  async status(key: string) { return { key, ok: true, output: "done", artifactPaths: [] }; },
  async steer(key: string) { return { key, state: "delivered" as const }; },
  state: { get: () => ({ saved: true }), set: () => undefined },
};

describe("workflow sandbox security backport", () => {
  it("refuses host-process access through API constructors, results and errors", async () => {
    const result = await runWorkflowScript({ ...host, script: `
      function probe(value) {
        try { return value.constructor.constructor("return typeof process")(); } catch { return "refused"; }
      }
      const pending = runs.run("child", { agent: "worker", task: "fixture" });
      const child = await pending;
      const all = await runs.all([{ key: "all", agent: "worker", task: "fixture" }]);
      let thrown;
      try { runs.run(1); } catch (error) { thrown = error; }
      return [globalThis, runs, runs.run, emit, console.log, Promise, pending, pending.then,
        child, all, all.map, thrown, state.get, await state.get("saved")].map(probe);
    ` });
    assert.deepEqual(result.value, Array(14).fill("refused"), "no exposed API value may compile a string that reaches the worker process");
  });

  it("locks stack formatters in both script and runtime realms", async () => {
    const result = await runWorkflowScript({ ...host, script: `
      const sites = [];
      function capture(error, frames) { sites.push(...frames); return "trace"; }
      try { Error.prepareStackTrace = capture; } catch {}
      void new Error("script stack").stack;
      try { runs.run(1); } catch (error) {
        try { error.constructor.prepareStackTrace = capture; } catch {}
        void error.stack;
      }
      console.log(new Error("console stack"));
      return { sites: sites.length, scriptLocked: Object.getOwnPropertyDescriptor(Error, "prepareStackTrace")?.writable === false };
    ` });
    assert.deepEqual(result.value, { sites: 0, scriptLocked: true });
  });

  it("refuses code generation from engine-raised errors and their base constructors", async () => {
    const result = await runWorkflowScript({ ...host, script: `
      Object.defineProperty(globalThis, "locked", { value: 1, writable: false, configurable: false });
      let raised;
      try { Object.defineProperty(globalThis, "locked", { value: 2 }); } catch (error) { raised = error; }
      const targets = [raised.constructor, Object.getPrototypeOf(raised.constructor)];
      return targets.map((value) => { try { return value.constructor("return typeof process")(); } catch { return "refused"; } });
    ` });
    assert.deepEqual(result.value, ["refused", "refused"]);
  });

  it("rejects dynamic imports before any workflow effects, including outside a closed wrapper", async () => {
    for (const script of [
      `emit("must not run"); await import("node:fs");`,
      `return 1;\n})();\nimport("node:fs").catch(() => undefined);\n(() => {`,
    ]) {
      const emitted: unknown[] = [];
      assert.equal(validateWorkflowScript(script).ok, false);
      await assert.rejects(runWorkflowScript({ ...host, script, onEmit: (values) => { emitted.splice(0, emitted.length, ...values); } }),
        (error: unknown) => error instanceof WorkflowScriptError && /cannot load modules with import\(\)/.test(error.message));
      assert.deepEqual(emitted, []);
    }
  });

  it("keeps normal child results, console output, state and emitted JSON working", async () => {
    const emitted: unknown[] = [];
    const result = await runWorkflowScript({ ...host, script: `
      const child = await runs.run("child", { agent: "worker", task: "fixture" });
      const saved = await state.get("saved");
      await state.set("saved", { saved: false });
      console.log("child", child.output);
      emit({ output: child.output });
      return { output: child.output, saved };
    `, onEmit: (values) => { emitted.splice(0, emitted.length, ...values); } });
    assert.deepEqual(result.value, { output: "done", saved: { saved: true } });
    assert.deepEqual(emitted, [{ output: "done" }]);
    assert.deepEqual(result.console, [{ level: "log", text: "child done" }]);
  });
});
