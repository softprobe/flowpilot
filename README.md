# FlowPilot

FlowPilot runs browser tests written in Markdown. You describe a user journey and its expected outcome. In record mode, an AI model explores the application and FlowPilot saves the verified actions to a lockfile. In strict mode, FlowPilot replays the lock without navigation model calls.

FlowPilot is an early implementation. It supports a limited set of web actions and assertions. Read [Current limits](#current-limits) before relying on it for CI or destructive workflows.

## Get started

You need Node.js 22.22.3 or later on the 22.x line, or Node.js 24.8 or later, an OpenAI API key for recording, and an application to test.

FlowPilot defaults to `gpt-6-luna` for compilation, navigation, and model-assisted checks. You can set each model in `flowpilot.config.yaml`.

1. Install and build this checkout.

   ```sh
   npm ci
   npx playwright install chromium
   npm run build
   ```

2. Create a test workspace in your application repository. From that repository, run the built CLI by its path. Replace `<flowpilot>` with the path to this checkout.

   ```sh
   node <flowpilot>/dist/cli.js init
   ```

   The command creates `flowpilot.config.yaml` and `flows/example.flow.md` if they do not already exist. It adds FlowPilot ignore rules to `.gitignore` without removing existing rules.

3. Set `target.baseUrl` in `flowpilot.config.yaml` to your running application. Edit `flows/example.flow.md` to describe a journey and a verifiable outcome. For example:

   ```markdown
   ---
   name: Open the catalog
   ---

   ## Steps
   1. Open the home page.
   2. Click the Products link.

   ## Expected Outcome
   - The Products heading is visible.
   ```

4. Validate and record the flow. Set the key in your environment. If you use an `.env` file, Node can load it with `--env-file`.

   ```sh
   node <flowpilot>/dist/cli.js validate
   node --env-file=.env <flowpilot>/dist/cli.js run --mode record
   ```

   Review the generated `.flowpilot/lock/example.flow.lock.json`. Recording interacts with the live application. Use a test environment and test data.

5. Replay the lock without a navigation model.

   ```sh
   node <flowpilot>/dist/cli.js run --mode strict
   ```

   Strict mode checks source and context hashes before opening the browser. It fails when the lock is missing or stale. A visual check or visual fallback can call a model even in strict mode.

## Experimental e2e runtime

FlowPilot can use the public `@e2e-dev/core` web runtime for model-directed navigation and semantic checks. Set `execution.runtime: e2e` and `execution.mode: heal` in your configuration. The model matches natural-language steps to the skill catalog, binds skill inputs, and executes each skill's Markdown steps and postconditions. Supply declared secret values through environment variables.

```yaml
execution:
  runtime: e2e
  mode: heal
```

Run `node <flowpilot>/dist/cli.js run --mode heal`. The CLI reports the source line for each step, the checks it passes, compiler calls, and navigation calls. Put a check such as “Verify that the results are visible” among the steps to check an intermediate state. The model identifies checks and evaluates them against the current UI. The number of checks is not the number of judge model calls. Model judgments may run more than once while waiting for the UI.

Each run prints an `Inspect this run` path. Open its `index.html` in a browser during or after the run to see the Markdown steps, results, and screenshots captured after each step. The page refreshes while the run is active. The report is a local proof of concept; it does not yet pause or edit the run, show the judge's reasoning on passing checks, or capture a continuous live view. Screenshots can contain credentials and application data.

This runtime is an integration preview. It supports `heal` only. It runs Setup and Teardown; a teardown failure is reported without changing the main result. It stores e2e cache entries under `.flowpilot/artifacts/e2e-cache/`, not in FlowPilot's reviewable lockfiles. The upstream runtime can cache an action before a later outcome verifies it. Cache entries are local and ignored by the default rules. Do not rely on them as verified or shared CI recordings. The e2e runtime currently applies the configured model-call limit per agent operation, not across an entire flow. A cached relative target such as “first session” can refer to the previously recorded item if the list order changes; independently check the selected item until that is fixed.

The session-details flow in the Explorer checkout passed with this runtime and a model-selected sign-in skill. Those outcomes were model judgments, not independent deterministic content assertions.

## Files to commit

Commit `flowpilot.config.yaml`, flow and skill Markdown files, `CONTEXT.md` files, and non-sensitive fixtures used by the flows. Commit the corresponding `.flowpilot/lock/**/*.lock.json` files with them. Lockfiles use workspace-relative source paths and mirror the flow directory. Review lock changes like code.

Keep `.env` files, credentials, browser downloads, traces, screenshots, reports, and `.flowpilot/lock/.transaction/` out of Git. `flowpilot init` adds default ignore rules. The example in [examples/demoair](examples/demoair) contains a recorded flow and its lock.

**Traces contain sensitive data.** Both runtimes record full Playwright traces by default in `.flowpilot/artifacts/`. Traces and screenshots can contain credentials, page content, and network data. Restrict access to them, including CI artifacts. The experimental runtime prints the path after each run. Open a trace locally with `npx playwright show-trace <path-to-trace.zip>`.

## Run and maintain flows

Run the CLI from the workspace that contains `flowpilot.config.yaml`.

```sh
node <flowpilot>/dist/cli.js validate
node <flowpilot>/dist/cli.js run --mode heal
node <flowpilot>/dist/cli.js run --mode strict
node <flowpilot>/dist/cli.js lock status
node <flowpilot>/dist/cli.js lock diff
node <flowpilot>/dist/cli.js mcp
```

Record mode explores each flow again. Heal mode replays saved actions and asks the model for replacement actions when a saved action fails. Review the resulting lock diff before committing it. Strict mode does not heal navigation actions.

`lock status` reports flow lock coverage and drift. `lock diff` compares committed lockfiles with Git `HEAD`; the current output contains full changed records. If a publication is interrupted, run `lock recover`. Recovery refuses to overwrite a lock changed outside the interrupted transaction. If it reports an active or unknown writer, confirm no FlowPilot process is running before following the reported manual steps. External tools can observe files during a multi-file update.

For a workspace created by the earlier generation-based prototype, run `lock migrate` once. The command writes per-source locks and preserves the previous generation under the ignored `.flowpilot/legacy-locks/` directory. Back up a workspace before resolving conflicting lock files manually.

## Try the DemoAir example

Build FlowPilot first. From `examples/demoair`, run:

```sh
node --env-file=../../.env ../../dist/cli.js run --mode record
env -u OPENAI_API_KEY node ../../dist/cli.js run --mode strict
```

The flow searches London Heathrow to Paris Charles de Gaulle using DemoAir's default departure date. Its outcome checks for a visible result-selection button. The live site controls the date and results. A strict replay of the committed lock has passed without an API key.

## Current limits

- OpenAI is the only implemented model provider. Mobile drivers, ACP, Studio, and skill extraction are not implemented.
- The driver supports a limited set of web controls. It does not yet implement the PRD's reference-based explorer or general iframe handling. It has been exercised on the DemoAir search example.
- Natural-language guardrails are model instructions, not independently enforced rules. Do not rely on them to prevent destructive actions.
- Visual judging is blocked when secrets are declared because screenshots cannot yet be proven safe to send to a model. Other visual judging needs further validation.
- Static validation cannot resolve every natural-language skill call, secret, asset, or cycle. The runner checks resolved references as it executes them.
- The MCP server exposes catalog, validation, screen inspection, run, and lock diff tools. Screen inspection does not yet run a setup skill.
- Lock variants, orphan reporting, concise semantic diffs, and automatic recovery of a writer lock without owner information are not implemented.

Run `npm run typecheck`, `npm test`, and `npm run build && node tests/mcp-smoke.mjs` to check this checkout.
