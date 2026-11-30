# FlowPilot implementation plan

FlowPilot gives users Markdown flows and reusable skills, cache-first execution, and reviewable recordings. Model-assisted navigation and assertions are acceptable, including in CI. A failed flow may retain independently verified earlier recordings. Unverified actions must not be reported as verified.

The current prototype does not yet implement these revised policies. It still has stricter behavior in places, including a strict mode that rejects navigation model calls and flow-wide lock updates after success. Do not describe the revised policy as shipped until it passes the gates below.

## Product constraints

- Keep flows, skills, context, configuration, non-sensitive fixtures, and reviewable recordings in the user's repository. Keep credentials, traces, screenshots, caches not chosen for sharing, and temporary transaction data out of Git.
- Prefer cached actions when applicable. Permit the model to navigate or judge an outcome when useful. Report cache hits, misses, handoffs, model calls, judgment results, and recording changes.
- Permit independently verified earlier recordings to survive a later failure when the chosen runtime supports that behavior. Do not save an unverified action as verified. Never label a failed or inconclusive check as passed.
- Protect declared secrets in model input and FlowPilot-controlled logs and recordings. Full traces remain on by default and may contain credentials. Do not send screenshots unless the chosen runtime can satisfy the applicable secret-handling policy.
- Use deterministic assertions when they express the user's claim reliably. Model-assisted natural-language assertions are also valid. They may call a model on every run.
- Preserve the user's established Markdown conventions. Avoid adding selectors or template syntax to authored flows as a requirement for normal use.

## Stage 1. Evaluate e2e-inc/e2e reuse

The experimental `execution.runtime: e2e` adapter runs Markdown flows and model-selected skills through the public runtime. The Explorer session-details flow passed twice with cache reuse, including model-assisted checks of the graph and API details. The adapter now supports intermediate checks, setup and teardown, and Playwright traces. This is an integration preview, not completion of the gates below: its cache is local and flow-wide budgets are not yet supported. The first-item replay issue remains P2.

- [ ] Build an isolated proof of concept using supported public `@e2e-dev/core` and web-engine APIs. Pin tested package versions. Do not import private `@e2e-dev/core/lib/*` paths.
- [ ] Run the Explorer session-details case against a suitable test account. Navigate to the first session, open Graph, select an API call, and verify the URL, Request content, and Response content. Check the actual content, not just headings.
- [ ] Repeat the case with a valid recording. Record which actions replay and which model calls occur. Change a locator and prove that the runtime resumes or fails according to the configured policy. No zero-call guarantee is required.
- [ ] Cause an outcome to fail after an earlier verified step. Record which entries are retained, evicted, or changed. Confirm that unverified actions are not marked verified and that the user can inspect the changes.
- [ ] Test named secret handling at the model boundary, in recordings, logs, and screenshots. Inspect the actual artifacts with synthetic secrets. Respect the existing decision that full traces can contain credentials.
- [ ] Exercise the public API for session lifecycle, locator assertions, model judgments, replay, partial failures, and artifacts. Verify how recordings can be stored and reviewed alongside Markdown flows. Record version, dependency, and license requirements.
- [ ] Compare the proof of concept with the current prototype on the same scenario. Keep the smaller supported integration that satisfies the product constraints. If the public API does not expose a needed capability, document the gap before choosing another design. Do not treat a proof of concept as a completed migration.

## Stage 2. Define the runtime boundary

- [ ] Decide which capabilities FlowPilot owns and which it delegates based on Stage 1 evidence. Prefer upstream public interfaces; do not depend on private APIs to avoid an adapter.
- [ ] Define cache identity for a flow, skill, target, parameters, and context. Prevent one browser or platform recording from silently overwriting another.
- [ ] Define the repository layout, versioning, migration, semantic diffs, conflict handling, and which independently verified entries can be retained on failure. Preserve user data during migration.
- [ ] Define execution policies, including behavior for missing recordings, source drift, stale UI, model unavailability, and call budgets. A strict stale-cache policy must not be described as a universal no-model policy.
- [ ] Define model-judgment evidence and secret controls. Treat inconclusive judgments as failures. Validate the user's complete claim rather than a convenient subset.

## Stage 3. Integrate and verify

- [ ] Connect the Markdown parser, context inheritance, skill catalog, and value binding to the chosen runtime.
- [ ] Support cache-first navigation and model-assisted assertions. Surface runtime errors, judgment explanations, model usage, and changes to recordings in CLI and MCP results.
- [ ] Test independently verified partial recordings, unverified actions, stale recordings, shared skills, dynamic values, and interrupted or concurrent updates. Tests must assert user-visible behavior.
- [ ] Run the full Explorer case with real credentials supplied through the environment. Verify the actual graph and both payload sections. Repeat with the cache and inspect the resulting report and repository diff.
- [ ] Run the local fixture suite, type checking, package build, and MCP smoke test. Check the actual packaged CLI, not only unit tests. Measure performance only against a documented fixture and baseline; do not promise a fixed call count or latency.
- [ ] Update the README and PRD to match the shipped runtime, artifact layout, security behavior, and observed limitations.

## Later work

Add mobile support, ACP delegation, Studio, skill extraction, and CI scaling after the runtime boundary and supported dependencies are proven. Test each platform against real devices or emulators before claiming support. Revisit trace retention and access policy separately; the current user decision permits full traces by default.
