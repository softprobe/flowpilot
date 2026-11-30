import path from 'node:path';
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { isDeepStrictEqual, promisify } from 'node:util';
import { readLocks } from './lock.js';
import { FlowError, type Workspace } from './model.js';
const git = promisify(execFile);
export async function diffLocks(ws: Workspace) {
  let root: string;
  try { root = (await git('git', ['rev-parse', '--show-toplevel'], { cwd: ws.root })).stdout.trim(); await git('git', ['rev-parse', '--verify', 'HEAD'], { cwd: ws.root }); }
  catch { throw new FlowError('LOCK_DIFF_UNAVAILABLE', 'Lock diff requires a Git repository with a HEAD commit'); }
  root = await realpath(root); const basePath = path.resolve(ws.root, ws.config.lockDir); const base = await realpath(basePath).catch(() => basePath); const dir = path.relative(root, base).split(path.sep).join('/');
  if (dir.startsWith('../') || path.isAbsolute(dir)) throw new FlowError('LOCK_DIFF_UNAVAILABLE', 'Lock directory is outside the Git repository');
  const listing = await git('git', ['ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', dir], { cwd: root });
  const previous: Record<string, unknown> = {};
  for (const file of listing.stdout.split('\0').filter(file => file.endsWith('.lock.json'))) {
    const data = await git('git', ['show', `HEAD:${file}`], { cwd: root }); previous[path.posix.relative(dir, file)] = JSON.parse(data.stdout);
  }
  const next = await readLocks(ws); const keys = [...new Set([...Object.keys(previous), ...Object.keys(next)])].sort();
  return keys.flatMap(name => isDeepStrictEqual(previous[name], next[name]) ? [] : [{ path: name, before: previous[name] ?? null, after: next[name] ?? null }]);
}
