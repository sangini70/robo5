import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workRoot = await fs.mkdtemp(path.join(repoRoot, '.static-admin-work-'));
const appRoot = path.join(workRoot, 'app');
const configuredOutputRoot = process.env.STATIC_ADMIN_OUTPUT_DIR?.trim();
const outputRoot = configuredOutputRoot
  ? path.resolve(repoRoot, configuredOutputRoot)
  : path.join(repoRoot, 'firebase-admin-static-out');

if (outputRoot === repoRoot || outputRoot === path.join(repoRoot, 'public')) {
  throw new Error(`Refusing unsafe static admin output path: ${outputRoot}`);
}

async function copy(source, target) {
  await fs.cp(source, target, { recursive: true });
}

async function removeIfPresent(target) {
  await fs.rm(target, { recursive: true, force: true });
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

function stripForceDynamic(source) {
  return source.replace(/export const dynamic = ['"]force-dynamic['"];\r?\n/g, '');
}

function staticAdminRootPage() {
  return `'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function AdminPage() {
  const router = useRouter();
  useEffect(() => router.replace('/admin/login'), [router]);
  return <p>Redirecting to administrator login…</p>;
}
`;
}

function staticParamsLayout(postIds) {
  return `import { getPostsFromJson } from '@/src/lib/posts';

export function generateStaticParams() {
  const ids = new Set(${JSON.stringify(postIds)});
  return getPostsFromJson()
    .filter((post) => post && ids.has(String(post.id)))
    .map((post) => ({ id: String(post.id) }));
}

export default function EditPostLayout({ children }) {
  return children;
}
`;
}

function capabilities() {
  return {
    mode: 'firebase-static-admin-shell',
    authentication: 'Firebase Auth client SDK',
    clientSdk: ['admin post list', 'token-aware search', 'single-post read'],
    serverOnly: [
      'post create',
      'post update',
      'post delete and restore',
      'backup and restore API',
      'publish workflow dispatch',
      'settings API',
      'interaction tracking API',
    ],
    limitations: [
      'This artifact does not provide Next.js API Route Handlers.',
      'Edit pages are generated only for IDs present in public/data/posts.json.',
      'Server-only actions are not claimed to work on Firebase Hosting static hosting.',
    ],
  };
}

try {
  await copy(path.join(repoRoot, 'app'), appRoot);
  await copy(path.join(repoRoot, 'src'), path.join(workRoot, 'src'));
  await copy(path.join(repoRoot, 'public'), path.join(workRoot, 'public'));
  await copy(path.join(repoRoot, 'tsconfig.json'), path.join(workRoot, 'tsconfig.json'));
  await copy(path.join(repoRoot, 'next-env.d.ts'), path.join(workRoot, 'next-env.d.ts'));
  await copy(path.join(repoRoot, 'postcss.config.mjs'), path.join(workRoot, 'postcss.config.mjs'));
  await copy(path.join(repoRoot, 'package.json'), path.join(workRoot, 'package.json'));
  const emulatorBuild =
    process.env.NEXT_PUBLIC_FIREBASE_EMULATOR === 'true' &&
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === 'robo5-admin-emulator' &&
    process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID === 'robo5-admin-emulator';
  if (emulatorBuild) {
    await fs.writeFile(
      path.join(workRoot, 'firebase-applet-config.json'),
      `${JSON.stringify({
        apiKey: 'demo-api-key',
        authDomain: 'robo5-admin-emulator.firebaseapp.com',
        projectId: 'robo5-admin-emulator',
        storageBucket: 'robo5-admin-emulator.appspot.com',
        messagingSenderId: '0',
        appId: 'demo-app-id',
        firestoreDatabaseId: 'robo5-admin-emulator',
      }, null, 2)}\n`,
      'utf8',
    );
  } else {
    await copy(path.join(repoRoot, 'firebase-applet-config.json'), path.join(workRoot, 'firebase-applet-config.json'));
  }

  await removeIfPresent(path.join(appRoot, 'api'));
  for (const entry of await fs.readdir(appRoot, { withFileTypes: true })) {
    if (entry.name !== 'admin' && entry.name !== 'layout.tsx') {
      await removeIfPresent(path.join(appRoot, entry.name));
    }
  }
  await removeIfPresent(path.join(workRoot, 'public', 'data', 'settings.json'));

  const posts = JSON.parse(await fs.readFile(path.join(workRoot, 'public', 'data', 'posts.json'), 'utf8'));
  const postIds = posts.map((post) => post?.id).filter((id) => id !== undefined && id !== null).map(String);
  const editDir = path.join(appRoot, 'admin', '(protected)', 'posts', '[id]');
  await fs.mkdir(editDir, { recursive: true });
  await fs.writeFile(path.join(editDir, 'layout.tsx'), staticParamsLayout(postIds), 'utf8');

  await fs.writeFile(path.join(appRoot, 'admin', 'page.tsx'), staticAdminRootPage(), 'utf8');
  const routeFiles = await walk(path.join(appRoot, 'admin'));
  for (const file of routeFiles) {
    if (!/\.(tsx|ts)$/.test(file)) continue;
    const source = await fs.readFile(file, 'utf8');
    await fs.writeFile(file, stripForceDynamic(source), 'utf8');
  }

  await fs.writeFile(path.join(workRoot, 'next.config.mjs'), `const nextConfig = {
  reactStrictMode: true,
  output: 'export',
  trailingSlash: true,
  assetPrefix: '/admin-assets',
  images: { unoptimized: true },
};
export default nextConfig;
`, 'utf8');

  await removeIfPresent(outputRoot);
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);
  const nextCli = path.join(repoRoot, 'node_modules', 'next', 'dist', 'bin', 'next');
  await execFileAsync(process.execPath, [nextCli, 'build'], {
    cwd: workRoot,
    env: process.env,
    maxBuffer: 20 * 1024 * 1024,
  });
  await copy(path.join(workRoot, 'out'), outputRoot);
  await fs.writeFile(
    path.join(outputRoot, 'admin-capabilities.json'),
    `${JSON.stringify(capabilities(), null, 2)}\n`,
    'utf8',
  );

  const files = await walk(outputRoot);
  const htmlFiles = files.filter((file) => file.endsWith('.html'));
  const jsFiles = files.filter((file) => file.endsWith('.js'));
  const forbiddenNames = files.filter((file) => {
    const relative = path.relative(outputRoot, file).replaceAll('\\', '/');
    return /(?:^|\/)(?:\.env[^/]*|service-account[^/]*|firebase-admin[^/]*|private-key[^/]*|settings\.json|private-data|api)(?:\/|$)/i.test(relative);
  });
  const secretMarkers = [/FIREBASE_PRIVATE_KEY/i, /BEGIN (?:RSA )?PRIVATE KEY/i, /FIREBASE_CLIENT_EMAIL/i, /adminPassword/i];
  const secretFiles = [];
  for (const file of files) {
    if (!/\.(?:html|js|css|json|txt|xml|svg)$/.test(file)) continue;
    const content = await fs.readFile(file, 'utf8');
    if (secretMarkers.some((marker) => marker.test(content))) secretFiles.push(file);
  }
  if (forbiddenNames.length || secretFiles.length) {
    throw new Error(`Admin static output security scan failed: ${JSON.stringify({ forbiddenNames, secretFiles })}`);
  }

  console.log(JSON.stringify({
    outputRoot,
    htmlFiles: htmlFiles.length,
    jsFiles: jsFiles.length,
    files: files.length,
    generatedEditIds: postIds.length,
    securityScan: 'PASS',
  }, null, 2));
} finally {
  if (process.env.STATIC_BUILD_KEEP_WORKSPACE !== '1') await removeIfPresent(workRoot);
  else console.log(`static admin build workspace retained: ${workRoot}`);
}
