# FlowPilot

Write browser tests in Markdown and watch them run. FlowPilot uses a model to interpret your steps, drives the browser, and saves an execution lock that you can review and commit with your tests.

FlowPilot is an early preview. Model-assisted checks run against the current page on each run, and an unchanged lock cannot guarantee a passing test.

The npm package is not published yet. The install commands below become available after the first release. Until then, see [Develop and release](#develop-and-release).

## Get started

You need Node.js 22.22.3 or later on the 22.x line, or Node.js 24.8 or later; an OpenAI API key with access to `gpt-6-luna`; and a web app to test. The first run downloads Chromium and makes model calls.

1. In your app's repository, install FlowPilot and Chromium:

   ```sh
   npm install --save-dev @softprobe/flowpilot
   npx playwright install chromium
   ```

2. Create a starter configuration and flow:

   ```sh
   npx flowpilot init
   ```

   Set `target.baseUrl` in `flowpilot.config.yaml` to your running app's URL. Open `flows/example.flow.md` and describe the journey and expected outcome. For example:

   ```markdown
   ---
   name: Open products
   ---

   ## Steps
   1. Open the home page.
   2. Click the Products link.

   ## Expected Outcome
   - The Products heading is visible.
   ```

3. Set `OPENAI_API_KEY` in your shell. Keep the key out of Git. Validate the flow and open the live viewer:

   ```sh
   npx flowpilot validate
   npx flowpilot watch flows/example.flow.md
   ```

4. Review the steps in the browser and select **Start test**. The viewer shows the application, actions, checks, and logs. When the flow passes, FlowPilot saves its lock under `.flowpilot/lock/e2e/`. Review the lock and commit it with the Markdown.

If the viewer does not open, use the URL printed in the terminal. Press Ctrl-C in the terminal to stop the watch server. The URL grants control of the local run; keep it private.

## Run and replay tests

Run these commands from the directory containing `flowpilot.config.yaml`:

```sh
npx flowpilot run                         # Run all flows in heal mode
npx flowpilot run flows/example.flow.md   # Run one flow
npx flowpilot run --mode strict           # Replay locked actions
npx flowpilot watch flows/example.flow.md --mode strict
npx flowpilot lock status
npx flowpilot lock diff
```

Heal mode reuses recorded actions and can ask the model to find a replacement when the UI changes. It publishes updated locks after a successful run. Strict mode checks the lock before opening the application and blocks model-selected navigation. Both modes evaluate model-assisted checks against the current page. A check can make model calls in strict mode.

Watch lets you pause after a step, control the page, edit the Markdown, and ask the model to help clarify an assertion. Save the Markdown before selecting **Rerun**. Environment variables are read when watch starts. Restart it after changing them.

## Organize your tests

Commit `flowpilot.config.yaml`, flows and skills in `flows/`, relevant `CONTEXT.md` files, non-sensitive test fixtures, and the corresponding `.flowpilot/lock/e2e/` files. Review lock changes like code. `flowpilot init` adds ignore rules for local artifacts and `.env` files without removing existing entries.

FlowPilot records full Playwright traces and screenshots in `.flowpilot/artifacts/`. These can contain credentials, page content, and network data. Keep them out of Git and restrict access to CI artifacts. Each run prints the report and trace paths. Open a trace with `npx playwright show-trace <path-to-trace.zip>`.

For sign-in flows, declare secret environment variable names in the flow or skill and supply their values through the environment. Do not put secret values in Markdown or lock files. Review generated locks before committing them.

## Configuration

`flowpilot init` creates an e2e runtime configuration with heal mode. FlowPilot defaults to OpenAI and `gpt-6-luna` for compilation, navigation, and checks. You can override the models:

```yaml
target:
  baseUrl: http://localhost:3000
  browser: chromium
  headless: true
ai:
  provider: openai
  compilerModel: gpt-6-luna
  explorerModel: gpt-6-luna
  judgeModel: gpt-6-luna
execution:
  runtime: e2e
  mode: heal
```

The model-call limit applies per e2e operation, rather than across an entire flow. See the [execution lock specification](design/lockfile-spec.md) for the lock format, recovery, and current limits. If an interrupted publication blocks a run, use `npx flowpilot lock recover`. The command refuses to overwrite conflicting external edits.

## Current limits

- The e2e runtime is a preview. Model judgments are not deterministic and may fail or be incorrect. Review the report and clarify assertions when necessary.
- A recorded relative target such as “first session” can refer to the previously recorded item after the list order changes. Check the selected item independently.
- Natural-language guardrails are model instructions, not independently enforced safety rules. Use a test environment and test data.
- OpenAI is the implemented model provider. Mobile drivers and ACP are not implemented. Static validation cannot resolve every natural-language reference.
- Locks do not yet support all dynamic values and asset-path inputs. Lock diffs show full changed records rather than a concise semantic summary.
- Tests can fail when the target UI, data, network, authentication, or model provider changes. Full trace creation can also fail.

The legacy runtime and DemoAir example remain available in the source repository. See the [PRD](prd.md) and [implementation plan](implementation-plan.md) for planned work.

## Develop and release

```sh
npm ci
npx playwright install chromium
npm run typecheck
npm test
npm run build
node tests/mcp-smoke.mjs
```

Before the first npm release, run `npm link` in this checkout after building. In your app repository, use `flowpilot` in place of `npx flowpilot` in the quickstart.

See [RELEASING.md](RELEASING.md) for npm trusted publishing and the `v1.2.3` tag convention.
