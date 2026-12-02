import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

if (!process.env.GOOGLE_VERTEX_PROJECT || !process.env.GOOGLE_VERTEX_LOCATION)
  throw new Error('Set GOOGLE_VERTEX_PROJECT and GOOGLE_VERTEX_LOCATION for Gemini ADC.');

const root = await mkdtemp(path.join(tmpdir(), 'uwright-gemini-values-'));
let changeRecord = false;
const server = createServer((_req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end(`<h1>Record 27</h1><button id="switch">Switch view</button><p id="view">First view</p><script>document.querySelector('#switch').onclick=()=>{document.querySelector('#view').textContent='Second view';${changeRecord ? "document.querySelector('h1').textContent='Record 99';" : ''}}</script>`);
});
let listening = false;
try {
  await mkdir(path.join(root, 'flows'));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  listening = true;
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not start the fixture.');
  await writeFile(path.join(root, 'uwright.config.yaml'), `version: "2"\nflowsDir: ./flows\nlockDir: ./locks\nartifactsDir: ./artifacts\ntarget:\n  baseUrl: http://127.0.0.1:${address.port}\nai:\n  provider: gemini\n  geminiAuth: adc\n  defaultModel: gemini-2.5-flash\nexecution:\n  runtime: e2e\n  mode: heal\n`);
  await writeFile(path.join(root, 'flows', 'value.flow.md'), '---\nname: Compare a record across views\n---\n## Steps\n1. Remember the text of the only heading as record.\n2. Click Switch view.\n3. Verify the text of the only heading equals the remembered record.\n## Expected Outcome\n- The page says Second view.\n');
  const { loadWorkspace } = await import('../dist/workspace.js');
  const { runE2E } = await import('../dist/e2e-runner.js');
  const workspace = await loadWorkspace(root);
  const flow = workspace.flows[0];
  await runE2E(workspace, flow, 'heal');
  const planPath = path.join(root, 'locks/e2e/value.flow.md.recordings/plan.json');
  const planText = await readFile(planPath, 'utf8');
  const operations = Object.values(JSON.parse(planText).bindings).flatMap((section) => section.values ?? []);
  if (!operations.some((item) => item.operation === 'capture') || !operations.some((item) => item.operation === 'compare'))
    throw new Error('The compiler did not produce capture and comparison operations.');
  if (planText.includes('Record 27')) throw new Error('The captured value appeared in the plan.');
  const replay = await runE2E(workspace, flow, 'strict');
  if (!replay.passed || replay.navigationModelCalls !== 0) throw new Error('Strict replay did not pass without navigation calls.');
  changeRecord = true;
  let mismatch = false;
  try { await runE2E(workspace, flow, 'strict'); } catch (error) { mismatch = error?.code === 'VALUE_MISMATCH' && error?.artifacts?.outcome?.verdict === 'failed' && error?.artifacts?.outcome?.cause === 'value_mismatch'; }
  if (!mismatch) throw new Error('A changed record did not fail comparison.');
  if ((await readFile(planPath, 'utf8')) !== planText) throw new Error('The failed replay changed the plan.');
  console.log(JSON.stringify({ capture: true, strict: true, mismatch: true, valueAbsentFromPlan: true }));
} finally {
  if (listening) await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
}
