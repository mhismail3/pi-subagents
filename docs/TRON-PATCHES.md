# Tron-only patch series

## Index-length skill descriptions

- **Purpose:** the packaged `council-mode` and `pi-subagents` skills carry the host's approved one-line descriptions (at most 160 characters), so the host's skills index lists them without truncation or overflow. Bodies are unchanged.
- **Drop condition:** upstream ships descriptions within the host index limit.

## Host-rendered subagent types

- **Purpose:** `subagent-types` lets the host register one renderer for the advertised agents. With it registered, the extension sets a `subagent_types` section from the same filtered, sorted agents instead of its `advertised_subagents` catalog; without it, the catalog is unchanged.
- **Tests:** `test/unit/advertised-agent-prompt.test.ts` covers the shared agent selection and the single registration; the host's integration test proves the section.
- **Drop condition:** upstream lets a host render the advertised agent section.

## Hosted child task context

- **Purpose:** `child-task-context` owns a session-scoped host registration, validates its UTF-8 prefix at 4 KiB (4,096 bytes; launch refuses a larger prefix with its byte count and the limit), snapshots it into child runtime configuration, and prepends it once at the actual native USER or external TASK delivery boundary. The prefix grants no tools or authority. Workflow, slash and RPC entrypoints use the same launch owner rather than rewriting tool arguments.
- **Limit decision:** Tron Home, 2026-11-16, raised the plan's 2,048-byte design bound to 4 KiB: the approved Tron handoff is 2,000 bytes with a 28-character workspace root, so 2,048 refused delegation for any root longer than about 76 characters.
- **Retention:** the child lifecycle owner retains `child-task-context.json` privately. Resume reloads that original prefix independently of the live registration; a run without the retained file (created before `0.76.1-tron.17`, Tron merge `21ce6aaff`, or launched without a task context) refuses to resume, or an external-job follow-up, while the resumer has a task context; the refusal precedes worktree protection and capacity, naming the run and telling the caller to start a new run, rather than taking the resumer's prefix. Detached native recovery applies the retained prefix after selecting the recovery task. Public lifecycle/status projections do not carry it. Disposal removes only its own registration.
- **Tests:** existing in-process, lifecycle/resume, detached recovery, generic CLI, six named CLI dispatch, native nested-provider and Herdr owner cases cover the contract. The test-root owner allocates private short roots on macOS so its Unix sockets fit the platform address bound.
- **Drop condition:** upstream provides equivalent host-owned task context at every actual delivery boundary, including retained resumes, without caller-side task mutation.

## Status coverage and test-root ownership

- **Purpose:** test entrypoints own their temporary root rather than inheriting a production subagent store. Status and fleet display keep readable runs visible while explicitly reporting unavailable records without rewriting them or inferring process completion. Targeted status with no recorded process proof says unknown.
- **Downstream incident:** Tron #2525.
- **Tests:** the existing temp-paths subprocess writes profile, settings and malformed status fixtures with inherited production-shaped roots and proves those roots remain absent. Existing run-status tests exercise truncated JSON and directory-shaped status files through the public status and fleet tools, retaining valid runs and the corrupt records and markers unchanged.
- **Drop condition:** upstream entrypoints isolate inherited runtime roots and display surfaces report incomplete status coverage without making control or liveness claims.

## Native child global rules

- **Purpose:** native Pi children load the global `AGENTS.md` independently of project-context selection. Agent file, runtime and creation defaults enable global inheritance; explicit global exclusion remains an opt-out. The existing SDK resource override filters project files, and the prompt filter preserves global instructions while excluding project instructions. No new flag or context reader.
- **Maintainer source:** context architecture C1, slice 2.2.
- **Tests:** Tron’s real managed-child request boundary verifies the global marker with project context excluded. The owning prompt-runtime XML case preserves global text while excluding repository text; the owning agent-frontmatter case proves the default. Herdr remote Pi and external CLI context loading remain owned by those runners.
- **Drop condition:** remove when upstream preserves global agent rules independently of native project-context selection, retaining the real child boundary proof.

This fork is based on upstream `v0.76.1`. These changes have not yet been proposed upstream.

## Advertisement lookup shutdown ownership

- **Purpose:** the advertisement owner cancels superseded global npm lookups and cancels/joins its lookup during session shutdown. The resolver uses the existing owned setup-command runner instead of resolving a timeout before npm has exited. Optional discovery failure still permits local agents; unknown tree settlement is diagnostic.
- **Upstream proposal:** [pi-subagents #2474 follow-up](https://github.com/nicobailon/pi-subagents/issues/2474#issuecomment-6790124055); downstream incident Tron #2486.
- **Tests:** `test/unit/global-npm-root.test.ts` asserts immediate PID absence at timeout/abort return; `test/unit/advertisement-barrier.test.ts` preserves first-prompt catalog/loader behavior, local discovery after npm self-signal, and PID absence when real extension shutdown hooks return. Tron's real Gateway prompt/restart journey holds npm discovery across shutdown and checks that it has exited before the next process launches.
- **Drop condition:** remove when upstream advertisement shutdown cancels and joins every pending npm lookup, retaining the process-boundary regressions.

## Workflow sandbox realm isolation

- **Purpose:** keep workflow API objects, promises, results and errors out of the worker-host realm; close constructor/stack-formatter escapes and refuse dynamic imports before script effects.
- **Upstream source:** `125ba5d75b262f5c1d5a61081ad39e49bae52c9d`, `90b66cd8803c01cef5c84e983a69c732e8513fc2`, and `1f9e47b9dd948f0edb731e4193e7796a60d6444c` ([GHSA-6v8j-6w28-2w8r](https://github.com/nicobailon/pi-subagents/security/advisories/GHSA-6v8j-6w28-2w8r)), adapted to the existing inline worker rather than adopting the newer release's packaging or lifecycle changes.
- **Tests:** `test/unit/workflow-sandbox-security.test.ts` exercises constructor/engine-error escapes, locked stack formatters, full-program import refusal, and ordinary child/state/emit behavior through `runWorkflowScript`; the existing scripted-workflow suite covers normal execution contracts.
- **Scope:** no retention, notice, or child lifecycle changes. Ships in `0.76.1-tron.12` (Tron #2338).
- **Drop condition:** remove this adaptation when the fork adopts equivalent upstream worker isolation and refusal checks, retaining the boundary regressions.

## Provider-owned child lifecycle declaration store

- **Purpose:** define one versioned declaration per producer in the lifecycle owner's private run directory, with stable producer lookup and owner-scoped bounded pagination that remains independent of recent status projections. Immutable producer identity cannot be overwritten by a conflicting update; malformed or over-version records fail closed.
- **Maintainer source:** task #573 / approved #554 design, provider-owned lifecycle declaration portion.
- **Tests:** `test/integration/child-lifecycle-declaration.test.ts` verifies persisted declarations, pagination of 40 retained records beyond the 32-item page, exact lookup beyond the first page, invalid IDs/cursors, malformed versions, and conflicting identity. Header-readiness tests reject a missing/truncated header and publish only after a complete Pi session header is present.
- **Status:** foreground and detached-runner create boundaries now publish declarations before creating Pi children and use `publishChildLifecycleHeaderReady` at creation, non-streaming session events, and prompt settlement. Coverage includes single, structured parallel/chain, workflow `runs.run`/`runs.all`/`runs.lanes`, run-ID/keyed/previous-stage resumes, fork context, and immediate-parent nested launches. Declarations live only in the child's run directory; `workflowEdge: { workflowRunId, workflowKey }` makes the existing workflow-row → child-run link verifiable without a duplicate workflow declaration. Exact producer IDs are preserved (`foreground-index:N` or the existing async status child identity); only filenames are SHA-256 encoded. Launches without canonical parent/session evidence do not claim an admitted transcript. Scheduler launch receipts are integrated below; general lifecycle-state transitions remain separate outstanding work.
- **Launch tests:** `test/integration/child-lifecycle-launch.test.ts` drives the provider owners with scripted Pi sessions, checking launch ordering, canonical file/owner/parent, header readiness, workflow edges, shared resume files, and nested immediate parents. Missing headers remain unready; conflicting workflow edges are rejected. Removing the foreground create-boundary publication makes the representative test fail; source restoration is trap-protected and `cmp` verified. Full unit/integration suites pass.
- **Artifact scope:** repacked with the launch wiring and scheduler receipt implementation; no Stable or Debug installation is performed by this lane.
- **Upstream status:** not yet proposed.
- **Artifact:** `artifacts/pi-subagents-0.76.1-tron.4.tgz`; SHA-256 is recorded in the release section below.

## Scheduler-owned durable launch receipt

- **Purpose:** persist a version-1 `launchReceipt` in the existing untrimmed schedule `runs/<scheduleRunId>.json` before any workflow child can launch, naming `scheduleId`, the exact workflow root `providerRunId`/`producerRunId`, and the canonical immediate parent `parentSessionIdentity`/`parentSessionFile`. The executor's internal pre-start callback runs immediately after root ID allocation; the lightweight bridge preserves extension lazy loading. Existing schedule attachment, completion and restart recovery retain the same receipt, independent of bounded history. If a crash precedes async attachment, restart reads only the exact root's owned status through the existing status reader and attaches it to the same run record only when `status.runId` matches the receipt. Missing, malformed or mismatched status retains existing stale-claim handling.
- **Parent authority:** read at firing time from a bounded, complete persisted Pi header matching the current session ID; missing, mismatched, non-file or symlink parents yield `available: false, reason: "canonical-parent-unavailable"`. Explicit internal `lifecycleProvenance` flows into workflow children and suppresses their admitted declarations without removing the runtime session identity or preventing scheduled execution. Ordinary launches retain their current behaviour.
- **Approved design refinement:** a scheduled workflow root owns no Pi transcript, so its receipt deliberately omits `sessionFile` and `sessionOwnerId`. Those fields remain exclusively in each child's existing declaration, linked to the root through `workflowEdge`; there is no duplicate scheduler declaration or transcript map.
- **Tests:** `test/integration/scheduled-lifecycle-receipt.test.ts` runs a timer-fired workflow with valid, missing and mismatched parent fixtures. After scheduler restart and removal of both async attachment fields and the bounded history projection, its untrimmed receipt alone still resolves the root, child declaration and canonical session; invalid parents still execute but publish no admitted child declaration. Missing, mismatched and malformed root status negative controls do not attach and become stale failed launches. Removing the pre-start publication call makes the valid-parent case fail; a shell trap restores source and `cmp` verifies restoration. The existing schedule expected-params fixture now includes explicit unavailable provenance.
- **Validation:** `npm run typecheck`, focused scheduler/lazy-loading regressions, and full `npm run test:all` pass (unit 3,796 passed / 17 skipped; integration 1,186 passed / 7 skipped). The initial full-suite attempt exposed an eager-import regression and one stale expected-params fixture; both were fixed before the successful complete run. A later recovery-validation run hit the previously classified parallel-load `result-watcher.test.ts:86` timeout; the entire watcher file passed in isolation without edits, and the final complete run passed.
- **Upstream status:** not yet proposed. General child lifecycle-state transitions and the Gateway/cross-client admission matrix remain owning-lane work.
- **Drop condition:** remove when upstream retains equivalent schedule launch provenance before child creation and fails closed for unavailable canonical parents, with child-owned transcript declarations preserved.

### Release artifact

- Exactly one retained package tarball: `artifacts/pi-subagents-0.76.1-tron.4.tgz`, built from this fork's compiled package with Task A/B/C changes. SHA-256: `38461c9d9781b023a57c45c6f6cfde7b69470a03cca3425a0c7821556b0dc6fa`. The digest is recorded after packing; the bundled copy of this document cannot embed its own tarball digest.

## External CLI transcript capability declaration

- **Purpose:** make external CLI runners explicitly state that they do not own a Pi transcript. The declaration is present in runner status and workflow receipt metadata; external artifact paths remain artifacts, never Pi transcript references.
- **Maintainer source:** task #573 / approved #554 design, provider-owned external-runner portion.
- **Tests:** `test/integration/external-cli-runner.test.ts` executes the real external runner and asserts the no-transcript declaration. Its negative control removes that declaration and proves the runner normalizer rejects the record.
- **Upstream status:** not yet proposed.
- **Artifact:** `artifacts/pi-subagents-0.76.1-tron.4.tgz`; SHA-256 is recorded in the release section above.
- **Drop condition:** remove when upstream status and receipt contracts explicitly represent external runners as having no Pi transcript; retain the regression test as appropriate.

## Early fork admission and pre-spawn cleanup

- **Purpose:** reject a dirty managed worktree before preparing a fork session, and remove only the fork created by the current launch if the source becomes dirty during fork creation and worktree admission rejects the launch. Cleanup is owned by the fork-context resolver; unrelated or handed-off sessions are not targeted.
- **Maintainer source:** `0c0276d9` (`Prevent rejected launches from orphaning fork sessions`), narrowed to the proven worktree-admission cases.
- **Tests:** `test/integration/fork-context-execution.test.ts` — “rejects a dirty managed worktree before creating a fork session” and “cleans a newly prepared fork when worktree state races before spawn”. Both fail on bare `tron/main` and pass after the change. The complete test file passes 40/40; typecheck passes.
- **Upstream status:** not yet proposed.
- **Drop condition:** remove this delta when upstream admission ordering ensures worktree rejection precedes fork creation and resolver-owned cleanup covers a fork created during an admission race; retain the regression tests as appropriate.

## Resolver-owned cleanup for rejected launches

- **Purpose:** a fork session exists before the child is launched. If foreground child-session creation rejects or async startup fails before the runner proceeds, the resolver removes the prepared fork. The same resolver refuses cleanup after the session has been handed off to a child.
- **Maintainer source:** `0c0276d9` (`Prevent rejected launches from orphaning fork sessions`), narrowed to verified current-upstream rejection seams.
- **Tests:** `test/integration/fork-context-execution.test.ts` — “removes an unhanded fork when foreground child-session creation rejects” and “removes a prepared fork when async startup fails before proceed”. Both fail on the current code before this delta and pass afterward. The complete test file passes 42/42; `npm run typecheck` passes.
- **Upstream status:** not yet proposed.
- **Drop condition:** remove when upstream preserves fork files on every started or handed-off path but cleans them from all reachable pre-handoff foreground and async rejection paths at the resolver owner; retain the tests as appropriate.

## Bounded lifecycle projection in canonical status

- **Purpose:** derive a bounded lifecycle header from the same async status candidate and persist it as the first property in `status.json`; retain active child facts within the header's child bound. Status fields remain authoritative, and lifecycle header is a disposable projection.
- **Maintainer source:** `6af9779b` (`Embed bounded lifecycle header in canonical status`).
- **Tests:** `test/integration/async-execution.part-1.test.ts` — terminal status header identity/state and first-property persistence; `test/unit/async-status-projection.test.ts` — size bounds, omitted children, stable projection under unbounded result errors, and retention of active children. On bare `tron/main`, the integration assertion failed because first property was `lifecycleArtifactVersion`, not `lifecycleProjection`. After the delta, projection unit test passes 21/21 and the targeted terminal-status integration test passes.
- **Upstream status:** not yet proposed.
- **Drop condition:** remove when upstream writes an equivalent versioned, bounded first-property lifecycle header on all status persistence/update paths and preserves active children under the header bound; retain the regression tests as appropriate.

### Lifecycle header terminal and child facts

- **Purpose:** preserve explicit run end timestamps and bounded child session-file/owner identifiers in internal lifecycle projections; reject empty, NUL-containing, or over-4-KiB session identifiers.
- **Maintainer source:** `e7353c0f` (`Preserve terminal and child lifecycle header facts`).
- **Tests:** `test/unit/async-status-projection.test.ts` asserts terminal `endedAt` and child `sessionFile` retention. It failed before the delta (`20 !== 30`) and passes afterward.
- **Upstream status:** not yet proposed.
- **Drop condition:** remove when upstream lifecycle projection preserves exact end timestamps and equally bounded child session identity; retain the regression test as appropriate.

### Public snapshot timestamp compatibility

- **Purpose:** keep logical `endedAt` in the internal lifecycle header without changing the existing public widget snapshot's last-update timestamp; retain UTF-16-bounded display text at its expected UTF-8 size.
- **Maintainer source:** `035de2bd` (`Preserve public snapshot timestamps in lifecycle projection`).
- **Tests:** `test/unit/async-status-projection.test.ts` — Unicode display-field byte length and public terminal snapshot timestamp. The timestamp test failed before the delta (`20` instead of expected public `30`) and passes afterward.
- **Upstream status:** not yet proposed.
- **Drop condition:** remove when upstream separates internal logical completion time from public snapshot timestamp without regressing UTF-8 bounded display labels; retain the tests as appropriate.

### Preserve lifecycle root under byte fencing

- **Purpose:** retain the run root while reducing low-priority descendants until the complete lifecycle envelope fits its 30-KiB serialized bound; mark byte-limit and omitted-child facts accurately.
- **Maintainer source:** `5c2b4ab3` (`Harden lifecycle header bounds and slash test isolation`). The unrelated test-home isolation edit for slash custom-message tests is not ported: the task’s clean isolated test environment already provides test HOME isolation, and it does not affect lifecycle behavior.
- **Tests:** `test/unit/async-status-projection.test.ts` builds a large Unicode/long-path fleet, requires root identity and state to survive, and requires the whole header envelope to remain within 30 KiB. It fails before the delta because all runs are dropped and lifecycle creation throws; it passes afterward.
- **Upstream status:** not yet proposed.
- **Drop condition:** remove when upstream keeps the lifecycle root under the header's serialized byte cap while shedding descendants in retention order; retain the regression test as appropriate.

## Test fixture isolation and Herdr timeout ownership

- **Purpose:** keep timeout completion alive for silent spawned Herdr commands, pin user-agent-dir fixture state to each temporary home, and make retention test timestamps relative to wall time.
- **Maintainer source:** `51a4baee` (`Stabilize isolated unit fixtures and Herdr timeouts`).
- **Tests:** `test/unit/herdr-inspector.test.ts` adds a subprocess-level test that failed before the source change because the process exited before returning `TIMEOUT`; it passes after retaining the timeout handle. Existing agent/profile/skill fixtures now restore `PI_CODING_AGENT_DIR`; `async-retention.test.ts` uses a relative wall-clock anchor to avoid mtime comparison races.
- **Upstream status:** not yet proposed.
- **Drop condition:** remove when upstream no longer unrefs a promise-owning timeout and these fixtures can run without ambient user-directory or historical-time interference; retain regression coverage as appropriate.

## Preserve original session ownership across resumes

- **Purpose:** carry a stable `sessionOwnerId` alongside `sessionFile`, distinct from the execution `runId` and workflow key, so a later resumed run retains the original file binding without guessing owner identity from a path. The field stays in private lifecycle headers and is validated when read from recovery descriptors/results.
- **Maintainer source:** `d3bd36e5` (`Preserve original session ownership through subagent resumes`).
- **Tests:** `test/unit/async-status-projection.test.ts` proves private root and child binding evidence remains in lifecycle headers while public snapshots omit it, and that lifecycle headers retain graph-derived running host monitors; `test/unit/async-resume.test.ts` proves explicit owner continuity across executions, no path-derived legacy reconstruction, rejects unsafe recovery-descriptor owners, and prevents a multi-step child from inheriting its workflow parent's owner. `test/integration/single-execution.part-1.test.ts` launches a real async child, completes and resumes it, and verifies the imported result retains its original owner; it also verifies an awaited workflow child carries owner evidence. `test/integration/intercom-result-delivery.test.ts` performs a real completed chain-root attachment and asserts the imported child keeps its own `sessionOwnerId` and `sessionFile`, distinct from the parent. Its negative control removing owner propagation from `chain-root-attachment.ts` fails. The runner now forwards that imported owner into the attached step result.
- **Upstream status:** not yet proposed.
- **Artifact:** packaged as `artifacts/pi-subagents-0.76.1-tron.3.tgz`; SHA-256 is recorded in the lane 560 validation summary.
- **Drop condition:** remove when upstream retains an explicit original session owner across all fresh/revival paths and recovery descriptors/results while keeping it out of public projections; retain the tests as appropriate.

## Supervisor progress delivered as stored context (tron.5)

- **Purpose:** a supervisor request without a reply (progress) reaches the parent as one displayed `subagent_supervisor_request` custom message with `triggerTurn: false`, instead of being deleted. Decisions and questions are unchanged. This restores the parent's access to child progress without interrupting it (Tron maintainer decision on #611).
- **Change:** `src/intercom/native-supervisor-channel.ts`, commit `b4980655`.
- **Tests:** supervisor ask registration and native supervisor channel unit tests: one stored, displayed send, no turn, request file removed, and decisions still wake.
- **Upstream status:** not yet proposed. Upstream #2229/#2230 deliberately removed progress from parent turns; this keeps that (no turn) but retains the context.
- **Drop condition:** remove when upstream delivers progress as non-turn context.

## Causing tool call in child lifecycle declarations (tron.5)

- **Purpose:** each child lifecycle declaration (now version 2) records `launchToolCallId`, the exact tool execution that caused this child run to launch, so a host can prove the backward edge from a parent tool call, including code-mode nested calls, to its children. It is absent only for launches no tool execution caused (scheduler timers, automatic revival), which state their launch kind.
- **Change:** `src/runs/shared/child-lifecycle-declaration.ts`, `src/runs/shared/child-lifecycle-launch.ts` and launch owners, commit `544eb099`.
- **Tests:** child lifecycle declaration and launch integration tests, per launch kind.
- **Upstream status:** not yet proposed.
- **Drop condition:** remove when upstream declarations carry the causing tool call.


## Per-child workflow settlement is context only (tron.5)

- **Purpose:** `subagent-incremental-child-notify` is always sent with `triggerTurn: false`. In Tron, every case where the parent must act has its own wake: async workflow completion (`subagent-notify`), the foreground tool result, scheduled completion (quiet schedules still wake on failure, stop or pause), supervisor decisions and attention control notices. A per-child wake therefore only interrupted the parent, and in the idle path it produced a separate wake prompt that the host could not tie to its note (Tron maintainer decision on #611).
- **Change:** `src/runs/foreground/subagent-executor.ts` (the one emitter call site); the now-unused `incrementalChildCompletionTriggersTurn` and its two unit tests are removed.
- **Tests:** notify and parent-wake unit tests (69) and the workflow result publication and single-execution integration files (146) pass. Tron's Gateway E2E verifies the independent wakes, including a real quiet scheduled failure.
- **Upstream status:** not proposed. Upstream (#2027/#2273) intentionally wakes on actionable child outcomes, for hosts without a separate workflow completion wake.
- **Drop condition:** remove if Tron adopts upstream's per-child wake policy.

### tron.5 release

- Package version `0.76.1-tron.5`. The Tron repository's `update:pi-subagents` packs and pins the self-contained closure from this commit; the Tron repository's artifacts are the release authority.

## Reply-block guidance is secondary to script files (tron.6)

- **Purpose:** model-facing guidance (tool description, `workflow` schema, error and doctor hints, executor script-text hint, scheduled-run hint, workflow docs, and the `skills/pi-subagents` and `skills/council-mode` references) recommends a script file under the request cwd (`workflow: "./.pi/<name>.js"`) and describes `workflow: true` (one reply block) as supported but not recommended. Behaviour is unchanged. This follows the Tron maintainer decision that workflow scripts stay out of chat (Tron #646).
- **Change:** commits `3b391aea` (source, tests, docs) and `f192a228` (skills). Skill examples are script bodies, so their fences are tagged `js`.
- **Tests:** the pinned wording in the tool-description, schema, doctor and single-execution (`reports missing and empty workflow script files before validation`) tests is updated. Reverting the executor hint to the previous source fails that integration case. The skill policy tests (`pi-subagents-policy-guidance`, `writer-budget-guidance`) run against the edited skills.
- **Upstream status:** not yet proposed.
- **Drop condition:** remove when upstream model-facing guidance recommends script files over reply blocks.

### tron.6 release

- Package version `0.76.1-tron.6`. The Tron repository's `update:pi-subagents` packs and pins the self-contained closure from this commit; the Tron repository's artifacts are the release authority.

## A workflow's outcome waits for its child launches (tron.7)

- **Purpose:** `runWorkflowScript` settles on a stop, reload or timeout without waiting for a `runs.run` launch that is still stopping its child, and that launch then records the child's outcome in the workflow's mission (`updateMission` of its workflow children) and status. The executor published the workflow's terminal outcome first, so an owner that joins that terminal state (a stopped Tron Home task, then its disposed fixture root) moved on while those writes were still to come; Tron's nested E2E failed teardown with `ENOTEMPTY ... agent/missions` (Tron #1078). Both the async and foreground workflow hosts now track their launches (`src/workflows/workflow-launch-join.ts`) and join them before publishing the outcome, bounded by `WORKFLOW_LAUNCH_JOIN_MS` (30 s); a launch still running at the bound is reported with a `[pi-subagents] Workflow '<id>' published its outcome with N child launch(es) still settling` warning instead of holding the workflow forever. `runWorkflowScript` itself keeps settling without its launches, so a host without a join is unchanged.
- **Tests:** `test/unit/workflow-launch-join.test.ts` (a stopped workflow's outcome follows its stopping launch's recorded outcome; an unsettled launch is reported at the bound). Tron's `home-task-subagents-controls.e2e.test.ts` holds the stopped child runner's terminal state and asserts that the stopped task settles only after the workflow's mission names that child's outcome; it fails with `tron.6`.
- **Upstream status:** not yet proposed.
- **Drop condition:** remove when upstream hosts join in-flight workflow launches before publishing a workflow outcome.

### tron.7 release

- Package version `0.76.1-tron.7`. The Tron repository's `update:pi-subagents` packs and pins the self-contained closure from this commit; the Tron repository's artifacts are the release authority.

## Background runs on Pi hosts without chord (tron.8)

- **Purpose:** Pi 1.2.0 removed `@earendil-works/chord` from `pi-coding-agent`, but the detached runner's preflight required the chord aliases on every host from 0.85, so every async launch failed with "does not provide @earendil-works/chord, @earendil-works/chord/context" once Tron moved to Pi 1.3.0 (Tron #1340).
- **Change:** a cherry-pick of upstream `31022abc` (#2855, released in 0.78.0): chord is aliased whenever the host provides it and required only when the host manifest declares it.
- **Tests:** upstream's `host-peer-runtime-imports` cases and the async spawn preload test. Tron's nested Gateway suite (Home task subagents, managed attribution, workflow children, rollback) passes on Pi 1.3.0 with this build and fails without it.
- **Upstream status:** upstream fix; this is a backport.
- **Drop condition:** remove when the fork rebases onto pi-subagents 0.78.0 or later.

### tron.8 release

- Package version `0.76.1-tron.8`. The Tron repository's `update:pi-subagents` packs and pins the self-contained closure from this commit; the Tron repository's artifacts are the release authority.

## Custom-message runs stay out of watchdog user scope (tron.9)

- **Purpose:** Pi 1.2 fires `before_agent_start` for runs a custom message starts (`sendMessage(..., { triggerTurn: true })`, as subagent wakes do), with no `prompt`. The watchdog then took the event's system prompt as the user's prompt and showed it to its reviewer as a requirement, once Tron moved to Pi 1.3.0 (Tron #1340).
- **Change:** a cherry-pick of upstream `a938bf67` (#2928): a `custom` run adds nothing to the watchdog's user scope, and the system prompt is never read as a prompt.
- **Tests:** upstream's `watchdog-runtime` cases (50 pass). Tron's nested Gateway suite and the previous (tron.8) -> candidate -> previous rollback probe pass on Pi 1.3.0.
- **Upstream status:** upstream fix (released in 0.79.0); this is a backport.
- **Drop condition:** remove when the fork rebases onto pi-subagents 0.79.0 or later.

### tron.9 release

- Package version `0.76.1-tron.9`. The Tron repository's `update:pi-subagents` packs and pins the self-contained closure from this commit; the Tron repository's artifacts are the release authority.

## A foreground child its parent's stop ended is stopped (tron.11)

- **Purpose:** a stop of the parent's turn (Tron's phone abort) ends a live foreground `subagent` child through the tool call's signal. The child was reported failed: `abortedAsStopped` was set only for workflow children, so `result.stopped` stayed unset and Tron projected the child's process row and its delegated run as failed problems (Tron #2238).
- **Change:** the single foreground path always reports a child its parent's signal ended as stopped. The signal belongs to the parent (its tool call or its workflow), never to the child's own failure; a session shutdown, an interrupt or a timeout keeps its own outcome.
- **Tests:** `test/integration/single-execution.part-2.test.ts` "reports a foreground child stopped by its parent's abort as stopped, not failed" fails with `tron.10`. Tron's `delegation-process.e2e.test.ts` asserts the stopped child row and run at the real Gateway process boundary.
- **Upstream status:** not yet proposed.
- **Drop condition:** remove when upstream reports a foreground child ended by its parent's abort signal as stopped.

### tron.11 release

- Package version `0.76.1-tron.11`. The Tron repository's `update:pi-subagents` packs and pins the self-contained closure from this commit; the Tron repository's artifacts are the release authority.

### tron.12 release

- Package version `0.76.1-tron.12`: tron.11 plus the workflow sandbox realm isolation above, and runtime `undici` 8.12.3 (from 8.10.2; Tron #2324). The Tron repository's `update:pi-subagents` packs and pins the self-contained closure from this commit; the Tron repository's artifacts are the release authority.

## Progress liveness replaces wall-clock defaults; waits sleep on events (tron.28)

- **Purpose:** Tron owns stall detection in one progress-liveness owner (Tron #2748): a run is stalled only when its transcript, tool output, check-ins and command CPU all stop. The package's own wall-clock limits cut long but busy runs and duplicated that owner. Its waits polled where completion events exist (Tron #2757).
- **Change:** removes the 30-minute defaults for foreground and single async runs, `bg_wait` and headless auto-drain (a deadline applies only when the call, agent or config `timeoutMs`/`waitTool.defaultTimeoutMs` sets one). Removes the abandoned-slot timeout and its `capacity.abandonedSlotReleaseAfterMs` config (now refused): a failed run's slot is freed as soon as its runner PID is dead (`releasedBy: "dead-runner"`, workflow `deadChildren`). `bg_wait` wakes on events and keeps its 1 s reconcile read (capped at the deadline): a drained nested run can complete without an event on the waiting bus (`supervisor-ask-registration` nested A → B → C hangs without it), so the read stays alongside the event wake. The supervisor channel drops its 5 s safety poll on the native-watcher path; a watcher that stalls without an error event no longer self-heals (residual risk). A foreign no-deadline wait subscription is swept a grace period (24 h) after its creation; an owner that reopens after that loses its wake (residual risk).
- **Tests:** `test/unit/timeout-defaults.test.ts` (no default deadline), `async-execution.test.ts` (children carry only agent deadlines), `auto-drain.test.ts` "passes no deadline to wait", `active-async-capacity.test.ts` "frees a failed run's slot as soon as its runner PID is dead" and the workflow dead-children case, `pi-coding-agent-dir.test.ts` "refuses the removed async capacity cleanup policy", `doctor.test.ts`, `native-supervisor-channel.test.ts` "arms no interval while native watchers are healthy", `schemas.test.ts` timeout description, `wait-subscriptions.test.ts` "sweeps a no-deadline record" (fails on the first tron.28 commit), integration `single-execution.part-2` foreground default. All fail on tron.27.
- **Upstream status:** Tron-only product decision; not proposed.
- **Drop condition:** none while Tron owns run liveness.

### tron.28 release

- Package version `0.76.1-tron.28`. The Tron repository's `update:pi-subagents` packs and pins the self-contained closure from this commit; the Tron repository's artifacts are the release authority.

## Tool-gated required child extensions (tron.29)

- **Purpose:** a host-required child extension may name `toolNames`; it loads only for a child whose own `tools` list names one of them and whose effective allowlist still allows it, so `computer` reaches only children that ask for it (Tron #2484). A ceiling or exclusion never opts a child in; nested children carry the admitted registry and re-filter it against their own tools; `toolNames` with `requireForAllRunners` is refused at registration.
- **Upstream source:** [nicobailon/pi-subagents#3281](https://github.com/nicobailon/pi-subagents/pull/3281) head `31f2ddd554586497ef4d00499c2933fcbce23b78`, cherry-picked onto tron.28 (upstream closed it without merging).
- **Tests:** `test/unit/required-child-extensions.test.ts` (validation, gate, nested re-filter, registration refusal) and `test/unit/child-session-queued.test.ts` "hands the loader the gated extension only when the agent explicitly requests its tool".
- **Drop condition:** upstream ships equivalent per-tool gating of host-required child extensions.

### tron.29 release

- Package version `0.76.1-tron.29`: tron.28 plus the gating above, the #2562 resume refusal (see Hosted child task context, Retention) and polling test file barriers (Tron #2774). The Tron repository's `update:pi-subagents` packs and pins the self-contained closure from this commit; the Tron repository's artifacts are the release authority.

## Versioned workflow status (tron.30)

- **Purpose:** the workflow executor's `status.json` carries `lifecycleArtifactVersion: 3` like every other run mode, so Tron reads one lifecycle artifact version and drops its unversioned-artifact reader (Tron #2777).
- **Tests:** `test/unit/workflow-status-version.test.ts` (the first and the settled workflow status write are both stamped).
- **Drop condition:** upstream stamps workflow status with the lifecycle artifact version.

### tron.30 release

- Package version `0.76.1-tron.30`: tron.29 plus the versioned workflow status above. The Tron repository's `update:pi-subagents` packs and pins the self-contained closure from this commit; the Tron repository's artifacts are the release authority.

## Short wait-tool text (tron.31)

- **Purpose:** `bg_wait`'s description and parameter descriptions say what the tool does and how to call it, once; the repeated "native notification" guidance and config-internals prose are gone (about 3.7 KB less on every parent request; Tron #2823).
- **Tests:** `test/unit/schemas.test.ts` (the wait schema keeps its fields and the id, nonBlocking and timeout semantics).
- **Drop condition:** upstream ships an equally short wait-tool description.

### tron.31 release

- Package version `0.76.1-tron.31`: tron.30 plus the short wait-tool text above. The Tron repository's `update:pi-subagents` packs and pins the self-contained closure from this commit; the Tron repository's artifacts are the release authority.

## Short subagent parameter text (tron.32)

- **Purpose:** 42 management and scheduling parameters of `subagent` drop their descriptions; the field name, type and the guide topics already say how to use them (about 2.8 KB less on every subagent-enabled request; Tron #2823). Execution, workflow, output, context, acceptance and timeout fields keep theirs.
- **Tests:** `test/unit/schemas.test.ts` (fields, types and bounds unchanged; text assertions only on fields that keep a description).
- **Drop condition:** upstream ships an equally short parameter schema.

### tron.32 release

- Package version `0.76.1-tron.32`: tron.31 plus the short subagent parameter text above.
