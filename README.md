# Uiskil

Write browser tests in Markdown and watch them run. Uiskil uses a model to interpret your steps, drives the browser, and saves an execution lock that you can review and commit with your tests.

Uiskil is an early preview. Model-assisted checks run against the current page on each run, and an unchanged lock cannot guarantee a passing test.

## Get started

You need Node.js 22.22.3 or later on the 22.x line, an OpenAI API key for a supported model, and a web app to test. Uiskil defaults to `gpt-6-luna`, but you can configure other OpenAI models your key can access. `npx` fetches Uiskil when needed, and the first test run downloads Chromium automatically.

1. In your app's repository, create a starter configuration and flow:

   ```sh
   npx uiskil init
   ```

   Set `target.baseUrl` in `uiskil.config.yaml` to your running app's URL. Open `flows/example.flow.md` and describe the journey and expected outcome. For example:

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

2. Set `OPENAI_API_KEY` in your shell. Keep the key out of Git. Validate the flow and open the live viewer:

   ```sh
   npx uiskil validate
   npx uiskil watch flows/example.flow.md
   ```

3. Review the steps in the browser and select **Start test**. The viewer shows the application, actions, checks, and logs. When the flow passes, Uiskil saves its lock under `.uiskil/lock/e2e/`. Review the lock and commit it with the Markdown.

If the viewer does not open, use the URL printed in the terminal. Press Ctrl-C in the terminal to stop the watch server. The URL grants control of the local run; keep it private.

## Run and replay tests

Run these commands from the directory containing `uiskil.config.yaml`:

`npx` downloads Uiskil on demand if it is not installed in the repository.

```sh
npx uiskil run                         # Run all flows in heal mode
npx uiskil run flows/example.flow.md   # Run one flow
npx uiskil run --mode strict           # Replay locked actions
npx uiskil run --headed                # Open a visible browser for the app under test
npx uiskil watch flows/example.flow.md --mode strict
npx uiskil watch flows/example.flow.md --headed
npx uiskil lock status
npx uiskil lock diff
```

Heal mode reuses recorded actions and can ask the model to find a replacement when the UI changes. It publishes updated locks after a successful run. Strict mode checks the lock before opening the application and blocks model-selected navigation. Both modes evaluate model-assisted checks against the current page. A check can make model calls in strict mode.

The terminal shows each flow as it starts, step progress, the result, and the saved HTML report path. A run stops on the first failure and reports how many flows were not run.

Watch lets you pause after a step, control the page, edit the Markdown, and ask the model to help clarify an assertion. Save the Markdown before selecting **Rerun**. Environment variables are read when watch starts. Restart it after changing them.

## Organize your tests

Commit `uiskil.config.yaml`, flows and skills in `flows/`, relevant `CONTEXT.md` files, non-sensitive test fixtures, and the corresponding `.uiskil/lock/e2e/` files. Review lock changes like code. `uiskil init` adds ignore rules for local artifacts and `.env` files without removing existing entries.

Uiskil records full Playwright traces and screenshots in `.uiskil/artifacts/`. These can contain credentials, page content, and network data. Keep them out of Git and restrict access to CI artifacts. Each run prints the report and trace paths. Open a trace with `npx playwright show-trace <path-to-trace.zip>`.

For sign-in flows, declare secret environment variable names in the flow or skill and supply their values through the environment. Do not put secret values in Markdown or lock files. Review generated locks before committing them.

## Configuration

The `execution` section is optional. Uiskil defaults to the `e2e` runtime and `heal` mode, including in CI. Set `execution.runtime` or `execution.mode` to override them, or use `--mode` for a single run. Uiskil defaults to OpenAI and `gpt-6-luna` for compilation, navigation, and checks. Set `ai.compilerModel`, `ai.explorerModel`, and `ai.judgeModel` to use other OpenAI models:

```yaml
target:
  baseUrl: http://localhost:3000
ai:
  compilerModel: your-openai-model
  explorerModel: your-openai-model
  judgeModel: your-openai-model
```

Replace `your-openai-model` with a model ID available to your API key.

The model-call limit applies per e2e operation, rather than across an entire flow. See the [execution lock specification](design/lockfile-spec.md) for the lock format, recovery, and current limits. If an interrupted publication blocks a run, use `npx uiskil lock recover`. The command refuses to overwrite conflicting external edits.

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

See [RELEASING.md](RELEASING.md) for npm trusted publishing and the `v1.2.3` tag convention.
