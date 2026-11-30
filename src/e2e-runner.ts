import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { launch, type Secret } from '@e2e-dev/core';
import { createAgent } from '@e2e-dev/core/agent';
import { web, surfaceOf } from '@e2e-dev/web/engine';
import { openai } from '@ai-sdk/openai';
import { generateText, Output } from 'ai';
import { z } from 'zod';
import { FlowError, type Document, type Workspace } from './model.js';
import { contextsFor } from './workspace.js';
import { RunViewer, type RunEvent } from './run-viewer.js';

const bindingSchema = z.object({ calls: z.array(z.object({
  step: z.number().int().positive(),
  skill: z.string(),
  inputs: z.array(z.object({ name: z.string(), type: z.enum(['literal', 'secret']), value: z.string() })).default([]),
})).default([]), checks: z.array(z.number().int().positive()).default([]) });
type Binding = z.infer<typeof bindingSchema>['calls'][number];
type Params = Record<string, string | Secret>;
type Report = { passed: true; compilerCalls: number; navigationModelCalls: number; judgments: number; skillCalls: string[]; viewer: string };

export async function runE2E(ws: Workspace, flow: Document, mode: string): Promise<Report> {
  if (mode !== 'heal') throw new FlowError('UNSUPPORTED_MODE', 'The experimental e2e runtime currently supports --mode heal only.');
  process.stderr.write('Experimental e2e runtime: cache is local and model-call limits apply per operation, not per flow. Traces can contain secrets.\n');
  const secretValues: Record<string, string> = {};
  const declaredSecrets = new Set<string>();
  for (const doc of [flow, ...ws.skills, ...ws.contexts]) for (const key of doc.frontmatter.secrets) {
    declaredSecrets.add(key);
    const value = process.env[key];
    if (value) secretValues[key] = value;
  }
  const redact = (text: string) => Object.entries(secretValues).reduce((v, [key, value]) => v.split(value).join(`[REDACTED:${key}]`), text);
  const runId = randomUUID();
  const tracePath = path.resolve(ws.root, ws.config.artifactsDir, 'traces', `${runId}.zip`);
  const viewer = new RunViewer(path.resolve(ws.root, ws.config.artifactsDir, 'runs', runId), redact(flow.frontmatter.name ?? path.basename(flow.path)), tracePath);
  await viewer.start();
  process.stderr.write(`Inspect this run: ${viewer.file}\n`);
  const report: Report = { passed: true, compilerCalls: 0, navigationModelCalls: 0, judgments: 0, skillCalls: [], viewer: viewer.file };
  const engine = web({ browser: ws.config.target.browser, viewport: ws.config.target.viewport });
  const host = await launch(engine, {
    app: { url: ws.config.target.baseUrl }, secrets: secretValues, cwd: ws.root,
    headed: !ws.config.target.headless, timeout: ws.config.execution.defaultTimeoutMs,
  }).catch(async error => {
    await viewer.add({ source: path.relative(ws.root, flow.path), line: 0, text: 'Start the browser', kind: 'run', status: 'failed', detail: redact(error instanceof Error ? error.message : String(error)) }, async () => { throw error; });
    await viewer.finish('failed');
    throw error;
  });
  let tracing = false;
  try {
    const session = await host.newSession();
    const surface = surfaceOf(engine);
    if (!surface) throw new FlowError('TRACE_UNAVAILABLE', 'Unable to access browser tracing.');
    await surface.context().tracing.start({ screenshots: true, snapshots: true, sources: true });
    tracing = true;
    await session.app.open('/');
    const record = (event: RunEvent) => viewer.add(event, file => surface.page().screenshot({ path: file, timeout: 5000 }));
    const agent = createAgent(session, {
      model: openai(ws.config.ai.explorerModel), judge: openai(ws.config.ai.judgeModel),
      maxSteps: Math.min(ws.config.ai.maxStepsPerExplore, 100), maxModelCalls: Math.min(ws.config.ai.maxModelCallsPerFlow, 100),
      cache: { dir: path.resolve(ws.root, ws.config.artifactsDir, 'e2e-cache'), mode: 'read-write' },
    });
    async function bind(doc: Document, section: 'setup' | 'steps' | 'teardown'): Promise<{ bindings: Map<number, Binding>; checks: Set<number> }> {
      const steps = doc.sections[section] ?? [];
      const available = ws.skills.filter(skill => skill !== doc);
      if (!steps.length) return { bindings: new Map(), checks: new Set() };
      report.compilerCalls++;
      const prompt = redact(`Identify which numbered steps invoke an available skill and which are checks. Return skill calls in calls and step numbers that assert or verify a condition without requesting an action in checks. Ordinary actions belong in neither. Match by meaning, not exact name. Consider the current document and its purpose. Bind a skill only when a step requests the whole skill workflow, not an individual action inside it. When compiling a skill, its own internal actions are not calls to itself; return a self-call only when a step explicitly invokes the entire same workflow. Number steps starting at 1. For each required input, bind a literal or a declared secret environment key. When a step refers to an available secret key, bind type secret with the key name as value, never as a literal. Never include actual secret values. Do not invent skill calls.\nCurrent document: ${JSON.stringify({name:doc.frontmatter.name,description:doc.frontmatter.description,kind:doc===flow?'flow':'skill'})}\nSteps: ${JSON.stringify(steps.map((item, i) => ({ step: i + 1, text: item.text })))}\nSkills: ${JSON.stringify(available.map(s => ({ name: s.frontmatter.name, description: s.frontmatter.description, inputs: s.frontmatter.inputs, secrets: s.frontmatter.secrets })))}\nAvailable secrets: ${[...declaredSecrets].join(', ')}`);
      const response = await generateText({ model: openai(ws.config.ai.compilerModel), output: Output.object({ schema: bindingSchema }), providerOptions: { openai: { strictJsonSchema: false } }, prompt });
      if (redact(JSON.stringify(response.output)) !== JSON.stringify(response.output)) throw new FlowError('SECRET_IN_PLAN', 'Compiler returned a secret value');
      const bindings = new Map<number, Binding>();
      for (const call of response.output.calls) {
        if (call.step > steps.length || bindings.has(call.step)) throw new FlowError('INVALID_SKILL_BINDING', `Invalid skill call at step ${call.step}`);
        const skill = available.find(s => s.frontmatter.name === call.skill);
        if (!skill) throw new FlowError('SKILL_NOT_FOUND', `Unknown skill ${call.skill}`);
        const names = new Set<string>();
        for (const input of call.inputs) {
          if (names.has(input.name) || !skill.frontmatter.inputs.some(def => def.name === input.name)) throw new FlowError('INVALID_SKILL_BINDING', `Invalid input ${input.name} for ${call.skill}`);
          names.add(input.name);
          if (input.type === 'secret' && !declaredSecrets.has(input.value)) throw new FlowError('CONFIG_SECRET_MISSING', `Secret not declared: ${input.value}`);
          if (input.type === 'secret' && !(input.value in secretValues)) throw new FlowError('CONFIG_SECRET_MISSING', `Missing environment variable ${input.value}`);
        }
        for (const def of skill.frontmatter.inputs) if (def.required && def.default === undefined && !names.has(def.name)) throw new FlowError('SKILL_INPUT_MISSING', `Missing input ${def.name} for ${call.skill}`);
        bindings.set(call.step, call);
      }
      const checks = new Set(response.output.checks ?? []);
      for (const step of checks) if (step > steps.length || bindings.has(step)) throw new FlowError('INVALID_SKILL_BINDING', `Invalid check at step ${step}`);
      return { bindings, checks };
    }
    async function execute(doc: Document, params: Params, stack: string[]) {
      const name = doc.frontmatter.name ?? path.basename(doc.path);
      if (stack.includes(name)) throw new FlowError('SKILL_CIRCULAR_DEPENDENCY', `Skill cycle: ${[...stack, name].join(' -> ')}`);
      const source = path.relative(ws.root, doc.path).split(path.sep).join('/');
      const scopedParams: Params = { ...params };
      for (const declared of [...contextsFor(ws, doc), doc]) for (const key of declared.frontmatter.secrets) {
        if (!(key in secretValues)) throw new FlowError('CONFIG_SECRET_MISSING', `Missing environment variable ${key}`);
        if (!(key in scopedParams)) scopedParams[key] = host.secret(key);
      }
      const context = [...contextsFor(ws, doc).map(x => x.source), ...(doc.sections.guardrails ?? []).map(x => x.text), ...(doc.sections['context & test data'] ?? []).map(x => x.text)].join('\n');
      async function executeSection(section: 'setup' | 'steps' | 'teardown') {
        const { bindings, checks } = await bind(doc, section);
        for (const [i, item] of (doc.sections[section] ?? []).entries()) {
          process.stderr.write(`${source}:${item.line} ${redact(item.text)}\n`);
          const call = bindings.get(i + 1);
          const kind = checks.has(i + 1) ? 'check' : call ? 'skill' : 'action';
          let detail: string | undefined;
          try {
            if (checks.has(i + 1)) {
              let claim = item.text;
              for (const key of Object.keys(scopedParams)) claim = claim.split('`' + key + '`').join('{' + key + '}');
              const used: Params = {}; for (const [key, value] of Object.entries(scopedParams)) if (claim.includes('{' + key + '}')) used[key] = value;
              await agent.waitFor(redact(claim), { params: used, vision: false, timeout: 60000 });
              report.judgments++;
              process.stderr.write(`Passed model-assisted check: ${redact(item.text)}\n`);
            } else if (call) {
              const skill = ws.skills.find(s => s.frontmatter.name === call.skill)!;
              const values: Params = {};
              for (const def of skill.frontmatter.inputs) if (def.default !== undefined) values[def.name] = def.default;
              for (const input of call.inputs) values[input.name] = input.type === 'secret' ? host.secret(input.value) : input.value;
              report.skillCalls.push(call.skill);
              process.stderr.write(`Skill: ${call.skill} (step ${i + 1})\n`);
              await execute(skill, values, [...stack, name]);
            } else {
              let instruction = item.text;
              for (const key of Object.keys(scopedParams)) instruction = instruction.split('`' + key + '`').join('{' + key + '}');
              const used: Params = {}; for (const [key, value] of Object.entries(scopedParams)) if (instruction.includes('{' + key + '}')) used[key] = value;
              if (context) instruction = `Context and guardrails: ${context}\nGoal: ${instruction}`;
              const result = await agent.act(redact(instruction), { cacheKey: `${source}:${section}:${i + 1}`, params: used, timeout: 120000 });
              report.navigationModelCalls += result.modelCalls;
              detail = `Replay: ${result.cache?.mode ?? 'live'}. Navigation model calls: ${result.modelCalls}.`;
              process.stderr.write(`Step ${i + 1}: ${result.cache?.mode ?? 'live'}; navigation model calls ${result.modelCalls}\n`);
            }
            await record({ source, line: item.line, text: redact(item.text), kind, status: 'passed', detail });
          } catch (error) {
            detail = redact(error instanceof Error ? error.message : String(error));
            await record({ source, line: item.line, text: redact(item.text), kind, status: 'failed', detail });
            throw new FlowError(error instanceof FlowError ? error.code : 'STEP_FAILED', `${source}:${item.line} ${redact(item.text)}: ${detail}`);
          }
        }
      }
      let primary: unknown;
      try {
        await executeSection('setup');
        await executeSection('steps');
        const outcomes = doc === flow ? doc.sections['expected outcome'] ?? [] : doc.sections.postconditions ?? [];
        for (const item of outcomes) {
          let claim = item.text;
          for (const key of Object.keys(scopedParams)) claim = claim.split('`' + key + '`').join('{' + key + '}');
          const used: Params = {}; for (const [key, value] of Object.entries(scopedParams)) if (claim.includes('{' + key + '}')) used[key] = value;
          try { await agent.waitFor(redact(claim), { params: used, vision: false, timeout: 60000 }); }
          catch (error) {
            const detail = redact(error instanceof Error ? error.message : String(error));
            await record({ source, line: item.line, text: redact(item.text), kind: 'check', status: 'failed', detail });
            throw new FlowError('ASSERTION_FAILED', `${source}:${item.line} ${redact(item.text)}: ${detail}`);
          }
          report.judgments++;
          process.stderr.write(`Passed model-assisted check: ${redact(item.text)}\n`);
          await record({ source, line: item.line, text: redact(item.text), kind: 'check', status: 'passed' });
        }
      } catch (error) { primary = error; }
      finally { try { await executeSection('teardown'); } catch (error) { process.stderr.write(`Teardown failed: ${redact(error instanceof Error ? error.message : String(error))}\n`); } }
      if (primary) throw primary;
    }
    await execute(flow, {}, []);
    await viewer.finish('passed');
    return report;
  } catch (error) {
    await viewer.add({ source: path.relative(ws.root, flow.path), line: 0, text: 'Run failed', kind: 'run', status: 'failed', detail: redact(error instanceof Error ? error.message : String(error)) }, async file => {
      const surface = surfaceOf(engine);
      if (!surface) throw new Error('No browser surface');
      await surface.page().screenshot({ path: file, timeout: 5000 });
    });
    await viewer.finish('failed');
    if (error instanceof FlowError) throw error;
    const detail = error instanceof Error ? error.message : String(error);
    const code = error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : 'E2E_RUNTIME_ERROR';
    throw new FlowError(code, redact(detail), 1);
  } finally {
    if (tracing) {
      try { await mkdir(path.dirname(tracePath), { recursive: true }); await surfaceOf(engine)!.context().tracing.stop({ path: tracePath }); process.stderr.write(`Trace: ${tracePath}\n`); }
      catch (error) { process.stderr.write(`Trace could not be saved: ${redact(error instanceof Error ? error.message : String(error))}\n`); }
    }
    await host.close();
  }
}
