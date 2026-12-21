// One-shot SearXNG setup for MAGI external reference.
//   npm run setup:searxng            (add -- --dry-run to only print the steps)
// Idempotent: safe to run again. Steps:
//   1. add SEARXNG_SECRET to .env if missing
//   2. create the docker network magi_net
//   3. connect the n8n container to it (no restart)
//   4. docker compose -f docker-compose.searxng.yml up -d
//   5. check from inside the n8n container that http://searxng:8080 answers JSON
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';

const NETWORK = 'magi_net';
const COMPOSE = 'docker-compose.searxng.yml';
const ENV_FILE = '.env';
const DRY = process.argv.includes('--dry-run');

const log = (s) => console.log(`[setup-searxng] ${s}`);
const fail = (s) => {
  console.error(`[setup-searxng] ERROR: ${s}`);
  process.exit(1);
};

function docker(args, { allowFail = false, quiet = false, mutate = false } = {}) {
  if (DRY && mutate) {
    log(`(dry-run) docker ${args.join(' ')}`);
    return { ok: true, out: '' };
  }
  const r = spawnSync('docker', args, { encoding: 'utf8' });
  if (r.error) fail(`docker not found (${r.error.message}). Is Docker Desktop running?`);
  const ok = r.status === 0;
  if (!ok && !allowFail) fail(`docker ${args.join(' ')}\n${r.stderr || r.stdout}`);
  if (!quiet && r.stdout.trim()) console.log(r.stdout.trim());
  return { ok, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

function readEnv() {
  try {
    return fs.readFileSync(ENV_FILE, 'utf8');
  } catch {
    return '';
  }
}
const envValue = (text, key) => (text.match(new RegExp(`^${key}=(.*)$`, 'm')) || [])[1]?.trim() || '';

// 1. secret
let envText = readEnv();
const secret = envValue(envText, 'SEARXNG_SECRET');
if (!secret || secret === 'change-me') {
  const line = `SEARXNG_SECRET=${crypto.randomBytes(32).toString('hex')}`;
  if (DRY) log('(dry-run) would add SEARXNG_SECRET to .env');
  else if (secret) {
    fs.writeFileSync(ENV_FILE, envText.replace(/^SEARXNG_SECRET=.*$/m, line));
    log('replaced placeholder SEARXNG_SECRET in .env');
  } else {
    const sep = envText && !envText.endsWith('\n') ? '\n' : '';
    fs.writeFileSync(ENV_FILE, `${envText}${sep}\n# SearXNG secret (docker-compose.searxng.yml)\n${line}\n`);
    log('added SEARXNG_SECRET to .env');
  }
  envText = readEnv();
} else {
  log('SEARXNG_SECRET already set in .env');
}

// docker available?
docker(['version', '--format', '{{.Server.Version}}'], { quiet: true });

// n8n container: N8N_CONTAINER in .env, else the running container from an n8n image
let n8n = envValue(envText, 'N8N_CONTAINER');
if (!n8n) {
  const ps = docker(['ps', '--format', '{{.Names}}\t{{.Image}}'], { quiet: true }).out;
  const hit = ps.split('\n').map((l) => l.split('\t')).find(([, image]) => /(^|\/)n8n(:|$)/.test(image || ''));
  if (!hit) fail('running n8n container not found. Start n8n, or set N8N_CONTAINER=<name> in .env');
  n8n = hit[0];
}
log(`n8n container: ${n8n}`);

// 2. network
if (docker(['network', 'inspect', NETWORK], { allowFail: true, quiet: true }).ok) log(`network ${NETWORK} exists`);
else {
  docker(['network', 'create', NETWORK], { mutate: true, quiet: true });
  log(`created network ${NETWORK}`);
}

// 3. connect n8n
const nets = docker(['inspect', n8n, '--format', '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}'], {
  quiet: true,
}).out.split(/\s+/);
if (nets.includes(NETWORK)) log(`${n8n} already on ${NETWORK}`);
else {
  docker(['network', 'connect', NETWORK, n8n], { mutate: true, quiet: true });
  log(`connected ${n8n} to ${NETWORK}`);
}

// 4. start SearXNG
log('starting SearXNG (first run pulls the image)...');
docker(['compose', '-f', COMPOSE, 'up', '-d'], { mutate: true });

if (DRY) {
  log('(dry-run) done');
  process.exit(0);
}

// 5. check from inside the n8n container
const probe = `fetch('http://searxng:8080/search?q=test&format=json',{signal:AbortSignal.timeout(10000)})
  .then(async r=>{const t=await r.text();let n=-1;try{n=JSON.parse(t).results.length}catch{}console.log(r.status+' '+n)})
  .catch(e=>console.log('ERR '+(e.cause&&e.cause.code||e.message)))`;
for (let i = 1; i <= 15; i++) {
  const r = docker(['exec', n8n, 'node', '-e', probe], { allowFail: true, quiet: true });
  const [status, count] = r.out.split(' ');
  if (status === '200' && Number(count) >= 0) {
    log(`OK: SearXNG answered JSON from inside ${n8n} (${count} results for "test")`);
    log('Next: import MAGI_workflow.json into n8n and Publish it (if not done yet).');
    process.exit(0);
  }
  if (status === '403') fail('SearXNG returned 403: json is not enabled in searxng/settings.yml (search.formats)');
  if (i === 15) fail(`SearXNG did not answer (${r.out || r.err}). See: docker logs searxng`);
  await new Promise((res) => setTimeout(res, 2000));
}
