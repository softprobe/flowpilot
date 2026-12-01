import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export type RunEvent = {
  source: string;
  line: number;
  text: string;
  kind: 'action' | 'check' | 'skill' | 'run';
  status: 'passed' | 'failed';
  detail?: string;
  screenshot?: string;
};

/** A local, source-aligned report. Screenshots may contain sensitive UI data. */
export class RunViewer {
  readonly file: string;
  private readonly events: RunEvent[] = [];
  private status: 'running' | 'passed' | 'failed' = 'running';
  constructor(
    private readonly directory: string,
    private readonly title: string,
    private readonly tracePath: string,
  ) {
    this.file = path.join(directory, 'index.html');
  }
  async start() {
    await mkdir(this.directory, { recursive: true });
    await this.write();
  }
  async add(event: RunEvent, screenshot: (file: string) => Promise<unknown>) {
    const filename = `screen-${this.events.length + 1}.png`;
    try {
      await screenshot(path.join(this.directory, filename));
      event.screenshot = filename;
    } catch {
      // The report remains useful if a browser closed before a screenshot.
    }
    this.events.push(event);
    await this.write();
  }
  async finish(status: 'passed' | 'failed') {
    this.status = status;
    await this.write();
  }
  private async write() {
    const data = JSON.stringify({
      title: this.title,
      status: this.status,
      events: this.events,
      tracePath: this.tracePath,
    }).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>FlowPilot run</title><style>
:root{font:15px system-ui,sans-serif;color:#18212e;background:#f4f6f8}
body{margin:0}
header{padding:18px 24px;background:#fff;border-bottom:1px solid #dce1e7}
h1{font-size:20px;margin:0 0 5px}
header p{margin:4px 0;color:#596575}
main{display:grid;grid-template-columns:minmax(280px,380px) 1fr;min-height:80vh}
nav{padding:16px;border-right:1px solid #dce1e7}
button{display:block;width:100%;text-align:left;background:white;border:1px solid #dce1e7;border-radius:8px;padding:12px;margin-bottom:8px;cursor:pointer}
button[aria-current=true]{border-color:#3867d6;background:#eef4ff}
button small{display:block;color:#596575;margin-top:5px}
section{padding:20px;min-width:0}
section p{line-height:1.45}
img{display:block;width:100%;height:auto;border:1px solid #dce1e7;background:white}
code{overflow-wrap:anywhere}
pre{white-space:pre-wrap;overflow-wrap:anywhere;background:white;padding:12px;border-radius:8px}
.failed{color:#ad2633}
.passed{color:#167546}
@media(max-width:750px){main{display:block}
nav{border-right:0}
</style></head><body><header><h1 id="title"></h1><p id="status"></p><p>Screenshots and traces can contain sensitive data.</p></header><main><nav aria-label="Test steps" id="steps"></nav><section id="detail"><p>Select a step to inspect its UI.</p></section></main><script>
const data = "__TEMPLATE_VALUE__";
const title = document.getElementById("title"),
  status = document.getElementById("status"),
  steps = document.getElementById("steps"),
  detail = document.getElementById("detail");
title.textContent = data.title;
status.textContent =
  "Run " + data.status + " · " + data.events.length + " recorded steps";

function element(tag, text) {
  const x = document.createElement(tag);
  if (text !== undefined) x.textContent = text;
  return x;
}

function select(i) {
  location.hash = "step-" + i;
  const event = data.events[i];
  for (const [j, b] of [...steps.children].entries())
    b.setAttribute("aria-current", String(j === i));
  detail.replaceChildren();
  detail.append(
    element("h2", event.text),
    element(
      "p",
      event.source +
        ":" +
        event.line +
        " · " +
        event.kind +
        " · " +
        event.status,
    ),
  );
  if (event.kind === "check")
    detail.append(
      element("p", "Model-assisted check against the UI at this step."),
    );
  if (event.detail) detail.append(element("pre", event.detail));
  if (event.screenshot) {
    const img = element("img");
    img.src = event.screenshot;
    img.alt = "Application UI when this step finished";
    detail.append(img);
  } else detail.append(element("p", "Screenshot unavailable for this step."));
  detail.append(element("p", "Full trace: " + data.tracePath));
}
data.events.forEach((event, i) => {
  const b = element("button");
  b.append(
    element("span", (event.status === "passed" ? "✓ " : "✗ ") + event.text),
    element("small", event.source + ":" + event.line + " · " + event.kind),
  );
  b.className = event.status;
  b.onclick = () => select(i);
  steps.append(b);
});
const requested = Number(location.hash.replace("#step-", ""));
if (data.events.length)
  select(
    Number.isInteger(requested) &&
      requested >= 0 &&
      requested < data.events.length
      ? requested
      : data.events.length - 1,
  );
else detail.firstElementChild.textContent = "Waiting for the first step.";
if (data.status === "running") setTimeout(() => location.reload(), 3000);
</script></body></html>`;
    const temporary = path.join(this.directory, 'index.tmp');
    await writeFile(temporary, html);
    await rename(temporary, this.file);
  }
}
