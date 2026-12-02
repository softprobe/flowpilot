import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const project = process.env.GOOGLE_VERTEX_PROJECT;
const location = process.env.GOOGLE_VERTEX_LOCATION;
if (!project || !location) {
  throw new Error('Set GOOGLE_VERTEX_PROJECT and GOOGLE_VERTEX_LOCATION before running Gemini ADC verification.');
}

const root = await mkdtemp(path.join(tmpdir(), 'uwright-gemini-adc-'));
const server = createServer((_req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end(
    '<label>Message <input id="message"></label><button id="continue">Continue</button><p id="state">Not submitted</p><script>document.querySelector("#continue").onclick=()=>document.querySelector("#state").textContent="Done"</script>',
  );
});
let listening = false;
try {
  await mkdir(path.join(root, 'flows'));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  listening = true;
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not start the local verification page.');

  await writeFile(
    path.join(root, 'uwright.config.yaml'),
    `version: "2"\nflowsDir: ./flows\nlockDir: ./locks\nartifactsDir: ./artifacts\ntarget:\n  baseUrl: http://127.0.0.1:${address.port}\n  browser: chromium\n  headless: true\nai:\n  provider: gemini\n  geminiAuth: adc\n  defaultModel: gemini-2.5-flash\n  maxStepsPerExplore: 6\n  maxModelCallsPerFlow: 18\nexecution:\n  runtime: e2e\n  mode: heal\n`,
  );
  await writeFile(
    path.join(root, 'flows', 'smoke.flow.md'),
    '---\nname: Gemini ADC verification\n---\n## Steps\n1. Enter `hello` into the Message field.\n2. Verify the page displays Not submitted.\n3. Click the Continue button and verify that Done appears.\n## Expected Outcome\n- The page displays Done.\n',
  );

  const { loadWorkspace } = await import('../dist/workspace.js');
  const { runE2E } = await import('../dist/e2e-runner.js');
  const workspace = await loadWorkspace(root);
  const report = await runE2E(workspace, workspace.flows[0], 'heal');
  const replay = await runE2E(workspace, workspace.flows[0], 'strict');
  const result = {
    model: workspace.config.ai.defaultModel,
    passed: report.passed,
    compilerCalls: report.compilerCalls,
    navigationModelCalls: report.navigationModelCalls,
    judgments: report.judgments,
    strictNavigationModelCalls: replay.navigationModelCalls,
    strictJudgments: replay.judgments,
  };
  process.stdout.write(`${JSON.stringify(result)}\n`);
  if (!result.passed || !result.compilerCalls || !result.navigationModelCalls || result.judgments < 3 || !replay.passed || result.strictNavigationModelCalls || result.strictJudgments < 3) {
    throw new Error('The Gemini ADC flow must compile, navigate, and judge both checks during record and strict replay.');
  }
} finally {
  if (listening) await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
}
