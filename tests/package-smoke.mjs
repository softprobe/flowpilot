import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('..', import.meta.url));
const root = await mkdtemp(path.join(tmpdir(), 'flowpilot-package-smoke-'));
function run(command, args, cwd, expected = 0) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' } });
  if (result.error || result.status !== expected) throw new Error(`${command} failed: ${result.error ?? result.stderr}`);
  return result.stdout + result.stderr;
}
try {
  run('npm', ['pack', '--pack-destination', root], project);
  const version = JSON.parse(await readFile(path.join(project, 'package.json'), 'utf8')).version;
  await writeFile(path.join(root, 'package.json'), '{"private":true}');
  run('npm', ['install', '--ignore-scripts', path.join(root, `softprobe-flowpilot-${version}.tgz`)], root);
  const cli = path.join(root, 'node_modules', '@softprobe', 'flowpilot', 'dist', 'cli.js');
  run(process.execPath, [cli, 'init'], root);
  const config = await readFile(path.join(root, 'flowpilot.config.yaml'), 'utf8');
  if (!config.includes('runtime: e2e')) throw new Error('Starter configuration does not enable watch');
  run(process.execPath, [cli, 'validate'], root);
  const result = run(process.execPath, [cli, 'run', '--mode', 'strict'], root, 3);
  if (!result.includes('LOCK_MISSING_IN_STRICT_MODE')) throw new Error(`Expected a missing lock after starting the engine: ${result}`);
  console.log('Installed package starts its browser engine and validates the starter workspace.');
} finally {
  await rm(root, { recursive: true, force: true });
}
