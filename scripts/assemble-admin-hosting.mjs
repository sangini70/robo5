import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const adminOutput = path.join(repoRoot, 'firebase-admin-static-out');
const hostingPublic = path.join(repoRoot, 'firebase-hosting', 'public');

async function copy(source, target) {
  await fs.cp(source, target, { recursive: true, errorOnExist: true });
}

async function exists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

if (!(await exists(path.join(adminOutput, 'admin'))) || !(await exists(path.join(adminOutput, '_next')))) {
  throw new Error('Run node scripts/build-static-admin.mjs before assembling the Hosting preview.');
}

const destinations = [
  path.join(hostingPublic, 'admin'),
  path.join(hostingPublic, 'admin-assets'),
  path.join(hostingPublic, 'admin-capabilities.json'),
];
for (const destination of destinations) {
  if (await exists(destination)) throw new Error(`Refusing to overwrite existing Hosting path: ${destination}`);
}

await copy(path.join(adminOutput, 'admin'), path.join(hostingPublic, 'admin'));
await copy(path.join(adminOutput, '_next'), path.join(hostingPublic, 'admin-assets', '_next'));
await copy(path.join(adminOutput, 'admin-capabilities.json'), path.join(hostingPublic, 'admin-capabilities.json'));

console.log(JSON.stringify({
  hostingPublic,
  added: ['admin/', 'admin-assets/_next/', 'admin-capabilities.json'],
  overwrite: false,
}, null, 2));
