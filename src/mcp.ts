import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { diffLocks } from './diff.js';
import { WebDriver } from './driver.js';
import { runE2E } from './e2e-runner.js';
import { Runner } from './runner.js';
import { loadWorkspace } from './workspace.js';

const result = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] });

export async function startMcp() {
  const server = new McpServer({ name: 'flowpilot', version: '0.1.0' });
  server.registerTool(
    'flowpilot_get_catalog',
    { description: 'List flows and reusable skills', inputSchema: {} },
    async () => {
      const ws = await loadWorkspace();
      const secrets = [...ws.contexts, ...ws.skills, ...ws.flows]
        .flatMap((d) => d.frontmatter.secrets)
        .map((k) => [k, process.env[k]] as const);
      const clean = (v: string) =>
        secrets.reduce((text, [k, value]) => (value ? text.split(value).join(`[REDACTED:${k}]`) : text), v);
      return result({
        contexts: ws.contexts.map((d) => clean(d.source)),
        skills: ws.skills.map((s) => JSON.parse(clean(JSON.stringify(s.frontmatter)))),
        flows: ws.flows.map((f) => ({ path: f.path, name: clean(f.frontmatter.name ?? '') })),
      });
    },
  );
  server.registerTool('flowpilot_validate', { description: 'Validate the workspace', inputSchema: {} }, async () => {
    const ws = await loadWorkspace();
    return result({
      valid: true,
      flows: ws.flows.length,
      skills: ws.skills.length,
      notice: 'Natural-language references are checked during compilation.',
    });
  });
  server.registerTool(
    'flowpilot_run',
    { description: 'Run a flow', inputSchema: { flowPath: z.string(), mode: z.enum(['strict', 'heal', 'record']) } },
    async ({ flowPath, mode }) => {
      const ws = await loadWorkspace();
      const flow = ws.flows.find((f) => f.path === path.resolve(flowPath) || f.frontmatter.name === flowPath);
      if (!flow) throw new Error('Flow not found');
      return result(
        ws.config.execution.runtime === 'e2e' ? await runE2E(ws, flow, mode) : await new Runner(ws, mode).run(flow),
      );
    },
  );
  server.registerTool('flowpilot_diff_lock', { description: 'Read lock generation', inputSchema: {} }, async () => {
    const ws = await loadWorkspace();
    return result(await diffLocks(ws));
  });
  server.registerTool(
    'flowpilot_inspect_screen',
    { description: 'Inspect accessibility tree at a URL', inputSchema: { urlOrDeepLink: z.string() } },
    async ({ urlOrDeepLink }) => {
      const ws = await loadWorkspace();
      const d = new WebDriver(
        ws.config,
        path.join(ws.root, ws.config.artifactsDir, `inspect-${Date.now()}`, 'trace.zip'),
      );
      try {
        await d.start();
        await d.page.goto(new URL(urlOrDeepLink, ws.config.target.baseUrl).href);
        let tree = await d.observe();
        for (const doc of [...ws.contexts, ...ws.skills, ...ws.flows])
          for (const key of doc.frontmatter.secrets) {
            const v = process.env[key];
            if (v) tree = tree.split(v).join(`[REDACTED:${key}]`);
          }
        return result({ treeText: tree });
      } finally {
        await d.stop();
      }
    },
  );
  await server.connect(new StdioServerTransport());
}
