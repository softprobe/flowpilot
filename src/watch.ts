import { createHash, randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { openai } from '@ai-sdk/openai';
import { generateText, Output } from 'ai';
import type { Page } from 'playwright';
import { z } from 'zod';
import { FlowError } from './model.js';

const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pause') }),
  z.object({ type: z.literal('resume') }),
  z.object({ type: z.literal('stop') }),
  z.object({ type: z.literal('start') }),
  z.object({ type: z.literal('rerun') }),
  z.object({
    type: z.literal('suggest'),
    claim: z.string().min(1).max(4000),
    clarification: z.string().min(1).max(4000),
  }),
  z.object({ type: z.literal('click'), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
  z.object({ type: z.literal('key'), key: z.string().min(1).max(40) }),
  z.object({ type: z.literal('text'), text: z.string().max(4096) }),
  z.object({ type: z.literal('scroll'), delta: z.number().min(-1200).max(1200) }),
  z.object({ type: z.literal('save'), content: z.string().max(100000), revision: z.string() }),
]);
type Item = { text: string; status: 'running' | 'passed' | 'failed'; detail?: string };
type StepKind = 'step' | 'action' | 'check' | 'skill';
type PlannedItem = {
  id: string;
  parentId?: string;
  text: string;
  section: string;
  kind: StepKind;
  status: 'pending' | 'running' | 'passed' | 'failed' | 'skipped';
  actions: string[];
  detail?: string;
};
type PlanInput = Pick<PlannedItem, 'id' | 'text' | 'section'> & Partial<Pick<PlannedItem, 'parentId' | 'kind'>>;
const hash = (content: string) => createHash('sha256').update(content).digest('hex');

export class Watch {
  private readonly token = randomBytes(24).toString('hex');
  private controller = new AbortController();
  get signal() {
    return this.controller.signal;
  }
  private readonly clients = new Set<ServerResponse>();
  private readonly reports = new Map<string, string>();
  private page?: Page;
  private latest?: Buffer;
  private pauseRequested = false;
  private paused = false;
  private resumed?: () => void;
  private viewerConnected?: () => void;
  private connected = false;
  private startRequested = false;
  private started?: () => void;
  private rerun?: () => Promise<void>;
  private origin = '';
  private state: {
    status: string;
    current: string;
    items: Item[];
    plan: PlannedItem[];
    ready: boolean;
    message: string;
    logs: string[];
    report?: string;
  } = { status: 'starting', current: '', items: [], plan: [], ready: false, message: '', logs: [] };
  private readonly server = createServer((req, res) => {
    void this.handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  private redact = (value: string) => value;
  constructor(
    private readonly source: string,
    private readonly title: string,
    private readonly model: string,
  ) {}
  setRedactor(redact: (value: string) => string) {
    this.redact = redact;
  }
  setRerun(rerun: () => Promise<void>) {
    this.rerun = rerun;
  }
  async start(): Promise<string> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', resolve);
    });
    const addr = this.server.address();
    if (!addr || typeof addr === 'string') throw new Error('Watch server failed to bind');
    this.origin = `http://127.0.0.1:${addr.port}`;
    return `${this.origin}/${this.token}/`;
  }
  async close() {
    for (const client of this.clients) client.end();
    await new Promise<void>((resolve, reject) => this.server.close((error) => (error ? reject(error) : resolve())));
  }
  async waitForViewer() {
    if (!this.connected)
      await new Promise<void>((resolve) => {
        this.viewerConnected = resolve;
      });
  }
  async waitForStart() {
    if (!this.startRequested && !this.signal.aborted)
      await new Promise<void>((resolve) => {
        this.started = resolve;
      });
    if (this.signal.aborted) throw new Error('Run stopped');
  }
  async attach(page: Page) {
    this.page = page;
    await page.screencast.start({
      size: page.viewportSize() ?? { width: 1280, height: 720 },
      onFrame: (frame) => {
        this.latest = frame.data;
        const event = `event: frame\ndata: ${frame.data.toString('base64')}\n\n`;
        for (const res of this.clients) if (!res.writableNeedDrain) res.write(event);
      },
    });
  }
  emit() {
    const data = `data: ${JSON.stringify(this.state)}\n\n`;
    for (const res of this.clients) res.write(data);
  }
  plan(items: PlanInput[], ready = true) {
    this.state.plan = items.map((item) => ({
      ...item,
      kind: item.kind ?? (['expected outcome', 'postconditions'].includes(item.section) ? 'check' : 'step'),
      status: 'pending',
      actions: [],
    }));
    this.state.ready = ready;
    this.emit();
  }
  async boundary(text: string, id?: string, parentId?: string, kind: StepKind = 'step', section = 'steps') {
    if (this.signal.aborted) throw new Error('Run stopped');
    this.state.current = text;
    let item = this.state.plan.find((item) => item.id === id);
    if (!item && id && parentId) {
      item = { id, parentId, text, section, kind, status: 'pending', actions: [] };
      this.state.plan.push(item);
    }
    if (item) {
      item.status = 'running';
      item.kind = kind;
    }
    if (this.pauseRequested) {
      this.paused = true;
      this.state.status = 'paused';
      this.emit();
      await new Promise<void>((resolve) => {
        this.resumed = resolve;
      });
      if (this.signal.aborted) throw new Error('Run stopped');
    }
    this.state.status = 'running';
    this.emit();
  }
  action(detail: string, id?: string) {
    this.state.message = detail;
    const planned = this.state.plan.find((item) => item.id === id);
    if (planned) planned.actions.push(detail);
    this.emit();
  }
  add(item: Item, id?: string) {
    this.state.items.push(item);
    const planned = this.state.plan.find((entry) => entry.id === id);
    if (planned && item.status !== 'running') {
      planned.status = item.status;
      planned.detail = item.detail;
    }
    this.state.message = '';
    this.emit();
  }
  log(message: string) {
    this.state.logs.push(this.redact(message).trimEnd());
    this.emit();
  }
  fail(error: unknown) {
    const message = this.redact(
      error instanceof FlowError
        ? `${error.code}: ${error.message}`
        : `ERROR: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.stderr.write(`${message}\n`);
    this.state.message = message;
    this.log(message);
    this.done(this.signal.aborted ? 'stopped' : 'failed');
  }
  done(status: 'passed' | 'failed' | 'stopped', report?: string) {
    this.state.status = status;
    this.state.current = '';
    if (status !== 'passed')
      for (const item of this.state.plan) {
        if (item.status === 'running') item.status = status === 'failed' ? 'failed' : 'skipped';
        else if (item.status === 'pending') item.status = 'skipped';
      }
    if (report) {
      const id = path.basename(path.dirname(report));
      this.reports.set(id, path.dirname(report));
      this.state.report = `report/${id}/index.html`;
    }
    this.emit();
  }
  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', this.origin);
    const base = `/${this.token}`;
    if (req.method === 'GET' && url.pathname === base) {
      res.writeHead(308, {
        Location: `${base}/${url.search}`,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      });
      res.end();
      return;
    }
    if (!url.pathname.startsWith(`${base}/`)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'GET' && url.pathname === `${base}/`) {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(this.html());
      return;
    }
    if (req.method === 'GET' && url.pathname === `${base}/events`) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
      this.clients.add(res);
      res.write(`data: ${JSON.stringify(this.state)}\n\n`);
      req.on('close', () => this.clients.delete(res));
      if (this.latest) res.write(`event: frame\ndata: ${this.latest.toString('base64')}\n\n`);
      this.connected = true;
      this.viewerConnected?.();
      return;
    }
    if (req.method === 'GET' && url.pathname === `${base}/source`) {
      const content = await readFile(this.source, 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ content, revision: hash(content) }));
      return;
    }
    if (req.method === 'GET' && url.pathname.startsWith(`${base}/report/`)) {
      const [id, name, extra] = url.pathname.slice(`${base}/report/`.length).split('/');
      const directory = id ? this.reports.get(id) : undefined;
      if (!directory || extra || !name || (name !== 'index.html' && !/^screen-\d+\.png$/.test(name))) {
        res.writeHead(404);
        res.end();
        return;
      }
      const content = await readFile(path.join(directory, name));
      res.writeHead(200, {
        'Content-Type': name.endsWith('.png') ? 'image/png' : 'text/html; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(content);
      return;
    }
    if (req.method !== 'POST' || url.pathname !== `${base}/command` || req.headers.origin !== this.origin) {
      res.writeHead(403);
      res.end();
      return;
    }
    let body = '';
    for await (const part of req) {
      body += String(part);
      if (body.length > 120000) {
        res.writeHead(413);
        res.end();
        return;
      }
    }
    const parsed = commandSchema.safeParse(JSON.parse(body));
    if (!parsed.success) {
      res.writeHead(400);
      res.end();
      return;
    }
    const cmd = parsed.data;
    if (cmd.type === 'pause') {
      this.pauseRequested = true;
      this.state.status = 'pause requested';
      this.emit();
    } else if (cmd.type === 'resume') {
      this.pauseRequested = false;
      this.paused = false;
      this.resumed?.();
      this.resumed = undefined;
      this.state.status = 'running';
      this.emit();
    } else if (cmd.type === 'start') {
      if (this.startRequested || this.signal.aborted || this.state.status !== 'starting' || !this.state.ready) {
        res.writeHead(409);
        res.end('The test plan is not ready or the run has already started.');
        return;
      }
      this.startRequested = true;
      this.started?.();
      this.started = undefined;
      this.state.status = 'running';
      this.emit();
    } else if (cmd.type === 'stop') {
      this.controller.abort();
      this.started?.();
      this.started = undefined;
      this.resumed?.();
      this.resumed = undefined;
      this.state.status = 'stopping';
      this.emit();
    } else if (cmd.type === 'rerun') {
      if (!this.rerun || !['passed', 'failed', 'stopped'].includes(this.state.status)) {
        res.writeHead(409);
        res.end('Wait for the current run to finish.');
        return;
      }
      this.controller = new AbortController();
      this.pauseRequested = false;
      this.paused = false;
      this.startRequested = true;
      this.state = {
        status: 'starting',
        current: '',
        items: [],
        ready: false,
        plan: this.state.plan
          .filter((item) => !item.parentId)
          .map((item) => ({
            ...item,
            status: 'pending',
            kind: item.section === 'expected outcome' ? 'check' : 'step',
            actions: [],
            detail: undefined,
          })),
        message: 'Starting a new run from the saved Markdown.',
        logs: [],
      };
      this.emit();
      void this.rerun().catch((error) => this.fail(error));
    } else if (cmd.type === 'suggest') {
      const recent = this.state.items.filter((item) => item.status === 'failed').slice(-1);
      try {
        const output = await generateText({
          model: openai(this.model),
          output: Output.object({ schema: z.object({ assertion: z.string() }) }),
          providerOptions: { openai: { strictJsonSchema: false } },
          prompt: this.redact(
            `Rewrite this one test assertion to express the user's clarification. Return only the proposed assertion, without changing its meaning or inventing page details. If the clarification is unclear, say so in the assertion.\nOriginal assertion: ${cmd.claim}\nUser clarification: ${cmd.clarification}\nRecent failure: ${JSON.stringify(recent)}`,
          ),
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ assertion: this.redact(output.output.assertion) }));
        return;
      } catch (error) {
        res.writeHead(502);
        res.end(`Could not suggest wording: ${this.redact(error instanceof Error ? error.message : String(error))}`);
        return;
      }
    } else if (cmd.type === 'save') {
      const current = await readFile(this.source, 'utf8');
      if (hash(current) !== cmd.revision) {
        res.writeHead(409);
        res.end('File changed since it was opened. Reload before saving.');
        return;
      }
      await writeFile(this.source, cmd.content);
      this.state.message = 'Markdown saved. Changes apply on the next run.';
      this.emit();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ revision: hash(cmd.content) }));
      return;
    } else {
      if (!this.paused || !this.page) {
        res.writeHead(409);
        res.end('Pause at a step boundary before controlling the page.');
        return;
      }
      if (cmd.type === 'click') {
        const size = this.page.viewportSize();
        if (!size) throw new Error('No viewport');
        await this.page.mouse.click(cmd.x * size.width, cmd.y * size.height);
      } else if (cmd.type === 'key') await this.page.keyboard.press(cmd.key);
      else if (cmd.type === 'text') await this.page.keyboard.insertText(cmd.text);
      else if (cmd.type === 'scroll') await this.page.mouse.wheel(0, cmd.delta);
      this.state.message =
        'Page changed manually. Resume re-observes the UI; rerun from the start if prior steps are no longer valid.';
      this.emit();
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{}');
  }
  private html() {
    const title = JSON.stringify(this.title).replace(/</g, '\\u003c');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>FlowPilot</title><style>
:root{font-family:Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#202721;background:#f6f7f3;font-synthesis:none}
*{box-sizing:border-box}
body{margin:0}
button,textarea{font:inherit}
button{cursor:pointer}
button:focus-visible,a:focus-visible,textarea:focus-visible,img:focus-visible,summary:focus-visible{outline:3px solid #8bb6a3;outline-offset:2px}
button:disabled{cursor:not-allowed;opacity:.45}
.topbar{height:70px;background:#fff;border-bottom:1px solid #e6eae4;display:flex;align-items:center;padding:0 32px;gap:18px}
.brand{display:flex;align-items:center;gap:10px;font-weight:750;letter-spacing:-.04em;font-size:19px}
.mark{display:grid;place-items:center;width:30px;height:30px;border-radius:9px;background:#244f3f;color:white;font-size:17px}
.divider{width:1px;height:24px;background:#e4e9e2}
.crumb{color:#7b857d;font-size:13px}
.topbar .spacer{flex:1}
.local{font-size:12px;color:#728077;display:flex;align-items:center;gap:7px}
.local:before{content:"";width:7px;height:7px;background:#7caa8e;border-radius:50%}
.shell{max-width:1600px;margin:auto;padding:36px 40px 60px}
.heading{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;margin-bottom:28px}
.eyebrow{font-size:11px;letter-spacing:.13em;text-transform:uppercase;font-weight:750;color:#78877c;margin:0 0 9px}
h1{font-size:30px;letter-spacing:-.045em;line-height:1.15;margin:0;overflow-wrap:anywhere}
.subtitle{color:#778279;margin:8px 0 0;font-size:13px}
.controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.btn{border:1px solid #dfe6de;background:#fff;border-radius:8px;color:#3b4b40;padding:10px 14px;font-weight:650;font-size:12px;transition:background .15s,border-color .15s}
.btn:hover:not(:disabled){background:#f2f6f1;border-color:#bdcfc0}
.btn.primary{background:#285b47;color:white;border-color:#285b47}
.btn.primary:hover:not(:disabled){background:#1e4938}
.btn[hidden]{display:none}
.layout{display:grid;grid-template-columns:minmax(300px,370px) minmax(0,1fr);gap:20px;align-items:start}
.card{background:#fff;border:1px solid #e4eae2;border-radius:13px;box-shadow:0 3px 14px #263d2810;min-width:0}
.plan-head{padding:22px 22px 18px;border-bottom:1px solid #edf0eb}
.row{display:flex;align-items:center;justify-content:space-between;gap:12px}
h2{font-size:15px;letter-spacing:-.02em;margin:0}
.muted{color:#849087;font-size:12px;line-height:1.5}
.plan-head .muted{margin:6px 0 0}
.count{font-size:11px;font-weight:700;color:#6a7b6e;background:#f2f5f0;border-radius:20px;padding:5px 9px;white-space:nowrap}
.progress{height:4px;border-radius:4px;background:#edf1eb;margin-top:19px;overflow:hidden}
.progress span{display:block;height:100%;width:0;background:#5c9a73;transition:width .3s}
.plan-body{padding:10px 12px 16px;max-height:calc(100vh - 290px);min-height:250px;overflow:auto}
ol,ul{list-style:none;margin:0;padding:0}
#plan ol{margin-left:20px;border-left:1px solid #e6ebe4;padding-left:10px}
.step{width:100%;display:flex;align-items:flex-start;gap:11px;border:0;background:transparent;border-radius:8px;text-align:left;padding:11px 10px;color:#39483d}
.step:hover,.step.selected{background:#f4f7f2}
.step.running{background:#eff5fa}
.step.failed{background:#fcf1ef}
.dot{flex:0 0 21px;width:21px;height:21px;border:1px solid #d9e2d8;border-radius:50%;display:grid;place-items:center;color:#9eaaa0;font-size:11px;font-weight:700}
.running .dot{background:#dceaf5;color:#315f84;border-color:#cbdfee}
.passed .dot{background:#dceee1;color:#397b50;border-color:#dceee1}
.failed .dot{background:#f9ddd9;color:#b75b4d;border-color:#f9ddd9}
.step-copy{min-width:0}
.step-label{display:block;font-size:10px;font-weight:750;letter-spacing:.08em;text-transform:uppercase;color:#9aa69c;margin:1px 0 5px}
.step-text{display:block;font-size:12px;line-height:1.5;overflow-wrap:anywhere}
.step-detail{display:block;color:#647568;margin-top:5px;font-size:11px;line-height:1.5}
.passed .step-detail,.passed .step-label{color:#356d48}
.failed .step-detail,.failed .step-label{color:#a14337}
.running .step-label{color:#315f84}
.actions{margin:0 12px 7px 42px;color:#829085;font-size:11px;line-height:1.5}
.actions li{padding:3px 0}
.empty-plan{padding:24px 12px;color:#8b978c;font-size:12px;line-height:1.5}
.plan-footer{border-top:1px solid #edf0eb;padding:14px 20px}
.text-button{background:none;border:0;color:#47745b;font-size:12px;font-weight:700;padding:4px 0}
.workspace{overflow:hidden}
.workspace-head{padding:0 22px;display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid #edf0eb;min-height:61px}
.tabs{display:flex;gap:24px;align-self:stretch}
.tab{position:relative;border:0;background:none;color:#929d93;font-size:12px;font-weight:700;padding:0}
.tab.active{color:#315c43}
.tab.active:after{content:"";position:absolute;bottom:0;left:0;right:0;height:2px;background:#4e8762}
.badge{display:inline-flex;align-items:center;gap:7px;border-radius:20px;background:#f1f4ef;color:#758176;padding:6px 10px;font-size:11px;font-weight:700;text-transform:capitalize;white-space:nowrap}
.badge:before{content:"";width:7px;height:7px;background:#aeb9af;border-radius:50%}
.badge.running:before,.badge.starting:before{background:#6ca07b}
.badge.failed:before{background:#d27b6c}
.badge.passed:before{background:#4f986a}
.workspace-body{padding:22px}
.context{display:flex;justify-content:space-between;align-items:flex-start;gap:15px;margin-bottom:17px}
.context h2{font-size:14px}
.context p{margin:5px 0 0}
.screen{position:relative;background:#edf1eb;border:1px solid #e4eae2;border-radius:9px;min-height:360px;display:flex;align-items:center;justify-content:center;overflow:hidden}
.screen-empty{text-align:center;color:#91a094;font-size:12px;padding:30px}
.screen-empty strong{display:block;color:#627468;font-size:13px;margin-bottom:6px}
.screen img{display:none;width:100%;height:auto;outline:none}
.screen.has-frame img{display:block}
.screen.has-frame .screen-empty{display:none}
.screen.paused{box-shadow:0 0 0 3px #b9d8c2}
.editor{display:none}
.editor.open{display:block}
.editor textarea{display:block;width:100%;min-height:420px;resize:vertical;border:1px solid #e1e8df;border-radius:8px;background:#fafbf9;color:#334438;padding:16px;font:12px/1.7 ui-monospace,SFMono-Regular,monospace}
.editor-actions{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:12px}
.clarification{display:none;padding:18px 22px;border-top:1px solid #edf0eb;background:#fafcf9}
.clarification.open{display:block}
.clarification p{margin:6px 0 14px}
.clarification label{display:block;font-size:11px;font-weight:700;color:#647568;margin:12px 0}
.clarification textarea{display:block;width:100%;min-height:65px;margin-top:6px;padding:9px;border:1px solid #dfe7dd;border-radius:7px;resize:vertical}
.clarification .btn{margin-right:6px}
.notice{margin:0 22px 18px;padding:11px 13px;border-radius:7px;background:#f8f5e9;color:#806c36;font-size:12px;white-space:pre-wrap}
.notice:empty{display:none}
.lower{display:flex;align-items:center;justify-content:space-between;gap:15px;padding:15px 22px;border-top:1px solid #edf0eb}
.lower details{flex:1;min-width:0}
.lower summary{cursor:pointer;color:#879489;font-size:11px;font-weight:700}
.lower pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto;color:#6e7e71;font:11px/1.5 ui-monospace,monospace}
a{color:#47745b;font-size:12px;font-weight:700}
#report:empty{display:none}
@media(max-width:850px){.shell{padding:26px 20px 40px}
.layout{grid-template-columns:1fr}
.plan-body{max-height:400px;min-height:0}
.heading{align-items:flex-start;flex-direction:column}
.screen{min-height:240px}
@media(max-width:500px){.topbar{padding:0 20px}
.crumb,.divider,.local{display:none}
.shell{padding:24px 14px}
.workspace-body{padding:16px}
.workspace-head{padding:0 16px}
.controls{gap:6px}
h1{font-size:25px}
</style>
</head>
<body>
<header class="topbar">
<div class="brand">
<span class="mark">↗</span>flowpilot</div>
<span class="divider">
</span>
<span class="crumb">Test workspace</span>
<span class="spacer">
</span>
<span class="local">Local session</span>
</header>
<main class="shell">
<div class="heading">
<div>
<p class="eyebrow">Test workspace</p>
<h1 id="title">
</h1>
<p class="subtitle">Author your test, then watch it come to life.</p>
</div>
<div class="controls">
<button id="start" class="btn primary">▶ &nbsp;Start test</button>
<button id="pause" class="btn" hidden>Pause after step</button>
<button id="resume" class="btn primary" hidden>Resume</button>
<button id="stop" class="btn" hidden>Stop</button>
<button id="rerun" class="btn primary" hidden>↻ &nbsp;Run again</button>
</div>
</div>
<div class="layout">
<aside class="card">
<div class="plan-head">
<div class="row">
<h2>Test plan</h2>
<span id="count" class="count">0 steps</span>
</div>
<p class="muted">Your steps and checks, in order.</p>
<div class="progress" role="progressbar" aria-label="Test progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
<span id="progress">
</span>
</div>
</div>
<div class="plan-body">
<ol id="plan">
</ol>
<p id="empty-plan" class="empty-plan">Preparing your test plan…</p>
</div>
<div class="plan-footer">
<button id="clarify" class="text-button">✧ &nbsp;Clarify an assertion</button>
</div>
</aside>
<section class="card workspace">
<div class="workspace-head">
<div class="tabs" role="tablist" aria-label="Workspace">
<button id="live-tab" class="tab active" role="tab" aria-selected="true">Live view</button>
<button id="edit" class="tab" role="tab" aria-selected="false">Markdown</button>
</div>
<span id="status" class="badge">Connecting…</span>
</div>
<div class="workspace-body">
<div id="live-panel">
<div class="context">
<div>
<h2 id="current">Waiting for browser</h2>
<p class="muted" id="hint">Your application will appear here when it’s ready.</p>
</div>
</div>
<div class="screen" id="screen">
<div class="screen-empty">
<strong>Waiting for the application</strong>The live browser will appear here.</div>
<img id="video" alt="Live application under test" tabindex="0">
</div>
</div>
<div class="editor" id="editor">
<div class="context">
<div>
<h2>Test Markdown</h2>
<p class="muted">Edit the source of your test. Changes apply on the next run.</p>
</div>
</div>
<textarea id="source" aria-label="Flow Markdown" spellcheck="false">
</textarea>
<div class="editor-actions">
<span class="muted">Review your changes before saving.</span>
<button id="save" class="btn primary">Save Markdown</button>
</div>
</div>
</div>
<div class="clarification" id="clarification">
<div class="row">
<h2>Clarify an assertion</h2>
<button id="close-clarify" class="text-button">Close</button>
</div>
<p class="muted">Select a step or enter an assertion, then describe what you mean. Your text is sent to the configured model.</p>
<label>Existing assertion<textarea id="claim">
</textarea>
</label>
<label>What should it mean?<textarea id="meaning">
</textarea>
</label>
<button id="suggest" class="btn">Suggest wording</button>
<label>Suggested assertion<textarea id="proposal">
</textarea>
</label>
<button id="insert" class="btn">Put suggestion in Markdown</button>
</div>
<p id="message" class="notice" role="status">
</p>
<div class="lower">
<details>
<summary>Run logs</summary>
<pre id="logs" aria-label="Run logs">
</pre>
</details>
<span id="report">
</span>
</div>
</section>
</div>
</main>
<script>
const title = "__TEMPLATE_VALUE__";
document.querySelector("#title").textContent = title;
const $ = (s) => document.querySelector(s);
let paused = false,
  revision = "",
  queue = Promise.resolve(),
  lastCheck = "",
  selectedId = "";
const send = (payload) => {
  const task = queue.then(async () => {
    try {
      const r = await fetch("command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!r.ok) {
        $("#message").textContent = await r.text();
        return null;
      }
      return r.json();
    } catch {
      $("#message").textContent = "Connection lost. Please try again.";
      return null;
    }
  });
  queue = task.then(
    () => {},
    () => {},
  );
  return task;
};
const events = new EventSource("events");
events.addEventListener("frame", (e) => {
  $("#video").src = "data:image/jpeg;base64," + e.data;
  $("#screen").classList.add("has-frame");
});
events.onmessage = (e) => {
  const s = JSON.parse(e.data);
  paused = s.status === "paused";
  const done = ["passed", "failed", "stopped"].includes(s.status);
  $("#status").textContent =
    s.status === "starting" ? (s.ready ? "Ready" : "Preparing") : s.status;
  $("#status").className = "badge " + s.status;
  $("#current").textContent =
    s.current ||
    (s.status === "starting"
      ? "Ready when you are"
      : s.status === "passed"
        ? "Test completed"
        : s.status === "failed"
          ? "Test needs attention"
          : s.status === "stopped"
            ? "Test stopped"
            : "Preparing your test");
  $("#message").textContent = s.message;
  $("#logs").textContent = s.logs.join("\\n");
  $("#start").hidden = s.status !== "starting" || done;
  $("#start").disabled = !s.ready;
  $("#resume").hidden = !paused;
  $("#pause").hidden = paused || s.status === "starting" || done;
  $("#pause").disabled = ["pause requested", "stopping"].includes(s.status);
  $("#stop").hidden = done;
  $("#stop").disabled = s.status === "stopping";
  $("#rerun").hidden = !done;
  $("#screen").classList.toggle("paused", paused);
  $("#hint").textContent = paused
    ? "Manual control is active. Click the page, then type or scroll."
    : s.status === "starting"
      ? "Review the plan, then start your test."
      : "Follow the application as your test runs.";
  const roots = s.plan.filter((item) => !item.parentId);
  const complete = roots.filter((item) =>
    ["passed", "failed", "skipped"].includes(item.status),
  ).length;
  const percent = roots.length
    ? Math.round((complete / roots.length) * 100)
    : 0;
  $("#count").textContent = complete + " / " + roots.length + " complete";
  $("#progress").style.width = percent + "%";
  $(".progress").setAttribute("aria-valuenow", String(percent));
  $("#empty-plan").hidden = roots.length > 0;
  const renderStep = (item, index) => {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.className =
      "step " + item.status + (selectedId === item.id ? " selected" : "");
    const dot = document.createElement("span");
    dot.className = "dot";
    dot.textContent =
      item.status === "passed"
        ? "✓"
        : item.status === "failed"
          ? "!"
          : item.status === "running"
            ? "•"
            : String(index + 1);
    const copy = document.createElement("span");
    copy.className = "step-copy";
    const label = document.createElement("span");
    label.className = "step-label";
    label.textContent =
      ({ step: "Step", action: "Action", check: "Check", skill: "Skill" }[
        item.kind
      ] || "Step") +
      " · " +
      item.status;
    const text = document.createElement("span");
    text.className = "step-text";
    text.textContent = item.text;
    copy.append(label, text);
    if (item.detail) {
      const detail = document.createElement("span");
      detail.className = "step-detail";
      detail.textContent = item.detail;
      copy.append(detail);
    }
    button.append(dot, copy);
    button.onclick = () => {
      lastCheck = item.text;
      selectedId = item.id;
      $("#claim").value = item.text;
      document
        .querySelectorAll(".step.selected")
        .forEach((el) => el.classList.remove("selected"));
      button.classList.add("selected");
    };
    li.append(button);
    if (item.actions.length) {
      const list = document.createElement("ul");
      list.className = "actions";
      for (const action of item.actions) {
        const entry = document.createElement("li");
        entry.textContent = action;
        list.append(entry);
      }
      li.append(list);
    }
    const children = s.plan.filter((child) => child.parentId === item.id);
    if (children.length) {
      const list = document.createElement("ol");
      list.append(...children.map(renderStep));
      li.append(list);
    }
    return li;
  };
  $("#plan").replaceChildren(...roots.map(renderStep));
  $("#report").replaceChildren();
  if (s.report) {
    const a = document.createElement("a");
    a.href = s.report;
    a.target = "_blank";
    a.textContent = "Open saved report ↗";
    $("#report").append(a);
  }
};
$("#start").onclick = () => send({ type: "start" });
$("#pause").onclick = () => send({ type: "pause" });
$("#resume").onclick = () => send({ type: "resume" });
$("#stop").onclick = () => send({ type: "stop" });
$("#rerun").onclick = () => send({ type: "rerun" });
const video = $("#video");
video.onclick = (e) => {
  if (!paused) return;
  const r = video.getBoundingClientRect();
  video.focus();
  send({
    type: "click",
    x: (e.clientX - r.left) / r.width,
    y: (e.clientY - r.top) / r.height,
  });
};
video.onkeydown = (e) => {
  if (!paused) return;
  e.preventDefault();
  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey)
    send({ type: "text", text: e.key });
  else if (
    [
      "Enter",
      "Backspace",
      "Tab",
      "Escape",
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "Delete",
    ].includes(e.key)
  )
    send({ type: "key", key: e.key });
};
video.onwheel = (e) => {
  if (paused) {
    e.preventDefault();
    send({ type: "scroll", delta: Math.max(-1200, Math.min(1200, e.deltaY)) });
  }
};
const showTab = (editing) => {
  $("#live-panel").hidden = editing;
  $("#editor").classList.toggle("open", editing);
  $("#edit").classList.toggle("active", editing);
  $("#live-tab").classList.toggle("active", !editing);
  $("#edit").setAttribute("aria-selected", String(editing));
  $("#live-tab").setAttribute("aria-selected", String(!editing));
};
const edit = async () => {
  if (!revision) {
    try {
      const r = await fetch("source");
      if (!r.ok) throw new Error();
      const d = await r.json();
      $("#source").value = d.content;
      revision = d.revision;
    } catch {
      $("#message").textContent = "Could not load the Markdown source.";
      return;
    }
  }
  showTab(true);
};
$("#edit").onclick = edit;
$("#live-tab").onclick = () => showTab(false);
$("#save").onclick = async () => {
  const result = await send({
    type: "save",
    content: $("#source").value,
    revision,
  });
  if (result) revision = result.revision;
};
$("#clarify").onclick = () => {
  $("#claim").value = lastCheck;
  $("#clarification").classList.add("open");
  $("#claim").focus();
};
$("#close-clarify").onclick = () =>
  $("#clarification").classList.remove("open");
$("#suggest").onclick = async () => {
  const result = await send({
    type: "suggest",
    claim: $("#claim").value,
    clarification: $("#meaning").value,
  });
  if (result) $("#proposal").value = result.assertion;
};
$("#insert").onclick = async () => {
  if (!revision) await edit();
  if (!revision) return;
  const before = $("#claim").value,
    after = $("#proposal").value,
    content = $("#source").value;
  if (!before || !after || content.split(before).length !== 2) {
    $("#message").textContent =
      "The original assertion must appear exactly once in the Markdown.";
    return;
  }
  $("#source").value = content.replace(before, after);
  showTab(true);
  $("#message").textContent =
    "Suggestion inserted in editor only. Review it before saving.";
};
</script></body></html>`;
  }
}
