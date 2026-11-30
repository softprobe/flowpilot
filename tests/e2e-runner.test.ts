import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const mocks = vi.hoisted(() => ({
  generateText: vi.fn(),
  act: vi.fn(),
  waitFor: vi.fn(),
  open: vi.fn(),
  close: vi.fn(),
}));
vi.mock('ai', () => ({ generateText: mocks.generateText, Output: { object: vi.fn(x => x) } }));
vi.mock('@ai-sdk/openai', () => ({ openai: vi.fn(() => ({})) }));
vi.mock('@e2e-dev/web/engine', () => ({ web: vi.fn(() => ({})), surfaceOf: vi.fn(() => ({ context: () => ({ tracing: { start: vi.fn(), stop: vi.fn() } }) })) }));
vi.mock('@e2e-dev/core', () => ({ launch: vi.fn(async () => ({
  newSession: async () => ({ app: { open: mocks.open } }),
  secret: (name: string) => ({ name }),
  close: mocks.close,
})) }));
vi.mock('@e2e-dev/core/agent', () => ({ createAgent: vi.fn(() => ({ act: mocks.act, waitFor: mocks.waitFor })) }));

import { loadWorkspace } from '../src/workspace.js';
import { runE2E } from '../src/e2e-runner.js';
const dirs: string[] = [];
async function workspace() {
  const root = await mkdtemp(path.join(tmpdir(), 'flowpilot-e2e-adapter-')); dirs.push(root);
  await mkdir(path.join(root, 'flows', 'skills'), { recursive: true });
  await writeFile(path.join(root, 'flowpilot.config.yaml'), 'version: "2"\ntarget:\n  baseUrl: https://example.test\nexecution:\n  runtime: e2e\n');
  await writeFile(path.join(root, 'flows', 'report.flow.md'), '---\nname: Finance report\n---\n## Steps\n1. Open Reports.\n2. Prepare the regular finance report.\n## Expected Outcome\n- The finance report is available.\n');
  await writeFile(path.join(root, 'flows', 'skills', 'daily-report.skill.md'), '---\nname: daily-report\ndescription: Prepare a daily report for a department.\ninputs:\n  - name: department\n    description: Department name\n    required: true\n---\n## Steps\n1. Open the report for `department`.\n## Postconditions\n- The report page is ready.\n');
  return loadWorkspace(root);
}
beforeEach(() => { vi.clearAllMocks(); mocks.act.mockResolvedValue({ modelCalls: 1, cache: { mode: 'missed' } }); mocks.waitFor.mockResolvedValue(undefined); mocks.open.mockResolvedValue(undefined); mocks.close.mockResolvedValue(undefined); });
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });
describe('e2e runtime adapter', () => {
  it('executes an LLM-selected skill with its inputs and postcondition', async () => {
    const ws = await workspace();
    expect(ws.config.ai.compilerModel).toBe('gpt-6-luna');
    expect(ws.config.ai.explorerModel).toBe('gpt-6-luna');
    expect(ws.config.ai.judgeModel).toBe('gpt-6-luna');
    mocks.generateText.mockResolvedValueOnce({ output: { calls: [{ step: 2, skill: 'daily-report', inputs: [{ name: 'department', type: 'literal', value: 'finance' }] }] } }).mockResolvedValueOnce({ output: { calls: [] } });
    const report = await runE2E(ws, ws.flows[0]!, 'heal');
    expect(report.skillCalls).toEqual(['daily-report']);
    expect(mocks.act).toHaveBeenCalledWith('Open the report for {department}.', expect.objectContaining({ params: { department: 'finance' } }));
    expect(mocks.waitFor.mock.calls.map(call => call[0])).toEqual(['The report page is ready.', 'The finance report is available.']);
    expect(report.judgments).toBe(2); expect(mocks.close).toHaveBeenCalledOnce();
    const page = await readFile(report.viewer, 'utf8');
    expect(page).toContain('The finance report is available.');
    expect(page).toContain('"status":"passed"');
  });
  it('runs teardown even after a failure and reports the original failure', async () => {
    const ws = await workspace(); ws.flows[0]!.sections.teardown = [{ text: 'Clean up.', line: 9 }];
    mocks.generateText.mockResolvedValue({ output: { calls: [] } });
    mocks.act.mockRejectedValueOnce(new Error('Page unavailable'));
    await expect(runE2E(ws, ws.flows[0]!, 'heal')).rejects.toMatchObject({ code: 'STEP_FAILED', message: expect.stringContaining('Page unavailable') });
    expect(mocks.act).toHaveBeenCalledWith('Clean up.', expect.anything());
    const runs = path.join(ws.root, '.flowpilot', 'artifacts', 'runs');
    const [run] = await readdir(runs);
    const page = await readFile(path.join(runs, run!, 'index.html'), 'utf8');
    expect(page).toContain('Page unavailable');
    expect(page).toContain('"status":"failed"');
  });
  it('reports teardown failures without failing an otherwise successful flow', async () => {
    const ws = await workspace(); ws.flows[0]!.sections.teardown = [{ text: 'Clean up.', line: 9 }];
    mocks.generateText.mockResolvedValue({ output: { calls: [], checks: [] } });
    mocks.act.mockResolvedValueOnce({ modelCalls: 1 }).mockResolvedValueOnce({ modelCalls: 1 }).mockRejectedValueOnce(new Error('cleanup unavailable'));
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      await expect(runE2E(ws, ws.flows[0]!, 'heal')).resolves.toMatchObject({ passed: true });
      expect(stderr.mock.calls.some(([message]) => String(message).includes('Teardown failed:') && String(message).includes('cleanup unavailable'))).toBe(true);
    } finally { stderr.mockRestore(); }
  });
  it('reports unsupported modes instead of claiming strict replay', async () => {
    const ws = await workspace();
    await expect(runE2E(ws, ws.flows[0]!, 'strict')).rejects.toMatchObject({ code: 'UNSUPPORTED_MODE' });
    expect(mocks.open).not.toHaveBeenCalled();
  });
  it('checks assertions between actions without requiring an unrelated skill secret', async () => {
    const ws = await workspace();
    ws.skills[0]!.frontmatter.secrets.push('UNRELATED_MISSING_SECRET');
    ws.flows[0]!.sections.steps = [{ text: 'Open Reports.', line: 5 }, { text: 'Verify that Reports is visible.', line: 6 }, { text: 'Open details.', line: 7 }];
    mocks.generateText.mockResolvedValue({ output: { calls: [], checks: [2] } });
    await runE2E(ws, ws.flows[0]!, 'heal');
    expect(mocks.waitFor.mock.calls[0]![0]).toBe('Verify that Reports is visible.');
    expect(mocks.act.mock.invocationCallOrder[0]).toBeLessThan(mocks.waitFor.mock.invocationCallOrder[0]!);
    expect(mocks.waitFor.mock.invocationCallOrder[0]).toBeLessThan(mocks.act.mock.invocationCallOrder[1]!);
  });
  it('rejects a model-selected call to the skill currently executing', async () => {
    const ws = await workspace();
    const binding = { step: 1, skill: 'daily-report', inputs: [{ name: 'department', type: 'literal', value: 'finance' }] };
    mocks.generateText.mockResolvedValueOnce({ output: { calls: [{ ...binding, step: 2 }] } }).mockResolvedValueOnce({ output: { calls: [binding] } });
    await expect(runE2E(ws, ws.flows[0]!, 'heal')).rejects.toMatchObject({ code: 'SKILL_NOT_FOUND' });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
