# Tron-only patch series

This queue is rebased on upstream `v0.90.0` and released as `0.90.0-tron.4`; the Tron repository's `update:pi-subagents` packs and pins the closure, and its artifacts are the release authority. Unless a section names an upstream PR, the change has not been proposed upstream.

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
- **Retention:** the launching run's directory retains `child-task-context.json` privately. Resume reloads that original prefix independently of the live registration; a run without the retained file (created before `0.76.1-tron.17`, Tron merge `21ce6aaff`, or launched without a task context) refuses to resume, or an external-job follow-up, while the resumer has a task context; the refusal precedes worktree protection and capacity, naming the run and telling the caller to start a new run, rather than taking the resumer's prefix. Detached native recovery applies the retained prefix after selecting the recovery task. Public lifecycle/status projections do not carry it. Disposal removes only its own registration.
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

## Advertisement lookup shutdown ownership

- **Purpose:** upstream (0.85, #3117) cancels the advertisement's `npm root -g` lookup on reload and session switch, but resolves before npm has exited and does not join it at `session_shutdown`. Cancel and timeout now resolve only after the child's `exit`, and `session_shutdown` awaits the advertisement lookup, so no lookup outlives the session that started it. Optional discovery failure still permits local agents.
- **Upstream proposal:** [pi-subagents #2474 follow-up](https://github.com/nicobailon/pi-subagents/issues/2474#issuecomment-6790124055); downstream incident Tron #2486.
- **Tests:** `test/unit/global-npm-root.test.ts` asserts PID absence the moment timeout or abort returns; `test/unit/advertisement-barrier.test.ts` preserves first-prompt catalog/loader behavior, local discovery after npm self-signal, and PID absence when real extension shutdown hooks return. Tron's real Gateway prompt/restart journey holds npm discovery across shutdown and checks that it has exited before the next process launches.
- **Drop condition:** remove when upstream advertisement shutdown cancels and joins every pending npm lookup, retaining the process-boundary regressions.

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

## Per-child workflow settlement is context only (tron.5)

- **Purpose:** `subagent-incremental-child-notify` is always sent with `triggerTurn: false`. In Tron, every case where the parent must act has its own wake: async workflow completion (`subagent-notify`), the foreground tool result, scheduled completion (quiet schedules still wake on failure, stop or pause), supervisor decisions and attention control notices. A per-child wake therefore only interrupted the parent, and in the idle path it produced a separate wake prompt that the host could not tie to its note (Tron maintainer decision on #611).
- **Change:** `src/runs/foreground/subagent-executor.ts` (the one emitter call site); the now-unused `incrementalChildCompletionTriggersTurn` and its two unit tests are removed.
- **Tests:** notify and parent-wake unit tests (69) and the workflow result publication and single-execution integration files (146) pass. Tron's Gateway E2E verifies the independent wakes, including a real quiet scheduled failure.
- **Upstream status:** not proposed. Upstream (#2027/#2273) intentionally wakes on actionable child outcomes, for hosts without a separate workflow completion wake.
- **Drop condition:** remove if Tron adopts upstream's per-child wake policy.

## Reply-block guidance is secondary to script files (tron.6)

- **Purpose:** model-facing guidance (tool description, `workflow` schema, error and doctor hints, executor script-text hint, scheduled-run hint, workflow docs, and the `skills/pi-subagents` and `skills/council-mode` references) recommends a script file under the request cwd (`workflow: "./.pi/<name>.js"`) and describes `workflow: true` (one reply block) as supported but not recommended. Behaviour is unchanged. This follows the Tron maintainer decision that workflow scripts stay out of chat (Tron #646).
- **Change:** commits `3b391aea` (source, tests, docs) and `f192a228` (skills). Skill examples are script bodies, so their fences are tagged `js`.
- **Tests:** the pinned wording in the tool-description, schema, doctor and single-execution (`reports missing and empty workflow script files before validation`) tests is updated. Reverting the executor hint to the previous source fails that integration case. The skill policy tests (`pi-subagents-policy-guidance`, `writer-budget-guidance`) run against the edited skills.
- **Upstream status:** not yet proposed.
- **Drop condition:** remove when upstream model-facing guidance recommends script files over reply blocks.

## A workflow's outcome waits for its child launches (tron.7)

- **Purpose:** `runWorkflowScript` settles on a stop, reload or timeout without waiting for a `runs.run` launch that is still stopping its child, and that launch then records the child's outcome in the workflow's mission (`updateMission` of its workflow children) and status. The executor published the workflow's terminal outcome first, so an owner that joins that terminal state (a stopped Tron Home task, then its disposed fixture root) moved on while those writes were still to come; Tron's nested E2E failed teardown with `ENOTEMPTY ... agent/missions` (Tron #1078). Both the async and foreground workflow hosts now track their launches (`src/workflows/workflow-launch-join.ts`) and join them before publishing the outcome, bounded by `WORKFLOW_LAUNCH_JOIN_MS` (30 s); a launch still running at the bound is reported with a `[pi-subagents] Workflow '<id>' published its outcome with N child launch(es) still settling` warning instead of holding the workflow forever. `runWorkflowScript` itself keeps settling without its launches, so a host without a join is unchanged.
- **Tests:** `test/unit/workflow-launch-join.test.ts` (a stopped workflow's outcome follows its stopping launch's recorded outcome; an unsettled launch is reported at the bound). Tron's `home-task-subagents-controls.e2e.test.ts` holds the stopped child runner's terminal state and asserts that the stopped task settles only after the workflow's mission names that child's outcome; it fails with `tron.6`.
- **Upstream status:** not yet proposed.
- **Drop condition:** remove when upstream hosts join in-flight workflow launches before publishing a workflow outcome.

## A foreground child its parent's stop ended is stopped (tron.11)

- **Purpose:** a stop of the parent's turn (Tron's phone abort) ends a live foreground `subagent` child through the tool call's signal. The child was reported failed: `abortedAsStopped` was set only for workflow children, so `result.stopped` stayed unset and Tron projected the child's process row and its delegated run as failed problems (Tron #2238).
- **Change:** the single foreground path always reports a child its parent's signal ended as stopped. The signal belongs to the parent (its tool call or its workflow), never to the child's own failure; a session shutdown, an interrupt or a timeout keeps its own outcome.
- **Tests:** `test/integration/single-execution.part-2.test.ts` "reports a foreground child stopped by its parent's abort as stopped, not failed" fails with `tron.10`. Tron's `delegation-process.e2e.test.ts` asserts the stopped child row and run at the real Gateway process boundary.
- **Upstream status:** not yet proposed.
- **Drop condition:** remove when upstream reports a foreground child ended by its parent's abort signal as stopped.

## Progress liveness replaces wall-clock defaults; waits sleep on events (tron.28)

- **Purpose:** Tron owns stall detection in one progress-liveness owner (Tron #2748): a run is stalled only when its transcript, tool output, check-ins and command CPU all stop. The package's own wall-clock limits cut long but busy runs and duplicated that owner. Its waits polled where completion events exist (Tron #2757).
- **Change:** removes the 30-minute defaults for foreground and single async runs, `bg_wait` and headless auto-drain (a deadline applies only when the call, agent or config `timeoutMs`/`waitTool.defaultTimeoutMs` sets one). Removes the abandoned-slot timeout and its `capacity.abandonedSlotReleaseAfterMs` config (now refused): a failed run's slot is freed as soon as its runner PID is dead (`releasedBy: "dead-runner"`, workflow `deadChildren`). `bg_wait` wakes on events and keeps its 1 s reconcile read (capped at the deadline): a drained nested run can complete without an event on the waiting bus (`supervisor-ask-registration` nested A → B → C hangs without it), so the read stays alongside the event wake. The supervisor channel drops its 5 s safety poll on the native-watcher path; a watcher that stalls without an error event no longer self-heals (residual risk). A foreign no-deadline wait subscription is swept a grace period (24 h) after its creation; an owner that reopens after that loses its wake (residual risk).
- **Tests:** `test/unit/timeout-defaults.test.ts` (no default deadline), `async-execution.test.ts` (children carry only agent deadlines), `auto-drain.test.ts` "passes no deadline to wait", `active-async-capacity.test.ts` "frees a failed run's slot as soon as its runner PID is dead" and the workflow dead-children case, `pi-coding-agent-dir.test.ts` "refuses the removed async capacity cleanup policy", `doctor.test.ts`, `native-supervisor-channel.test.ts` "arms no interval while native watchers are healthy", `schemas.test.ts` timeout description, `wait-subscriptions.test.ts` "sweeps a no-deadline record" (fails on the first tron.28 commit), integration `single-execution.part-2` foreground default. All fail on tron.27.
- **Upstream status:** Tron-only product decision; not proposed.
- **Drop condition:** none while Tron owns run liveness.

## Tool-gated required child extensions (tron.29)

- **Purpose:** a host-required child extension may name `toolNames`; it loads only for a child whose own `tools` list names one of them and whose effective allowlist still allows it, so `computer` reaches only children that ask for it (Tron #2484). A ceiling or exclusion never opts a child in; nested children carry the admitted registry and re-filter it against their own tools; `toolNames` with `requireForAllRunners` is refused at registration.
- **Upstream source:** [nicobailon/pi-subagents#3281](https://github.com/nicobailon/pi-subagents/pull/3281) head `31f2ddd554586497ef4d00499c2933fcbce23b78`, cherry-picked onto tron.28 (upstream closed it without merging).
- **Tests:** `test/unit/required-child-extensions.test.ts` (validation, gate, nested re-filter, registration refusal) and `test/unit/child-session-queued.test.ts` "hands the loader the gated extension only when the agent explicitly requests its tool".
- **Drop condition:** upstream ships equivalent per-tool gating of host-required child extensions.

## Versioned workflow status (tron.30)

- **Purpose:** the workflow executor's `status.json` carries `lifecycleArtifactVersion: 3` like every other run mode, so Tron reads one lifecycle artifact version and drops its unversioned-artifact reader (Tron #2777).
- **Tests:** `test/unit/workflow-status-version.test.ts` (the first and the settled workflow status write are both stamped).
- **Drop condition:** upstream stamps workflow status with the lifecycle artifact version.

## Idle parents wake through a host-admitted user prompt

- **Purpose:** upstream #2990 (0.80) wakes an idle parent with `pi.sendMessage(notice, { triggerTurn: true })`, so the notice starts the run itself. Tron admits every parent run through its prompt owner (operation id, Home/task ownership, wake receipts), which a custom-message run bypasses. `createParentWake` appends the notice and starts the run with one `sendUserMessage("Subagent updates above.", { deliverAs: "steer" })`, as before 0.80; busy, held, deferred and reserved paths are upstream's. The notice is appended, so it is not tracked by its own `message_start`.
- **Tests:** `test/unit/parent-wake.test.ts` (harness and real SDK: one user-prompt wake after the appended notice, hook-set sections kept, held and compaction paths), `notify.test.ts`, `compaction-resume.test.ts`, `session-liveness-delivery.test.ts` reload case.
- **Drop condition:** the host admits custom-message-started runs through its prompt owner.


## Completion notices are tracked by their run details (tron.2)

- **Purpose:** the notifier tracked each completion wake and its shutdown-pending record by the notice's exact `content`. A host that labels custom-message content before Pi stores it (Tron prefixes a provenance envelope) never matched: a steered wake was never released by its `message_start`, so every session end recorded it as `subagent-notify-pending`, and every later start replayed it as a new parent turn (Tron #2874). Wakes, pending records and the replay check now key a notice by its `details` (the run ids, statuses and paths), which hosts pass through unchanged. A pending record is retired by any notice on the active branch with equal details, before or after it, so records an earlier content-keyed build wrote after the notice was delivered do not replay. The retained reload registry moves to `queued-completion-wakes.v3` and drops its pre-upgrade content-keyed fallback; a shutdown records only notices it still holds.
- **Tests:** `test/unit/completion-shutdown.test.ts` (the session stores the notice with relabelled content; the next start resends it once and the start after that sends nothing; a record written after its delivered notice is not resent), `notify.test.ts`, `session-liveness-delivery.test.ts`.
- **Drop condition:** upstream identifies a notice by something other than its content text.


## No unanswered-completion settle reminder (tron.3)

- **Purpose:** upstream's `agent_before_settle` reminder ("Completion wake ended silently", then "UNHANDLED") matched notices by exact content, so under a host that labels content it never fired but still subscribed for every tracked wake (Tron #2886). The host owns end-of-turn continuation (Tron's worker turn boundary), so the reminder, its state and its `subagent-completion-unanswered`/`-unhandled` renderers are removed.
- **Tests:** retires `test/unit/completion-reload.test.ts` and the reminder expectations in `parent-continuation.test.ts`, `parent-wake.test.ts`, `subagent-messages.test.ts` and `index-child-registration.test.ts`; wake tracking stays covered by `notify.test.ts` (reload scoping, early-bind acceptance) and `completion-shutdown.test.ts`.
- **Drop condition:** the host wants a provider-side silent-wake reminder.


## No automatic deletion of run records, fork copies or artifacts (tron.4)

- **Purpose:** Tron keeps delegated-run records, child session transcripts and run artifacts until its trace-retention policy is decided (Tron #2889). Two upstream deletion paths are removed: (1) the 30-day async retention timer each session start armed, with `src/runs/background/async-retention.ts`, its discovery worker `async-retention-discovery-worker.mjs` and `ScheduledRunManager.referencedAsyncRunIds` (used only to protect runs from it); (2) the `artifactConfig.cleanupDays` (default 7) cleanup at extension load and session start: `cleanupAllArtifactDirs`, `cleanupOldArtifacts` (temp and session `subagent-artifacts`), `removeOldForkCopies` (forked children's session copies under `<session>/forks/<run id>/`) and `missingForkCopyNote`. `artifactConfig.cleanupDays` is still accepted and has no effect. No other cleanup changes.
- **Tests:** retires `test/unit/async-retention.test.ts`; the `referencedAsyncRunIds` assertions in `scheduled-runs.test.ts`; the worker-file assertion in `package-manifest.test.ts`; the three cleanup cases in `pi-coding-agent-dir.test.ts` (session artifacts, nested artifacts with retained handoffs, old fork copies); the fork-copy note case in `async-resume.test.ts`; and the age-cleanup tail of the oversized-workflow-return case in `test/integration/single-execution.part-1.test.ts`. `extension-maintenance-lifecycle.test.ts` now counts two session maintenance timers, not three.
- **Drop condition:** the host decides a trace-retention policy that upstream's cleanup satisfies.
