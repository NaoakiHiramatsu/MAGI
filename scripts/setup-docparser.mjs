// One-shot setup for magi-docparser (document reference).
//   npm run setup:docparser          (add -- --dry-run to only print the steps)
// Idempotent. Steps:
//   1. create the INTERNAL docker network magi_doc_net (no route to the internet)
//   2. connect the n8n container to it (no restart)
//   3. docker compose -f docker-compose.docparser.yml up -d --build
//   4. check that n8n reaches http://magi-docparser:8000/healthz
//   5. check that magi-docparser itself cannot reach the internet
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const NETWORK = 'magi_doc_net';
const COMPOSE = 'docker-compose.docparser.yml';
const DRY = process.argv.includes('--dry-run');

const log = (s) => console.log(`[setup-docparser] ${s}`);
const fail = (s) => {
  console.error(`[setup-docparser] ERROR: ${s}`);
  process.exit(1);
};

function docker(args, { allowFail = false, mutate = false, show = false } = {}) {
  if (DRY && mutate) {
    log(`(dry-run) docker ${args.join(' ')}`);
    return { ok: true, out: '' };
  }
  const r = spawnSync('docker', args, { encoding: 'utf8' });
  if (r.error) fail(`docker not found (${r.error.message}). Is Docker Desktop running?`);
  const ok = r.status === 0;
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
  if (!ok && !allowFail) fail(`docker ${args.join(' ')}\n${out}`);
  if (show && out) console.log(out);
  return { ok, out };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function envValue(key) {
  try {
    return (fs.readFileSync('.env', 'utf8').match(new RegExp(`^${key}=(.*)$`, 'm')) || [])[1]?.trim() || '';
  } catch {
    return '';
  }
}

docker(['version', '--format', '{{.Server.Version}}']);
let n8n = envValue('N8N_CONTAINER');
if (!n8n) {
  const ps = docker(['ps', '--format', '{{.Names}}\t{{.Image}}']).out;
  const hit = ps.split('\n').map((l) => l.split('\t')).find(([, image]) => /(^|\/)n8n(:|$)/.test(image || ''));
  if (!hit) fail('running n8n container not found. Start n8n, or set N8N_CONTAINER=<name> in .env');
  n8n = hit[0];
}
log(`n8n container: ${n8n}`);

// 1. internal network
const net = docker(['network', 'inspect', NETWORK, '--format', '{{.Internal}}'], { allowFail: true });
if (!net.ok) {
  docker(['network', 'create', '--internal', NETWORK], { mutate: true });
  if (!DRY) log(`created internal network ${NETWORK}`);
} else if (net.out !== 'true') {
  fail(`network ${NETWORK} exists but is not internal. Remove it (docker network rm ${NETWORK}) and run again.`);
} else {
  log(`internal network ${NETWORK} exists`);
}

// 2. connect n8n
const nets = docker(['inspect', n8n, '--format', '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}']).out.split(/\s+/);
if (nets.includes(NETWORK)) log(`${n8n} already on ${NETWORK}`);
else {
  docker(['network', 'connect', NETWORK, n8n], { mutate: true });
  if (!DRY) log(`connected ${n8n} to ${NETWORK}`);
}

// 3. build + start
log('building and starting magi-docparser (first run downloads the python image and packages)...');
docker(['compose', '-f', COMPOSE, 'up', '-d', '--build'], { mutate: true, show: true });
if (DRY) {
  log('(dry-run) done');
  process.exit(0);
}

// 4. reachable from n8n
const probe = `fetch('http://magi-docparser:8000/healthz',{signal:AbortSignal.timeout(5000)}).then(r=>console.log(r.status)).catch(e=>console.log('ERR '+(e.cause&&e.cause.code||e.message)))`;
let reached = '';
for (let i = 0; i < 15; i++) {
  reached = docker(['exec', n8n, 'node', '-e', probe], { allowFail: true }).out;
  if (reached === '200') break;
  await sleep(2000);
}
if (reached !== '200') fail(`n8n cannot reach magi-docparser (${reached}). See: docker logs magi-docparser`);
log(`OK: ${n8n} reaches http://magi-docparser:8000`);

// 5. isolated from the internet
const egress = docker(
  [
    'exec',
    'magi-docparser',
    'python',
    '-c',
    "import urllib.request\ntry:\n urllib.request.urlopen('https://example.com', timeout=5); print('REACHABLE')\nexcept Exception as e: print('BLOCKED')",
  ],
  { allowFail: true },
).out;
if (egress.includes('REACHABLE')) fail('magi-docparser can reach the internet: the network is not internal');
log('OK: magi-docparser has no route to the internet');
log('Next: run restart.bat (or npm run restart) so n8n gets the magi-document webhooks.');
