# Uwright

Uwright makes browser testing easier to write and cheaper to run. Describe a user journey in Markdown. AI helps you create and update the test, while routine runs replay it without relying on AI to drive every step.

## See it in action

![Edit a Markdown flow in Uwright, then watch it run live against Softprobe Blackbox Explorer](assets/uwright-markdown-live.gif)

## Get started

You need Node.js 22.22.3 or later, an OpenAI API key for a supported model, and a web app to test. Uwright defaults to `gpt-6-luna`, but you can configure other OpenAI models your key can access. `npx` fetches Uwright when needed, and the first test run downloads Chromium automatically.

1. In your app's repository, create a starter configuration and flow:

   ```sh
   npx uwright init
   ```

   `uwright/config.yaml` points to the DemoAir flight search app. For your own app, change `target.baseUrl` and update `uwright/flows/flight-search.flow.md`. The starter flow demonstrates a London to Paris search:

   ```markdown
   ---
   name: Search London to Paris flights
   ---

   ## Steps
   1. Open the flight search home page at `/`.
   2. Select `London Heathrow (LHR)` as the departure airport and `Paris Charles de Gaulle (CDG)` as the arrival airport. Keep the default departure date.
   3. Click the Search button.

   ## Expected Outcome
   - The flight search results page shows at least one button named `Select →`.
   ```

2. Set your API key in the shell. Keep the key out of Git. Validate the flow and open the live viewer:

   ```sh
   export OPENAI_API_KEY="your-openai-api-key"
   npx uwright validate
   npx uwright watch uwright/flows/flight-search.flow.md
   ```

3. Review the steps in the browser and select **Start test**. The viewer shows the application, actions, checks, and logs. When the flow passes, Uwright saves its lock under `uwright/locks/e2e/`. Review the lock and commit it with the Markdown.

If the viewer does not open, use the URL printed in the terminal. Press Ctrl-C in the terminal to stop the watch server. The URL grants control of the local run; keep it private.

## Run and replay tests

Run these commands from the directory containing `uwright/`:

`npx` downloads Uwright on demand if it is not installed in the repository.

```sh
npx uwright run                         # Run all flows in heal mode
npx uwright run uwright/flows/flight-search.flow.md   # Run one flow
npx uwright run --mode strict           # Replay locked actions
npx uwright run --headed                # Open a visible browser for the app under test
npx uwright watch uwright/flows/flight-search.flow.md --mode strict
npx uwright watch uwright/flows/flight-search.flow.md --headed
npx uwright lock status
npx uwright lock diff
```

Heal mode reuses recorded actions and can ask the model to find a replacement when an action is missing or stale. It publishes updated locks after a successful run. Strict mode checks the lock before opening the application and replays locked actions without model-selected navigation. Both modes evaluate checks against the current page, and those model-assisted checks can make model calls. A passing replay therefore does not depend on a past model verdict, though model-assisted checks can still vary.

The terminal shows flow and step progress, a final pass/fail summary, and run statistics. Detailed runtime messages are saved to `run.log` beside each run's artifacts. E2e runs also save an HTML report and a Playwright trace. A run stops on the first failure and reports how many flows were not run.

Watch lets you pause after a step, control the page, edit the Markdown, and ask the model to help clarify an assertion. Save the Markdown before selecting **Rerun**. Environment variables are read when watch starts. Restart it after changing them.

## Organize your tests

Commit `uwright/`, including its config, flows, skills, context, non-sensitive fixtures, and locks. Review generated lock changes for sensitive data before committing. `uwright/.gitignore` excludes local artifacts and lock publication state. Existing workspaces using `uwright.config.yaml` continue to work with their configured paths.

Uwright records full Playwright traces and screenshots in `uwright/local/artifacts/`. These can contain credentials, page content, and network data. Keep them out of Git and restrict access to CI artifacts. Each run prints the report and trace paths. Open a trace with `npx playwright show-trace <path-to-trace.zip>`.

For sign-in flows, declare secret environment variable names in the flow or skill and supply their values through the environment. Do not put secret values in Markdown or lock files. Review generated locks before committing them.

## Configuration

The `execution` section is optional. Uwright defaults to the `e2e` runtime and `heal` mode, including in CI. Set `execution.runtime` or `execution.mode` to override them, or use `--mode` for a single run. Uwright uses `gpt-6-luna` by default for compilation, navigation, and checks. Set `ai.defaultModel` to change all three. Set `ai.compilerModel`, `ai.explorerModel`, or `ai.judgeModel` to override a model for one role:

```yaml
target:
  baseUrl: http://localhost:3000
ai:
  defaultModel: gpt-6-luna
```

The model-call limit applies per e2e operation, rather than across an entire flow. See the [execution lock specification](design/lockfile-spec.md) for the lock format, recovery, and current limits. If an interrupted publication blocks a run, use `npx uwright lock recover`. The command refuses to overwrite conflicting external edits.

## Current limits

- The e2e runtime is a preview. Model judgments are not deterministic and may fail or be incorrect. Review the report and clarify assertions when necessary.
- A recorded relative target such as “first session” can refer to the previously recorded item after the list order changes. Check the selected item independently.
- Natural-language guardrails are model instructions, not independently enforced safety rules. Use a test environment and test data.
- OpenAI is the implemented model provider. Mobile drivers and ACP are not implemented. Static validation cannot resolve every natural-language reference.
- Locks do not yet support all dynamic values and asset-path inputs. Lock diffs show full changed records rather than a concise semantic summary.
- Tests can fail when the target UI, data, network, authentication, or model provider changes. Full trace creation can also fail.

The legacy runtime remains available in the source repository. See the [PRD](prd.md) and [implementation plan](implementation-plan.md) for planned work.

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
