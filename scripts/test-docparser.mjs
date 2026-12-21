// Runs the magi-docparser tests with the project venv (docparser/.venv).
//   npm run test:docparser
// First time: python -m venv docparser/.venv, then install docparser/requirements.txt and pytest into it.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const candidates = [
  path.join('docparser', '.venv', 'Scripts', 'python.exe'), // Windows
  path.join('docparser', '.venv', 'bin', 'python'), // macOS / Linux
];
const python = candidates.find((p) => fs.existsSync(p));
if (!python) {
  console.error('[test-docparser] docparser/.venv not found. Create it first:');
  console.error('  python -m venv docparser/.venv');
  console.error('  <venv python> -m pip install -r docparser/requirements.txt pytest');
  process.exit(1);
}
const r = spawnSync(python, ['-m', 'pytest', path.join('docparser', 'tests'), '-q', ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(r.status ?? 1);
