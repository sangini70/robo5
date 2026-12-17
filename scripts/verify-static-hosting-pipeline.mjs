import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = fileURLToPath(import.meta.url);
const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'robo5-hosting-pipeline-'));
const publicOutput = path.join(tempRoot, 'public');
const adminOutput = path.join(tempRoot, 'admin');
const hostingOutput = path.join(tempRoot, 'hosting');
const statusPath = path.join(tempRoot, 'pipeline-status.json');
const forcedStage = process.env.STATIC_PIPELINE_FORCE_FAIL_STAGE || '';

async function copy(source, target) {
  await fs.cp(source, target, { recursive: true });
}

async function walk(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(absolute));
    else files.push(absolute);
  }
  return files;
}

function failIfRequested(stage) {
  if (forcedStage === stage) throw new Error(`Forced isolated failure at stage: ${stage}`);
}

async function runNode(script, args = [], env = {}) {
  return execFileAsync(process.execPath, [script, ...args], {
    cwd: repoRoot,
    env: { ...process.env, ...env },
    maxBuffer: 30 * 1024 * 1024,
  });
}

async function scanOutput(root) {
  const files = await walk(root);
  const forbiddenNames = files.filter((file) => {
    const relative = path.relative(root, file).replaceAll('\\', '/');
    return /(?:^|\/)(?:\.env[^/]*|service-account[^/]*|firebase-admin[^/]*|private-key[^/]*|settings\.json|private-data|api)(?:\/|$)/i.test(relative);
  });
  const secretMarkers = [/FIREBASE_PRIVATE_KEY/i, /BEGIN (?:RSA )?PRIVATE KEY/i, /FIREBASE_CLIENT_EMAIL/i, /adminPassword/i];
  const secretFiles = [];
  for (const file of files) {
    if (!/\.(?:html|js|css|json|txt|xml|svg)$/i.test(file)) continue;
    const content = await fs.readFile(file, 'utf8');
    if (secretMarkers.some((marker) => marker.test(content))) secretFiles.push(file);
  }
  return { files, forbiddenNames, secretFiles };
}

async function runFailureGateProbe() {
  try {
    await runNode(scriptPath, ['--failure-gate-probe'], { STATIC_PIPELINE_FORCE_FAIL_STAGE: 'json' });
    return false;
  } catch {
    return true;
  }
}

async function main() {
  if (process.argv.includes('--failure-gate-probe')) {
    failIfRequested('json');
    throw new Error('Failure gate probe did not fail as expected.');
  }

  const status = {
    jsonGeneration: 'NOT_RUN',
    publicStaticBuild: 'NOT_RUN',
    adminStaticBuild: 'NOT_RUN',
    hostingAssembly: 'NOT_RUN',
    securityScan: 'NOT_RUN',
    deployment: 'NOT_RUN',
  };

  try {
    failIfRequested('json');
    await runNode(path.join(repoRoot, 'scripts', 'verify-static-public-pipeline.mjs'));
    status.jsonGeneration = 'PASS';

    failIfRequested('public-build');
    await runNode(path.join(repoRoot, 'scripts', 'build-static-public.mjs'), [], {
      STATIC_PUBLIC_SOURCE_ROOT: repoRoot,
      STATIC_PUBLIC_OUTPUT_DIR: publicOutput,
    });
    status.publicStaticBuild = 'PASS';

    failIfRequested('admin-build');
    await runNode(path.join(repoRoot, 'scripts', 'build-static-admin.mjs'), [], {
      STATIC_ADMIN_OUTPUT_DIR: adminOutput,
    });
    status.adminStaticBuild = 'PASS';

    failIfRequested('hosting-assembly');
    await copy(publicOutput, hostingOutput);
    await copy(path.join(adminOutput, 'admin'), path.join(hostingOutput, 'admin'));
    await copy(path.join(adminOutput, '_next'), path.join(hostingOutput, 'admin-assets', '_next'));
    await copy(path.join(adminOutput, 'admin-capabilities.json'), path.join(hostingOutput, 'admin-capabilities.json'));
    status.hostingAssembly = 'PASS';

    failIfRequested('security');
    const scan = await scanOutput(hostingOutput);
    status.securityScan = scan.forbiddenNames.length === 0 && scan.secretFiles.length === 0 ? 'PASS' : 'FAIL';
    if (status.securityScan === 'FAIL') {
      throw new Error(`Hosting security scan failed: ${JSON.stringify({
        forbiddenNames: scan.forbiddenNames,
        secretFiles: scan.secretFiles,
      })}`);
    }

    const failureGate = await runFailureGateProbe();
    status.failureGate = failureGate ? 'PASS' : 'FAIL';
    if (!failureGate) throw new Error('Failure gate probe unexpectedly succeeded.');

    await fs.writeFile(statusPath, `${JSON.stringify(status, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ ...status, statusPath, hostingOutput, files: scan.files.length }, null, 2));
  } finally {
    if (process.env.STATIC_PIPELINE_KEEP_OUTPUT !== '1') {
      await fs.rm(tempRoot, { recursive: true, force: true });
    } else {
      console.log(`isolated hosting output retained: ${tempRoot}`);
    }
  }
}

await main();
