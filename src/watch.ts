import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright';
import { z } from 'zod';
import { openai } from '@ai-sdk/openai';
import { generateText, Output } from 'ai';
import { FlowError } from './model.js';

const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('pause') }), z.object({ type: z.literal('resume') }),
  z.object({ type: z.literal('stop') }),
  z.object({ type: z.literal('start') }),
  z.object({ type: z.literal('rerun') }),
  z.object({ type: z.literal('suggest'), claim: z.string().min(1).max(4000), clarification: z.string().min(1).max(4000) }),
  z.object({ type: z.literal('click'), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
  z.object({ type: z.literal('key'), key: z.string().min(1).max(40) }),
  z.object({ type: z.literal('text'), text: z.string().max(4096) }),
  z.object({ type: z.literal('scroll'), delta: z.number().min(-1200).max(1200) }),
  z.object({ type: z.literal('save'), content: z.string().max(100000), revision: z.string() }),
]);
type Item = { text: string; status: 'running' | 'passed' | 'failed'; detail?: string };
type StepKind = 'step' | 'action' | 'check' | 'skill';
type PlannedItem = { id: string; parentId?: string; text: string; section: string; kind: StepKind; status: 'pending' | 'running' | 'passed' | 'failed' | 'skipped'; actions: string[]; detail?: string };
type PlanInput = Pick<PlannedItem, 'id' | 'text' | 'section'> & Partial<Pick<PlannedItem, 'parentId' | 'kind'>>;
const hash = (content: string) => createHash('sha256').update(content).digest('hex');

export class Watch {
  private readonly token = randomBytes(24).toString('hex');
  private controller = new AbortController();
  get signal() { return this.controller.signal; }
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
  private state: { status: string; current: string; items: Item[]; plan: PlannedItem[]; ready: boolean; message: string; logs: string[]; report?: string } = { status: 'starting', current: '', items: [], plan: [], ready: false, message: '', logs: [] };
  private readonly server = createServer((req, res) => { void this.handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); }); });
  private redact = (value: string) => value;
  constructor(private readonly source: string, private readonly title: string, private readonly model: string) {}
  setRedactor(redact: (value: string) => string) { this.redact = redact; }
  setRerun(rerun: () => Promise<void>) { this.rerun = rerun; }
  async start(): Promise<string> {
    await new Promise<void>((resolve, reject) => { this.server.once('error', reject); this.server.listen(0, '127.0.0.1', resolve); });
    const addr = this.server.address();
    if (!addr || typeof addr === 'string') throw new Error('Watch server failed to bind');
    this.origin = `http://127.0.0.1:${addr.port}`;
    return `${this.origin}/${this.token}/`;
  }
  async close() {
    for (const client of this.clients) client.end();
    await new Promise<void>((resolve, reject) => this.server.close(error => error ? reject(error) : resolve()));
  }
  async waitForViewer() { if (!this.connected) await new Promise<void>(resolve => { this.viewerConnected = resolve; }); }
  async waitForStart() { if (!this.startRequested && !this.signal.aborted) await new Promise<void>(resolve => { this.started = resolve; }); if (this.signal.aborted) throw new Error('Run stopped'); }
  async attach(page: Page) {
    this.page = page;
    await page.screencast.start({ size: page.viewportSize() ?? { width: 1280, height: 720 }, onFrame: frame => {
      this.latest = frame.data;
      const event = `event: frame\ndata: ${frame.data.toString('base64')}\n\n`;
      for (const res of this.clients) if (!res.writableNeedDrain) res.write(event);
    }});
  }
  emit() { const data = `data: ${JSON.stringify(this.state)}\n\n`; for (const res of this.clients) res.write(data); }
  plan(items: PlanInput[], ready = true) { this.state.plan = items.map(item => ({ ...item, kind: item.kind ?? (['expected outcome', 'postconditions'].includes(item.section) ? 'check' : 'step'), status: 'pending', actions: [] })); this.state.ready = ready; this.emit(); }
  async boundary(text: string, id?: string, parentId?: string, kind: StepKind = 'step', section = 'steps') {
    if (this.signal.aborted) throw new Error('Run stopped');
    this.state.current = text;
    let item = this.state.plan.find(item => item.id === id);
    if (!item && id && parentId) { item = { id, parentId, text, section, kind, status: 'pending', actions: [] }; this.state.plan.push(item); }
    if (item) { item.status = 'running'; item.kind = kind; }
    if (this.pauseRequested) {
      this.paused = true; this.state.status = 'paused'; this.emit();
      await new Promise<void>(resolve => { this.resumed = resolve; });
      if (this.signal.aborted) throw new Error('Run stopped');
    }
    this.state.status = 'running'; this.emit();
  }
  action(detail: string, id?: string) { this.state.message = detail; const planned = this.state.plan.find(item => item.id === id); if (planned) planned.actions.push(detail); this.emit(); }
  add(item: Item, id?: string) { this.state.items.push(item); const planned = this.state.plan.find(entry => entry.id === id); if (planned && item.status !== 'running') { planned.status = item.status; planned.detail = item.detail; } this.state.message = ''; this.emit(); }
  log(message: string) { this.state.logs.push(this.redact(message).trimEnd()); this.emit(); }
  fail(error: unknown) {
    const message = this.redact(error instanceof FlowError ? `${error.code}: ${error.message}` : `ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.stderr.write(`${message}\n`);
    this.state.message = message;
    this.log(message);
    this.done(this.signal.aborted ? 'stopped' : 'failed');
  }
  done(status: 'passed' | 'failed' | 'stopped', report?: string) {
    this.state.status = status; this.state.current = '';
    if (status !== 'passed') for (const item of this.state.plan) { if (item.status === 'running') item.status = status === 'failed' ? 'failed' : 'skipped'; else if (item.status === 'pending') item.status = 'skipped'; }
    if (report) { const id = path.basename(path.dirname(report)); this.reports.set(id, path.dirname(report)); this.state.report = `report/${id}/index.html`; }
    this.emit();
  }
  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', this.origin);
    const base = `/${this.token}`;
    if (req.method === 'GET' && url.pathname === base) { res.writeHead(308, { Location: `${base}/${url.search}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); res.end(); return; }
    if (!url.pathname.startsWith(`${base}/`)) { res.writeHead(404); res.end(); return; }
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'GET' && url.pathname === `${base}/`) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' }); res.end(this.html()); return; }
    if (req.method === 'GET' && url.pathname === `${base}/events`) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' }); this.clients.add(res); res.write(`data: ${JSON.stringify(this.state)}\n\n`); req.on('close', () => this.clients.delete(res));
      if (this.latest) res.write(`event: frame\ndata: ${this.latest.toString('base64')}\n\n`);
      this.connected = true; this.viewerConnected?.(); return;
    }
    if (req.method === 'GET' && url.pathname === `${base}/source`) {
      const content = await readFile(this.source, 'utf8'); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ content, revision: hash(content) })); return;
    }
    if (req.method === 'GET' && url.pathname.startsWith(`${base}/report/`)) {
      const [id, name, extra] = url.pathname.slice(`${base}/report/`.length).split('/');
      const directory = id ? this.reports.get(id) : undefined;
      if (!directory || extra || !name || (name !== 'index.html' && !/^screen-\d+\.png$/.test(name))) { res.writeHead(404); res.end(); return; }
      const content = await readFile(path.join(directory, name));
      res.writeHead(200, { 'Content-Type': name.endsWith('.png') ? 'image/png' : 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' }); res.end(content); return;
    }
    if (req.method !== 'POST' || url.pathname !== `${base}/command` || req.headers.origin !== this.origin) { res.writeHead(403); res.end(); return; }
    let body = ''; for await (const part of req) { body += String(part); if (body.length > 120000) { res.writeHead(413); res.end(); return; } }
    const parsed = commandSchema.safeParse(JSON.parse(body));
    if (!parsed.success) { res.writeHead(400); res.end(); return; }
    const cmd = parsed.data;
    if (cmd.type === 'pause') { this.pauseRequested = true; this.state.status = 'pause requested'; this.emit(); }
    else if (cmd.type === 'resume') { this.pauseRequested = false; this.paused = false; this.resumed?.(); this.resumed = undefined; this.state.status = 'running'; this.emit(); }
    else if (cmd.type === 'start') { if (this.startRequested || this.signal.aborted || this.state.status !== 'starting' || !this.state.ready) { res.writeHead(409); res.end('The test plan is not ready or the run has already started.'); return; } this.startRequested = true; this.started?.(); this.started = undefined; this.state.status = 'running'; this.emit(); }
    else if (cmd.type === 'stop') { this.controller.abort(); this.started?.(); this.started = undefined; this.resumed?.(); this.resumed = undefined; this.state.status = 'stopping'; this.emit(); }
    else if (cmd.type === 'rerun') {
      if (!this.rerun || !['passed', 'failed', 'stopped'].includes(this.state.status)) { res.writeHead(409); res.end('Wait for the current run to finish.'); return; }
      this.controller = new AbortController(); this.pauseRequested = false; this.paused = false; this.startRequested = true;
      this.state = { status: 'starting', current: '', items: [], ready: false, plan: this.state.plan.filter(item => !item.parentId).map(item => ({ ...item, status: 'pending', kind: item.section === 'expected outcome' ? 'check' : 'step', actions: [], detail: undefined })), message: 'Starting a new run from the saved Markdown.', logs: [] }; this.emit();
      void this.rerun().catch(error => this.fail(error));
    }
    else if (cmd.type === 'suggest') {
      const recent = this.state.items.filter(item => item.status === 'failed').slice(-1);
      try {
        const output = await generateText({ model: openai(this.model), output: Output.object({ schema: z.object({ assertion: z.string() }) }), providerOptions: { openai: { strictJsonSchema: false } }, prompt: this.redact(`Rewrite this one test assertion to express the user's clarification. Return only the proposed assertion, without changing its meaning or inventing page details. If the clarification is unclear, say so in the assertion.\nOriginal assertion: ${cmd.claim}\nUser clarification: ${cmd.clarification}\nRecent failure: ${JSON.stringify(recent)}`) });
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ assertion: this.redact(output.output.assertion) })); return;
      } catch (error) { res.writeHead(502); res.end(`Could not suggest wording: ${this.redact(error instanceof Error ? error.message : String(error))}`); return; }
    }
    else if (cmd.type === 'save') {
      const current = await readFile(this.source, 'utf8');
      if (hash(current) !== cmd.revision) { res.writeHead(409); res.end('File changed since it was opened. Reload before saving.'); return; }
      await writeFile(this.source, cmd.content); this.state.message = 'Markdown saved. Changes apply on the next run.'; this.emit();
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ revision: hash(cmd.content) })); return;
    } else {
      if (!this.paused || !this.page) { res.writeHead(409); res.end('Pause at a step boundary before controlling the page.'); return; }
      if (cmd.type === 'click') { const size = this.page.viewportSize(); if (!size) throw new Error('No viewport'); await this.page.mouse.click(cmd.x * size.width, cmd.y * size.height); }
      else if (cmd.type === 'key') await this.page.keyboard.press(cmd.key);
      else if (cmd.type === 'text') await this.page.keyboard.insertText(cmd.text);
      else if (cmd.type === 'scroll') await this.page.mouse.wheel(0, cmd.delta);
      this.state.message = 'Page changed manually. Resume re-observes the UI; rerun from the start if prior steps are no longer valid.'; this.emit();
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}');
  }
  private html() {
    const title = JSON.stringify(this.title).replace(/</g, '\\u003c');
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>FlowPilot watch</title><style>
*{box-sizing:border-box}body{margin:0;font:14px system-ui;color:#182637;background:#eff2f6}header{padding:14px 22px;background:#fff;border-bottom:1px solid #d9e1e9;display:flex;align-items:center;gap:12px}h1{font-size:18px;margin:0;flex:1}button{border:1px solid #cbd5e1;border-radius:6px;background:#fff;padding:8px 11px;cursor:pointer}button.primary{color:#fff;background:#2454bb;border-color:#2454bb}button:disabled{opacity:.5;cursor:not-allowed}main{display:grid;grid-template-columns:minmax(280px,350px) 1fr;height:calc(100vh - 60px)}aside{padding:18px;overflow:auto;background:white;border-right:1px solid #d9e1e9}aside h2{font-size:15px;margin:18px 0 10px}.status{font-size:12px;color:#456}ol{padding-left:20px}li{padding:6px 0;line-height:1.4}li button{width:100%;text-align:left;overflow-wrap:anywhere}#plan{padding-left:22px}#plan ol{padding-left:22px}#plan li>button{border-left:4px solid #94a3b8;background:#f8fafc;color:#334155}#plan li.running>button{border-left-color:#2563eb;background:#eff6ff;color:#1e40af}#plan li.passed>button{border-left-color:#15803d;background:#f0fdf4;color:#166534}#plan li.failed>button{border-left-color:#dc2626;background:#fef2f2;color:#991b1b}#plan li.skipped>button{border-left-color:#9ca3af;background:#f3f4f6;color:#6b7280}#plan .actions{padding:4px 0 0 20px;color:#475569;font-size:12px;overflow-wrap:anywhere}#plan .actions li{padding:3px 0}.legend{font-size:12px;color:#526172}.current{padding:10px;background:#edf4ff;border-radius:6px;line-height:1.4}section{padding:16px;min-width:0;overflow:auto}.hint{margin:0 0 10px;color:#526172}.screen{background:#17202b;border-radius:9px;overflow:hidden;display:flex;align-items:center;justify-content:center;min-height:300px}.screen img{width:100%;height:auto;display:block;outline:none}.editor{display:none;margin-top:12px}.editor.open{display:block}textarea{width:100%;height:45vh;font:13px ui-monospace,monospace}#clarification textarea{height:70px}#message{white-space:pre-wrap;color:#7b4d10}a{color:#2454bb}#logs{white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto;background:#f2f5f8;padding:10px;font:12px ui-monospace,monospace}@media(max-width:800px){main{display:block;height:auto}aside{border-right:0}.screen{min-height:200px}}
</style></head><body><header><h1 id="title"></h1><span id="status" class="status">Connecting…</span><button id="start" class="primary">Start test</button><button id="pause">Pause after step</button><button id="resume" class="primary" disabled>Resume</button><button id="stop">Stop</button><button id="rerun" disabled>Rerun</button></header><main><aside><div class="current" id="current">Waiting for browser…</div><p id="message"></p><h2>Test plan and activity</h2><p class="status">Click a step to clarify it. Actions appear underneath their step.</p><p class="legend"><span style="color:#475569">● Pending</span> · <span style="color:#1d4ed8">● Running</span> · <span style="color:#15803d">● Passed</span> · <span style="color:#b91c1c">● Failed</span> · <span style="color:#6b7280">● Skipped</span></p><ol id="plan"></ol><button id="edit">Edit Markdown</button> <button id="clarify">Clarify assertion</button><div class="editor" id="clarification"><p>Describe what the assertion should mean. The text is sent to the configured model; review its suggestion.</p><label>Existing assertion<textarea id="claim"></textarea></label><label>Clarification<textarea id="meaning"></textarea></label><button id="suggest">Suggest wording</button><label>Proposed assertion<textarea id="proposal"></textarea></label><button id="insert">Put suggestion in editor</button></div><div class="editor" id="editor"><p>Changes apply on the next run. Review before saving.</p><textarea id="source" aria-label="Flow Markdown"></textarea><button id="save">Save Markdown</button></div><p id="report"></p><details open><summary>Run logs</summary><pre id="logs" aria-label="Run logs"></pre></details></aside><section><p class="hint" id="hint">Live Playwright page. Pause after a step to control it.</p><div class="screen"><img id="video" alt="Live application under test" tabindex="0"></div></section></main><script>
const title=${title};document.querySelector('#title').textContent=title;const $=s=>document.querySelector(s);let paused=false,revision='',queue=Promise.resolve(),lastCheck='';const send=payload=>{const task=queue.then(async()=>{const r=await fetch('command',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});if(!r.ok){$('#message').textContent=await r.text();return null}return r.json()});queue=task.then(()=>{},()=>{});return task};
const events=new EventSource('events');events.addEventListener('frame',e=>{$('#video').src='data:image/jpeg;base64,'+e.data});events.onmessage=e=>{const s=JSON.parse(e.data);paused=s.status==='paused';$('#status').textContent=s.status;$('#current').textContent=s.current||'Run '+s.status;$('#message').textContent=s.message;$('#logs').textContent=s.logs.join('\\n');$('#start').disabled=s.status!=='starting'||!s.ready;$('#resume').disabled=!paused;$('#pause').disabled=paused||['starting','passed','failed','stopped','pause requested','stopping'].includes(s.status);$('#stop').disabled=['passed','failed','stopped','stopping'].includes(s.status);$('#rerun').disabled=!['passed','failed','stopped'].includes(s.status);$('#hint').textContent=paused?'Manual control is active. Click the page, then type or scroll.':'Live Playwright page. Pause after a step to control it.';const renderStep=item=>{const li=document.createElement('li');li.className=item.status;const button=document.createElement('button');const kindLabel={step:'Step',action:'Action',check:'Model-assisted check',skill:'Skill'}[item.kind];button.textContent=item.status+' · '+kindLabel+' · '+item.text+(item.detail?' · '+item.detail:'');button.onclick=()=>{lastCheck=item.text};li.append(button);if(item.actions.length){const list=document.createElement('ul');list.className='actions';for(const action of item.actions){const entry=document.createElement('li');entry.textContent=action;list.append(entry)}li.append(list)}const children=s.plan.filter(child=>child.parentId===item.id);if(children.length){const list=document.createElement('ol');list.append(...children.map(renderStep));li.append(list)}return li};$('#plan').replaceChildren(...s.plan.filter(item=>!item.parentId).map(renderStep));$('#report').replaceChildren();if(s.report){const a=document.createElement('a');a.href=s.report;a.target='_blank';a.textContent='Open saved report';$('#report').append(a)}};
$('#start').onclick=()=>send({type:'start'});$('#pause').onclick=()=>send({type:'pause'});$('#resume').onclick=()=>send({type:'resume'});$('#stop').onclick=()=>send({type:'stop'});$('#rerun').onclick=()=>send({type:'rerun'});const video=$('#video');video.onclick=e=>{if(!paused)return;const r=video.getBoundingClientRect();video.focus();send({type:'click',x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height})};video.onkeydown=e=>{if(!paused)return;e.preventDefault();if(e.key.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey)send({type:'text',text:e.key});else if(['Enter','Backspace','Tab','Escape','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Delete'].includes(e.key))send({type:'key',key:e.key})};video.onwheel=e=>{if(paused){e.preventDefault();send({type:'scroll',delta:Math.max(-1200,Math.min(1200,e.deltaY))})}};
const edit=async()=>{const r=await fetch('source');const d=await r.json();$('#source').value=d.content;revision=d.revision;$('#editor').classList.add('open')};$('#edit').onclick=edit;$('#save').onclick=async()=>{const result=await send({type:'save',content:$('#source').value,revision});if(result)revision=result.revision};$('#clarify').onclick=()=>{$('#claim').value=lastCheck;$('#clarification').classList.add('open')};$('#suggest').onclick=async()=>{const result=await send({type:'suggest',claim:$('#claim').value,clarification:$('#meaning').value});if(result)$('#proposal').value=result.assertion};$('#insert').onclick=async()=>{if(!revision)await edit();const before=$('#claim').value,after=$('#proposal').value,content=$('#source').value;if(!before||!after||content.split(before).length!==2){$('#message').textContent='The original assertion must appear exactly once in the Markdown.';return}$('#source').value=content.replace(before,after);$('#message').textContent='Suggestion inserted in editor only. Review it before saving.'};
</script></body></html>`;
  }
}
