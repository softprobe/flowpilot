import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('..', import.meta.url));
const root = await mkdtemp(path.join(tmpdir(), 'uwright-package-smoke-'));
function run(command, args, cwd, expected = 0) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', env: { ...process.env, CI: 'true' } });
  if (result.error || result.status !== expected) throw new Error(`${command} failed: ${result.error ?? result.stderr}`);
  return result.stdout + result.stderr;
}
try {
  run('npm', ['pack', '--pack-destination', root], project);
  const version = JSON.parse(await readFile(path.join(project, 'package.json'), 'utf8')).version;
  await writeFile(path.join(root, 'package.json'), '{"private":true}');
  run('npm', ['install', '--ignore-scripts', path.join(root, `uwright-${version}.tgz`)], root);
  const cli = path.join(root, 'node_modules', 'uwright', 'dist', 'cli.js');
  run(process.execPath, [cli, 'init'], root);
  run(process.execPath, [cli, 'validate'], root);
  const result = run('npx', ['--no-install', 'uwright', 'run', '--mode', 'strict'], root, 3);
  if (!result.includes('LOCK_MISSING_IN_STRICT_MODE')) throw new Error(`Expected a missing lock after starting the engine: ${result}`);
  for (const message of [
    'Running 1 flow',
    '[1/1] uwright/flows/flight-search.flow.md',
    '  INCONCLUSIVE · 0 passed · 0 not run',
    'app result is unknown',
    'Report:',
    'Log:',
    'LOCK_MISSING_IN_STRICT_MODE',
  ]) {
    if (!result.includes(message)) throw new Error(`Expected ${message} in run output: ${result}`);
  }
  console.log('Installed package starts its browser engine and validates the starter workspace.');
} finally {
  await rm(root, { recursive: true, force: true });
}
