import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { relay } from './relay.mjs';

const env = process.env;
const children = [];
let local;
if (!env.SEMTOS_RELAY) {
  env.SEMTOS_KEY = randomUUID();
  env.SEMTOS_RELAY = 'http://127.0.0.1:8787';
  local = relay(env.SEMTOS_KEY);
  local.listen(8787);
  const beacon = spawn('dns-sd',['-R','SEMTOS','_semtos._tcp','local','8787']);
  beacon.on('error',()=>console.warn('Advertise _semtos._tcp port 8787 with your local mDNS service.'));
  children.push(beacon);
} else if (!env.SEMTOS_KEY || !env.SEMTOS_RELAY.startsWith('https://')) {
  throw Error('Supply an HTTPS relay origin and SEMTOS_KEY');
}
const args=process.argv.slice(2);
if (!args.some(arg=>arg==='-H'||arg.startsWith('--hostname'))) args.push('--hostname','127.0.0.1');
const next = spawn(process.execPath,['node_modules/next/dist/bin/next',...args],{stdio:'inherit'});
function stop(code) {
  for (const child of children) child.kill();
  local?.close();
  local?.closeAllConnections();
  process.exit(code ?? 0);
}
next.on('exit',stop);
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>next.kill(signal));
