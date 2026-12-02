import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const dir = await mkdtemp(path.join(tmpdir(), 'uwright-mcp-'));
const cli = path.resolve('dist/cli.js');
const server = createServer((_req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end('<h1>Inspection ready</h1><button>Continue</button>');
});
let listening = false;
let connected = false;
const client = new Client({ name: 'smoke', version: '1.0' });
try {
  execFileSync(process.execPath, [cli, 'init'], { cwd: dir });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  listening = true;
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not start the local MCP inspection page.');
  await writeFile(
    path.join(dir, 'uwright/config.yaml'),
    `version: "2"\ntarget:\n  platform: web\n  baseUrl: http://127.0.0.1:${address.port}\n  browser: chromium\n  headless: true\n`,
  );

  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Uwright smoke'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'uwright-smoke@example.test'], { cwd: dir });
  execFileSync('git', ['add', 'uwright'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'Create smoke workspace'], { cwd: dir });

  const transport = new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], cwd: dir, stderr: 'pipe' });
  await client.connect(transport);
  connected = true;
  const tools = await client.listTools();
  const names = tools.tools.map((tool) => tool.name);
  for (const name of [
    'uwright_get_catalog',
    'uwright_validate',
    'uwright_run',
    'uwright_diff_lock',
    'uwright_inspect_screen',
  ]) {
    if (!names.includes(name)) throw new Error(`Missing ${name}`);
  }

  const catalog = await client.callTool({ name: 'uwright_get_catalog', arguments: {} });
  if (catalog.isError || !JSON.parse(catalog.content[0].text).flows.length)
    throw new Error(`Catalog tool failed: ${JSON.stringify(catalog)}`);
  const validation = await client.callTool({ name: 'uwright_validate', arguments: {} });
  if (validation.isError || !JSON.parse(validation.content[0].text).valid)
    throw new Error(`Validation tool failed: ${JSON.stringify(validation)}`);
  const diff = await client.callTool({ name: 'uwright_diff_lock', arguments: {} });
  if (diff.isError || JSON.parse(diff.content[0].text).length !== 0)
    throw new Error(`Lock diff tool failed: ${JSON.stringify(diff)}`);
  const run = await client.callTool({
    name: 'uwright_run',
    arguments: { flowPath: 'Search London to Paris flights', mode: 'strict' },
  });
  if (!run.isError || !run.content.some((item) => item.text.includes('No execution plan for uwright/flows/flight-search.flow.md')))
    throw new Error(`Run tool did not report the missing lock: ${JSON.stringify(run)}`);
  const inspection = await client.callTool({ name: 'uwright_inspect_screen', arguments: { urlOrDeepLink: '/' } });
  if (inspection.isError || !JSON.parse(inspection.content[0].text).treeText.includes('Inspection ready'))
    throw new Error(`Screen inspection failed: ${JSON.stringify(inspection)}`);

  process.stdout.write(`MCP connected, validated, and exercised ${names.length} tools.\n`);
} finally {
  if (connected) await client.close();
  if (listening) await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
