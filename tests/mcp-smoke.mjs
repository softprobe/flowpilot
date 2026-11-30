import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const dir = await mkdtemp(path.join(tmpdir(), 'flowpilot-mcp-'));
const cli = path.resolve('dist/cli.js');
try {
 execFileSync(process.execPath,[cli,'init'],{cwd:dir});
 const client=new Client({name:'smoke',version:'1.0'});
 const transport=new StdioClientTransport({command:process.execPath,args:[cli,'mcp'],cwd:dir,stderr:'pipe'});
 await client.connect(transport);
 const tools=await client.listTools();
 const names=tools.tools.map(t=>t.name);
 for(const name of ['flowpilot_get_catalog','flowpilot_validate','flowpilot_run','flowpilot_diff_lock','flowpilot_inspect_screen'])if(!names.includes(name))throw Error(`Missing ${name}`);
 const validation=await client.callTool({name:'flowpilot_validate',arguments:{}});
 if(validation.isError)throw Error(JSON.stringify(validation));
 await client.close();
 process.stdout.write(`MCP connected and validated starter workspace. ${names.length} tools available.\n`);
} finally {await rm(dir,{recursive:true,force:true});}
