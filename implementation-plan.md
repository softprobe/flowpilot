# FlowPilot implementation plan

Build the PRD as an npm CLI, MCP server, local Studio, and web and mobile runners. Start from an empty checkout containing only `prd.md`. Deliver a usable web path before optional integrations. The PRs below land in order unless the dependency graph permits parallel work. This is a plan, not authorization to implement.

## Product decisions and acceptance changes

- Record and retain full Playwright traces by default, including when secrets are present. Traces, screenshots, network data, and application output can contain secrets. Treat run artifacts as sensitive and tell users where they are stored. Continue to redact known secret values from FlowPilot-controlled text, prompts, logs, and locks. This replaces AC-6's guarantee for traces and images. [Playwright warns that traces can contain sensitive data](https://playwright.dev/java/docs/ci-intro).
- Keep unrestricted prose. Static validation is best effort for secret references, asset references, and natural-language skill calls. It cannot guarantee detection of every undeclared secret or cycle without resolving intent. Resolve the skill graph when compiling, reject cycles before executing resolved calls, and validate all resolved assets and secret bindings before use. Update AC-8 to distinguish deterministic structural checks from best-effort prose checks.
- Strict mode never calls a navigation or compilation model. Explicit visual checks and outcomes compiled to implicit visual fallback call the judge, including during strict replay. Report every judge call and its reason. Strict runs without visual checks or fallbacks require no model provider.
- Execute `## Setup` before flow steps and `## Teardown` after the attempt, including after a failure. Report teardown failures without changing the flow result. Validate and execute both sections through the same applicable binding and driver rules as flow steps.
- A generated value is stable for every reference to the same binding within one run and fresh across runs. Shared skill locks contain parameters, not values from a caller.
- Use one reviewable, workspace-relative lockfile per source. Stage verified updates, serialize writers, and retain an ignored recovery journal until publication completes. FlowPilot readers fail closed while publication or recovery is pending; external readers may see intermediate files.
- The roadmap's week estimates are unvalidated. Measure before setting a delivery date. The AI SDK currently documents `generateText` with `Output.object()` and marks `generateObject` deprecated. Select and pin supported versions during the first integration. [AI SDK structured output](https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data), [deprecation notice](https://ai-sdk.dev/docs/ai-sdk-core/telemetry).

## Dependency graph and ownership

`P0 -> P1 -> P2 -> P3 -> P4 -> P5 -> P6 -> P7`

`P7 -> P8`, `P7 -> P9`, `P7 -> P10`, and `P7 -> P11`

After P7, P8, P9, and P10 may branch independently from the P7 merge. Land each against current trunk and rerun its affected checks. P8 covers MCP, P9 covers Studio and reporting, and P10 covers mobile and CI scaling. P8's extraction tool depends on P6's lock transaction and is included in P8. ACP can follow P7 as P11 independently of P8 through P10. Do not claim a provider or platform works until its live gate passes.

Each PR lists its primary file ownership. Fixture and test changes alongside those files are in scope. Dependencies are minimum prerequisites, not permission to make unrelated changes. P0 through P7 are sequential because each adds an observable piece of the same execution path.

## Shared verification rules

- Run type checking, linting, and relevant automated tests for every PR. Add behavioral tests for new contracts and failure modes.
- Every live check runs the packaged CLI or server against a local fixture. Use a deterministic fake model for repeatable checks and a real provider smoke test at the first provider integration. Record commands, environment, package versions, results, and artifacts in the PR.
- Run performance probes on the same machine, runtime, fixture, and warm/cold conditions on trunk and the PR. Report sample count, median, and p95. A new command has no trunk baseline. Record `N/A: command absent`, then use its explicit budget as the gate. For existing commands, investigate a p95 regression above 20% and fail if it exceeds both 20% and 20 ms, unless the PR names a stricter budget below. Network and model latency are excluded from local performance gates. These thresholds are initial engineering budgets, not PRD measurements.
- Review CLI, MCP, and Studio interaction changes with the operator before merge. Do not expose credentials in recorded verification output. Full traces remain sensitive under the decision above.

## P0. Runtime, fixture, and package

- [ ] Depends on nothing. Own `package.json`, lockfile, `tsconfig.json`, build and test config, `src/cli/`, and `tests/fixtures/`.
- [ ] Establish a supported Node version, pinned dependencies, executable package, test commands, and a local deterministic shop with login, checkout, uploads, and a controllable label change. Include setup and teardown endpoints or scripts so scenarios reset independently.
- [ ] Unit check: package scripts and exit-code mapping work on supported Node versions.
- [ ] Live check: pack and install the package in a temporary project, run the CLI help, and start and reset the shop. Pass when the binary runs without repository-relative dependencies.
- [ ] Perf check: no trunk baseline exists. Measure cold CLI help startup, 20 runs. Fail if p95 exceeds 1 second on the reference machine.
- [ ] Operator review: CLI help and installation.

## P1. Markdown workspace and validation

- [ ] Depends on P0. Own `src/compiler/` parsing, configuration, catalog, context inheritance, diagnostics, and validation command.
- [ ] Parse source-positioned Markdown and frontmatter. Enforce required sections and list types, index skills, merge root-to-leaf context, and implement deterministic asset search. Detect explicit references and recognizable errors without claiming complete natural-language inference. Define missing environment variable behavior separately for static validation and execution.
- [ ] Unit check: malformed sections, line and column mapping, inheritance, duplicate names, asset precedence, and deterministically discoverable cycles. Include prose whose meaning cannot be decided statically and report that limitation.
- [ ] Live check: run `validate` on the sample suite and on fixtures with a missing outcome and asset. Confirm diagnostics and exit code 2.
- [ ] Perf check: compare trunk where available. Validate a documented 20-flow fixture over 30 cold CLI runs. Fail if p95 exceeds 100 ms for parsing and validation measured inside the process; report CLI startup separately. PRD's under-50-ms claim remains an aspirational target until measured.
- [ ] Operator review: validation diagnostics.

## P2. Lock contracts and safe value handling

- [ ] Depends on P1. Own lock schemas, hashing, transaction storage, `SecretVault`, value resolution, and lock status and diff commands.
- [ ] Define versioned lock data, content hashes for all relevant source and context, per-run value bindings, validated secret references, and a crash-safe multi-lock commit. Define migration, concurrent update conflict, and stale reader behavior. Keep secrets out of FlowPilot-controlled text and locks. State that artifact secrecy is not guaranteed.
- [ ] Unit check: hash changes, stable intra-run and fresh inter-run values, masking, corrupted locks, interrupted commit recovery, and two competing writers. A failed flow does not change lockfiles.
- [ ] Live check: inspect lock status and a semantic diff for a sample suite, interrupt a staged transaction, verify readers fail closed, then recover and verify the committed files. Confirm known secret text does not appear in CLI output or lock files.
- [ ] Perf check: follow shared regression rule. Measure strict drift preflight on a 20-flow fixture over 30 cold runs. Fail if p95 exceeds 200 ms end to end before browser launch.
- [ ] Operator review: lock layout and diff output.

## P3. Web driver and strict replay

- [ ] Depends on P2. Own driver contracts, Playwright adapter, strict executor, and local run artifacts.
- [ ] Implement session lifecycle, semantic observation, stable locator resolution, actions, uploads, deterministic assertions, run timeouts, and tracing. Reject ambiguous locators instead of silently choosing the first match. Strict preflight checks all applicable hashes before opening a browser. Do not create an AI client for a run without visual checks or visual fallbacks. Treat traces as sensitive.
- [ ] Unit check: locator ambiguity, assertions, timeout and cleanup, preflight error codes, and no navigation or compilation model invocation.
- [ ] Live check: replay a hand-authored fixture lock against the shop with model keys unset and provider traffic blocked. Confirm fresh generated values, upload, assertions, trace readability, and exit 0. Change source text and confirm exit 3 before browser startup. Change a button and confirm stale action and exit 3.
- [ ] Perf check: apply the shared regression rule. On the local fixture, measure p95 for a single already-open browser assertion over 100 iterations and fail at 1 second. Do not count browser launch in that assertion metric.
- [ ] Operator review: run output and trace disclosure.

## P4. Compilation and bounded exploration

- [ ] Depends on P3. Own AI provider adapter, structured intent binding, exploration loop, and outcome compiler.
- [ ] Compile prose into validated bindings and candidate actions with explicit budgets, secret scrubbing, on-demand screenshots, guardrail handling, and duplicate-action detection. Validate model output and reject unknown references. Compile and evaluate every deterministic outcome against the live page. Use an injected fake provider for deterministic tests and a supported real provider for smoke testing.
- [ ] Unit check: invalid model output, budgets, guardrails, repeated actions, secret masking, and failed assertions. A model-suggested action or assertion is not proof that the intent is correct.
- [ ] Live check: record a small checkout flow with the fake provider, inspect the executed actions and assertion results, and run one real-provider smoke test with test data. No lock update is committed yet.
- [ ] Perf check: apply shared regression rule to strict replay. Report model call count and local execution overhead separately from provider latency. Fail if the configured call budget is exceeded.
- [ ] Operator review: exploration output and failure messages.

## P5. Record, heal, and verified lock commits

- [ ] Depends on P4. Own executor state transitions and lock commit integration.
- [ ] Implement record, heal, off, and strict semantics, including executable setup and teardown. Run teardown after a flow failure, report its failure, and preserve the original result. Replay a valid prefix and resume at the failed action. Hold all candidate updates until all required skill postconditions and flow outcomes pass. Publish verified lockfiles with a recovery journal. FlowPilot readers fail closed during publication or recovery. Never redo successful side-effecting actions during handoff. Document the limits of recovering after external side effects.
- [ ] Unit check: failure at each action and gate, setup and teardown ordering, teardown failure reporting and result preservation, rollback, source drift, interrupted commits, stale locators, and action order.
- [ ] Live check: rename action 3 of a four-action step. Strict runs actions 1 and 2 then returns exit 3. Heal replays the prefix without model calls, resumes at action 3, passes outcomes, and updates the lock. Force an outcome failure and a teardown failure. Confirm teardown runs, its failure is reported without changing the flow result, and lock bytes remain unchanged after the outcome failure.
- [ ] Perf check: apply the shared regression rule to strict replay and preflight. Assert zero model calls during valid prefix replay.
- [ ] Operator review: healing status and lock diff.

## P6. Composable skills and full web acceptance

- [ ] Depends on P5. Own skill invocation, bound inputs, skill locks, and catalog integration.
- [ ] Resolve natural-language skill calls during compilation, validate the resolved graph for cycles, bind inputs and secrets, and run postconditions. Reuse shared skill locks without embedding caller-specific inputs. Define dependency invalidation so healing an unchanged shared skill does not force unrelated flow recompilation.
- [ ] Unit check: cycles after resolution, nested inputs, missing required inputs, asset precedence, secret inheritance, and failed postconditions.
- [ ] Live check: complete the sample flow with a fresh email, secret, PDF, and parameterized skill in heal and strict. Heal one shared skill used by three flows. Verify the next two flows pass with zero model calls. Fail an outer outcome and prove no flow or skill locks changed.
- [ ] Perf check: apply shared regression rule. Confirm strict preflight remains below the P2 budget and counts zero model calls for the three-flow replay.
- [ ] Operator review: skill invocation and shared-lock diff.

## P7. Visual checks and release-ready web CLI

- [ ] Depends on P6. Own isolated judge, CLI initialization, documentation, and web release acceptance.
- [ ] Implement explicit visual checks and implicit visual fallback for outcomes that cannot be expressed deterministically. Use the PRD verdict threshold and an isolated payload containing rubric, claim, current tree, and screenshot only. Persist the fallback in the lock and report the judge call and its reason during strict replay. Report that screenshots and traces can expose secrets. Generate sample configuration and agent rules without overwriting existing files. Verify browser installation and package distribution instructions.
- [ ] Unit check: judge isolation, implicit fallback, inconclusive and low-confidence failures, model absence, and non-destructive initialization.
- [ ] Live check: run an explicit visual check and an implicit visual fallback against the shop. Inspect captured judge inputs and confirm strict replay reports both judge calls. Pack and install the CLI in a clean temporary project and run init, validate, record, and strict. Run the full revised web acceptance suite.
- [ ] Perf check: apply shared regression rule to nonvisual strict replay and validation. Report visual model latency separately without an unsubstantiated speed target.
- [ ] Operator review: visual verdicts, init, documentation, and artifact disclosure.

## P8. MCP and skill extraction

- [ ] Depends on P7. Own `src/mcp/` and extraction code. May branch after P7.
- [ ] Implement the six documented tools, structured errors, stdio transport, redacted controlled text, and extraction that keeps Markdown and locks consistent through a recoverable transaction. Preserve existing files on failure. Catalog and inspection honor the same security and session rules as the CLI.
- [ ] Unit check: tool schemas, invalid inputs, extraction boundaries, rollback, and no protocol noise on stdout.
- [ ] Live check: connect the MCP Inspector, validate schemas, inspect the fixture, run a flow, extract a skill, and replay the resulting flow. Pass when the Inspector reports valid tool results and replay succeeds.
- [ ] Perf check: apply shared regression rule. Measure local catalog and validate calls over 30 warm requests. Fail if p95 exceeds 500 ms for the 20-flow fixture, excluding initial process startup.
- [ ] Operator review: tool schemas and extraction diff.

## P9. Studio and CI reports

- [ ] Depends on P7. Own `src/studio/`, run artifact schema, and reporters. May branch after P7.
- [ ] Build the local Studio with step and skill status, semantic lock diff, prompt and verdict inspection, and an interactive official Trace Viewer. Add JUnit XML and GitHub job summary output. Bind the server to loopback by default and display the sensitive-artifact warning.
- [ ] Unit check: artifact parsing, malformed inputs, path containment, report escaping, and UI state.
- [ ] Live check: open a recorded run in a browser, navigate its steps and diff, open its trace, and inspect JUnit with a parser. Confirm no secret-safety claim is made for the trace.
- [ ] Perf check: apply shared regression rule. Load a documented 100-step local artifact 20 times. Fail if p95 server response for the artifact exceeds 500 ms, excluding browser rendering.
- [ ] Operator review: Studio and report presentation.

## P10. Mobile and CI scaling

- [ ] Depends on P7. Own mobile driver, worker scheduling, sharding, and changed-flow selection. May branch after P7.
- [ ] First prove the pinned `agent-device` API supports each required action, stable accessibility identification, and lifecycle on the supported simulator and emulator. Define unsupported operations as explicit errors. Implement driver parity, deterministic shard assignment, dependency-aware changed selection, isolated sessions, and safe shared-lock writes.
- [ ] Unit check: role mapping, unsupported actions, shard coverage without duplication, dependency selection, worker isolation, and conflicting lock updates.
- [ ] Live check: run the same supported flow against an iOS simulator and Android emulator, then run multiple shards and compare selected flows with an unsharded run. Verify strict mobile replay makes zero navigation model calls. Report any platform-specific limitations.
- [ ] Perf check: apply shared regression rule to web strict replay. Record shard wall time and work distribution for a fixed fixture, including simulator startup. Do not claim a speedup without a same-machine serial baseline.
- [ ] Operator review: mobile errors and CI output.

## P11. ACP delegation

- [ ] Depends on P7. Own `src/ai/acp-bridge.ts` and provider configuration. May branch after P7.
- [ ] Verify supported agent binaries actually expose ACP and document exact commands and versions. Implement stdio lifecycle, initialization, cancellation, timeouts, structured-output validation, capability negotiation, and safe error reporting. Do not promise that arbitrary Claude or Codex installations or subscriptions support ACP.
- [ ] Unit check: protocol failures, malformed output, cancellation, child cleanup, and no key requirement for the ACP path.
- [ ] Live check: compile and heal a fixture through each documented supported local agent with API keys unset. Record the agent version and prove strict replay starts no agent.
- [ ] Perf check: apply shared regression rule to strict replay. Report ACP startup and local protocol overhead separately from model latency. Fail on leaked child processes or exceeded configured timeouts.
- [ ] Operator review: provider setup and errors.

## Release gate and open questions

- [ ] Map the final acceptance report to AC-1 through AC-9, explicitly marking AC-6 and AC-8 as revised above. Run web, MCP, Studio, mobile, and ACP live gates on documented supported environments.
- [ ] Define a retention period and access guidance for default-on traces. The product decision permits secret exposure in artifacts.
- [ ] Confirm supported Node and OS versions, initial real model providers, mobile devices, and CI environments from the actual compatibility probes. Do not infer the PRD's eight-week estimate from this plan.
