// Reload MAGI after editing magi.config.json: apply config -> back up -> import -> publish -> restart n8n.
//   restart.bat / ./restart.sh / npm run restart      (add --dry-run to only print the steps)
// Steps:
//   1. npm run apply-config (magi.config.json -> MAGI_workflow.json)
//   2. export the workflow currently in n8n to backups/ (so edits made in the n8n editor are not lost)
//   3. import MAGI_workflow.json into n8n (same workflow id = overwrite) and publish it
//   4. restart the n8n container and wait until it is healthy
//   5. check that the magi-unit / magi-search / magi-document webhooks are registered
// The UI (npm run dev) reads magi.config.json directly, so it needs no restart.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

const WORKFLOW = 'MAGI_workflow.json';
const ENV_FILE = '.env';
const IN_CONTAINER = '/tmp/magi-workflow.json';
const BACKUP_IN_CONTAINER = '/tmp/magi-workflow-backup.json';
const DRY = process.argv.includes('--dry-run');

const log = (s) => console.log(`[restart] ${s}`);
const fail = (s) => {
  console.error(`[restart] ERROR: ${s}`);
  process.exit(1);
};

function run(cmd, args, { allowFail = false, mutate = false, show = false } = {}) {
  if (DRY && mutate) {
    log(`(dry-run) ${cmd} ${args.join(' ')}`);
    return { ok: true, out: '' };
  }
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  if (r.error) fail(`${cmd} not found (${r.error.message})`);
  const ok = r.status === 0;
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
  if (!ok && !allowFail) fail(`${cmd} ${args.join(' ')}\n${out}`);
  if (show && out) console.log(out);
  return { ok, out };
}
const docker = (args, opts) => run('docker', args, opts);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function envValue(key) {
  try {
    return (fs.readFileSync(ENV_FILE, 'utf8').match(new RegExp(`^${key}=(.*)$`, 'm')) || [])[1]?.trim() || '';
  } catch {
    return '';
  }
}

// 1. apply config (always real: it only rewrites a local file, and dry-run shows the result)
log('1/5 applying magi.config.json to MAGI_workflow.json');
run(process.execPath, ['n8n/apply-config.mjs', ...(DRY ? ['--check'] : [])], { show: true, allowFail: DRY });

const wf = JSON.parse(fs.readFileSync(WORKFLOW, 'utf8'));
if (!wf.id) fail(`${WORKFLOW} has no "id": export it from n8n once so imports overwrite the same workflow`);

// n8n container
docker(['version', '--format', '{{.Server.Version}}']);
let n8n = envValue('N8N_CONTAINER');
if (!n8n) {
  const ps = docker(['ps', '--format', '{{.Names}}\t{{.Image}}']).out;
  const hit = ps.split('\n').map((l) => l.split('\t')).find(([, image]) => /(^|\/)n8n(:|$)/.test(image || ''));
  if (!hit) fail('running n8n container not found. Start n8n, or set N8N_CONTAINER=<name> in .env');
  n8n = hit[0];
}
const n8nUrl = (envValue('N8N_BASE_URL') || 'http://localhost:5678').replace(/\/+$/, '');
log(`n8n container: ${n8n} (${n8nUrl}), workflow id: ${wf.id}`);

// 2. backup
log('2/5 backing up the workflow currently in n8n');
const exists = docker(['exec', n8n, 'n8n', 'list:workflow', '--onlyId'], { allowFail: true }).out.split(/\s+/).includes(wf.id);
if (!exists) log('  not in n8n yet: nothing to back up (will be created)');
else if (DRY) log('(dry-run) export to backups/');
else {
  fs.mkdirSync('backups', { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dest = `backups/MAGI_workflow.${stamp}.json`;
  docker(['exec', n8n, 'n8n', 'export:workflow', `--id=${wf.id}`, `--output=${BACKUP_IN_CONTAINER}`]);
  docker(['cp', `${n8n}:${BACKUP_IN_CONTAINER}`, dest]);
  log(`  saved ${dest}`);
}

// 3. import + publish
log('3/5 importing and publishing');
docker(['cp', WORKFLOW, `${n8n}:${IN_CONTAINER}`], { mutate: true });
docker(['exec', n8n, 'n8n', 'import:workflow', `--input=${IN_CONTAINER}`], { mutate: true, show: true });
docker(['exec', n8n, 'n8n', 'publish:workflow', `--id=${wf.id}`], { mutate: true, show: true });

// 4. restart
log('4/5 restarting n8n');
docker(['restart', n8n], { mutate: true });
if (DRY) {
  log('(dry-run) done');
  process.exit(0);
}
let healthy = false;
for (let i = 0; i < 60 && !healthy; i++) {
  await sleep(2000);
  try {
    healthy = (await fetch(`${n8nUrl}/healthz`, { signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    /* still starting */
  }
}
if (!healthy) fail(`n8n did not become healthy at ${n8nUrl}/healthz. See: docker logs ${n8n}`);
log('  n8n is up');

// 5. webhooks registered? (an empty body fails fast inside the code node: 500 = registered, 404 = not)
log('5/5 checking webhooks');
let bad = 0;
for (const path of ['magi-unit', 'magi-search', 'magi-document']) {
  let status = 0;
  for (let i = 0; i < 10; i++) {
    try {
      status = (
        await fetch(`${n8nUrl}/webhook/${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
          signal: AbortSignal.timeout(10000),
        })
      ).status;
    } catch {
      status = 0;
    }
    if (status && status !== 404) break;
    await sleep(2000); // webhooks register shortly after healthz
  }
  const ok = status !== 0 && status !== 404;
  if (!ok) bad++;
  log(`  /webhook/${path}: ${ok ? 'registered' : `NOT registered (${status || 'no answer'})`}`);
}
if (bad) fail('some webhooks are not registered. Open the workflow in n8n and check that it is published.');

const cfg = JSON.parse(fs.readFileSync('magi.config.json', 'utf8'));
log(`done. models: ${Object.entries(cfg.units).map(([k, v]) => `${k}=${v.model}`).join('  ')}`);
