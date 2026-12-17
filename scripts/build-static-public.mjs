import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { generateListThumbnails } from './generate-list-thumbnails.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workRoot = await fs.mkdtemp(path.join(repoRoot, '.static-public-work-'));
const sourceRoot = path.resolve(process.env.STATIC_PUBLIC_SOURCE_ROOT?.trim() || repoRoot);
const outputRoot = path.resolve(process.env.STATIC_PUBLIC_OUTPUT_DIR?.trim() || path.join(repoRoot, 'firebase-static-out'));
const stagingRoot = `${outputRoot}.staging-${process.pid}-${Date.now()}`;
const appRoot = path.join(workRoot, 'app');

async function removeIfPresent(target) {
  await fs.rm(target, { recursive: true, force: true });
}

async function copy(source, target) {
  await fs.cp(source, target, { recursive: true });
}

async function exists(target) {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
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

function xmlEscape(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

async function writeStaticSeoFiles(publicRoot) {
  const posts = JSON.parse(await fs.readFile(path.join(publicRoot, 'data', 'posts.json'), 'utf8'));
  const now = Date.now();
  const publishedPosts = posts.filter((post) =>
    post.status === 'published' &&
    post.slug &&
    (!post.publishDate || new Date(post.publishDate).getTime() <= now)
  );
  const staticUrls = [
    ['https://robo-advisor.kr/', 'daily', '1.0'],
    ['https://robo-advisor.kr/about', 'monthly', '0.5'],
    ['https://robo-advisor.kr/contact', 'monthly', '0.5'],
    ['https://robo-advisor.kr/exchange-rate-calculator', 'monthly', '0.8'],
  ];
  const postUrls = publishedPosts.map((post) => [
    `https://robo-advisor.kr/${post.language === 'en' ? 'en/' : ''}${post.slug}`,
    'weekly',
    '0.8',
    post.updatedAt || post.createdAt || post.publishDate,
  ]);
  const urls = [...staticUrls, ...postUrls];
  const urlXml = urls.map(([url, changeFrequency, priority, lastModified]) => [
    '  <url>',
    `    <loc>${xmlEscape(url)}</loc>`,
    lastModified ? `    <lastmod>${xmlEscape(new Date(lastModified).toISOString())}</lastmod>` : '',
    `    <changefreq>${changeFrequency}</changefreq>`,
    `    <priority>${priority}</priority>`,
    '  </url>',
  ].filter(Boolean).join('\n')).join('\n');
  await fs.writeFile(path.join(publicRoot, 'robots.txt'), [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin/',
    'Disallow: /api/',
    'Sitemap: https://robo-advisor.kr/sitemap.xml',
    '',
  ].join('\n'), 'utf8');
  await fs.writeFile(path.join(publicRoot, 'sitemap.xml'), [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urlXml,
    '</urlset>',
    '',
  ].join('\n'), 'utf8');
}

async function rewriteStaticAssetUrls(publicRoot) {
  const files = await walk(publicRoot);
  const supportedExtensions = /\.(?:html|js|css|json|txt|xml|svg)$/i;
  const replacements = [
    ['https://robo-advisor.kr/thumbnails/', '/thumbnails/'],
    ['https://robo-advisor.kr/images/', '/images/'],
  ];

  for (const file of files) {
    if (!supportedExtensions.test(file)) continue;
    const content = await fs.readFile(file, 'utf8');
    const rewritten = replacements.reduce(
      (value, [source, target]) => value.replaceAll(source, target),
      content,
    );
    if (rewritten !== content) await fs.writeFile(file, rewritten, 'utf8');
  }
}

function replaceDynamicExport(source) {
  return source.replace(/export const dynamic = ['"]force-dynamic['"];\r?\n/g, '');
}

function injectAfterImports(source, importLine, functionSource) {
  if (!source.includes(importLine)) source = `${importLine}\n${source}`;
  const firstNonImport = source.search(/\n(?:export |const |function |async function |export default)/);
  if (firstNonImport < 0) return `${source}\n${functionSource}\n`;
  return `${source.slice(0, firstNonImport)}\n${functionSource}\n${source.slice(firstNonImport)}`;
}

const staticPostsHelper = `
function getStaticPosts(language) {
  const now = new Date();
  return getPostsFromJson().filter((post) =>
    post.language === language &&
    post.status === 'published' &&
    (!post.publishDate || new Date(post.publishDate) <= now) &&
    typeof post.slug === 'string' && post.slug.trim()
  );
}`;

const routeGenerators = {
  '[...slug]/page.tsx': `
export function generateStaticParams() {
  return getStaticPosts('ko').map((post) => ({ slug: post.slug.split('/').filter(Boolean) }));
}`,
  'en/[...slug]/page.tsx': `
export function generateStaticParams() {
  return getStaticPosts('en').map((post) => ({ slug: post.slug.split('/').filter(Boolean) }));
}`,
  'category/[slug]/page.tsx': `
export function generateStaticParams() {
  const values = new Set(getStaticPosts('ko')
    .map((post) => post.categorySlug || post.category)
     .filter((value) => typeof value === 'string' && value.trim() && !/[\\/:*?"<>|]/.test(value))
     .filter((value) => !['CATEGORYREVIEWREQUIRED', 'CATEGORYSLUGREVIEWREQUIRED', 'SLUG:CATEGORYSLUGREVIEWREQUIRED', 'REVIEWREQUIRED'].includes(String(value).replace(/\\s+/g, '').toUpperCase())));
  return [...values].map((slug) => ({ slug: String(slug) }));
}`,
  'tag/[slug]/page.tsx': `
export function generateStaticParams() {
  const values = new Set(getStaticPosts('ko').flatMap((post) => Array.isArray(post.tags) ? post.tags : []).filter(Boolean));
  return [...values].map((tag) => ({ slug: getTagSlug(String(tag)) }));
}`,
  'page/[page]/page.tsx': `
export function generateStaticParams() {
  const totalPages = Math.max(1, Math.ceil(getStaticPosts('ko').length / 8));
  return Array.from({ length: Math.max(0, totalPages - 1) }, (_, index) => ({ page: String(index + 2) }));
}`,
};

try {
  await copy(path.join(sourceRoot, 'app'), appRoot);
  await copy(path.join(sourceRoot, 'src'), path.join(workRoot, 'src'));
  await copy(path.join(sourceRoot, 'public'), path.join(workRoot, 'public'));
  await copy(path.join(sourceRoot, 'tsconfig.json'), path.join(workRoot, 'tsconfig.json'));
  await copy(path.join(sourceRoot, 'next-env.d.ts'), path.join(workRoot, 'next-env.d.ts'));
  await copy(path.join(sourceRoot, 'postcss.config.mjs'), path.join(workRoot, 'postcss.config.mjs'));
  await copy(path.join(sourceRoot, 'package.json'), path.join(workRoot, 'package.json'));
  await copy(path.join(sourceRoot, 'firebase-applet-config.json'), path.join(workRoot, 'firebase-applet-config.json'));

  await removeIfPresent(path.join(appRoot, 'api'));
  await removeIfPresent(path.join(appRoot, 'admin'));
  await removeIfPresent(path.join(appRoot, 'robots.ts'));
  await removeIfPresent(path.join(appRoot, 'sitemap.ts'));
  await removeIfPresent(path.join(workRoot, 'public', 'data', 'settings.json'));
  const listThumbnailSource = process.env.STATIC_PUBLIC_LIST_THUMBNAILS_SOURCE?.trim();
  const listThumbnailOutput = path.join(workRoot, 'public', 'thumbnails', 'list');
  if (listThumbnailSource && await exists(listThumbnailSource)) {
    await copy(path.resolve(listThumbnailSource), listThumbnailOutput);
    console.log(`Reused list thumbnails from ${listThumbnailSource}.`);
  } else {
    const thumbnailResult = await generateListThumbnails(
      path.join(workRoot, 'public', 'thumbnails'),
      listThumbnailOutput,
    );
    console.log(`Generated ${thumbnailResult.generated} list thumbnails from ${thumbnailResult.sourceFiles} originals.`);
  }
  await writeStaticSeoFiles(path.join(workRoot, 'public'));

  const config = `/** Generated static-public build configuration. */
const nextConfig = {
  reactStrictMode: true,
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
};
export default nextConfig;
`;
  await fs.writeFile(path.join(workRoot, 'next.config.mjs'), config, 'utf8');

  const routeFiles = await walk(appRoot);
  for (const file of routeFiles) {
    if (!/\.(tsx|ts)$/.test(file)) continue;
    let source = await fs.readFile(file, 'utf8');
    source = replaceDynamicExport(source);
    const relative = path.relative(appRoot, file).replaceAll('\\', '/');
    const generatorEntry = Object.entries(routeGenerators).find(([route]) => relative === route)
      || Object.entries(routeGenerators).find(([route]) => relative.endsWith(`/${route}`));
    const generator = generatorEntry?.[1];
    if (generator) {
      source = injectAfterImports(
        source,
        "import { getPostsFromJson } from '@/src/lib/posts';",
        staticPostsHelper + generator,
      );
    }
    await fs.writeFile(file, source, 'utf8');
  }

  // Apply the route contract by explicit path as a second pass. This keeps the
  // static export deterministic even when a route is represented by an
  // unusual filesystem entry or the recursive walk yields a platform-specific
  // relative path.
  for (const [route, generator] of Object.entries(routeGenerators)) {
    const file = path.join(appRoot, ...route.split('/'));
    if (!await exists(file)) continue;
    let source = replaceDynamicExport(await fs.readFile(file, 'utf8'));
    if (!source.includes('generateStaticParams')) {
      if (!source.includes("import { getPostsFromJson } from '@/src/lib/posts';")) {
        source = "import { getPostsFromJson } from '@/src/lib/posts';\n" + source;
      }
      const defaultExportIndex = source.indexOf('export default');
      const injected = `\n${staticPostsHelper}\n${generator}\n`;
      source = defaultExportIndex >= 0
        ? `${source.slice(0, defaultExportIndex)}${injected}${source.slice(defaultExportIndex)}`
        : `${source}${injected}`;
      await fs.writeFile(file, source, 'utf8');
    }
  }

  if (process.env.STATIC_BUILD_PREPARE_ONLY === '1') {
    console.log(JSON.stringify({ preparedWorkspace: workRoot }, null, 2));
  } else {
    await removeIfPresent(stagingRoot);
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);
    const nextCli = path.join(repoRoot, 'node_modules', 'next', 'dist', 'bin', 'next');
    await execFileAsync(process.execPath, [nextCli, 'build'], { cwd: workRoot, env: process.env, maxBuffer: 20 * 1024 * 1024 });
    await copy(path.join(workRoot, 'out'), stagingRoot);
    await rewriteStaticAssetUrls(stagingRoot);

    const files = await walk(stagingRoot);
    const htmlFiles = files.filter((file) => file.endsWith('.html'));
    const hasSecretLikeFiles = files.some((file) => /(?:\.env|service-account|firebase-admin|private-key)/i.test(path.basename(file)));
    if (hasSecretLikeFiles) throw new Error('Static output contains a secret-like filename');
    const secretMarkers = [/FIREBASE_PRIVATE_KEY/i, /BEGIN (?:RSA )?PRIVATE KEY/i, /FIREBASE_CLIENT_EMAIL/i, /adminPassword/i];
    for (const file of files) {
      if (!/\.(?:html|js|css|json|txt|xml|svg)$/.test(file)) continue;
      const content = await fs.readFile(file, 'utf8');
      if (secretMarkers.some((marker) => marker.test(content))) {
        throw new Error(`Static output contains a secret marker: ${file}`);
      }
    }
    await removeIfPresent(outputRoot);
    await fs.rename(stagingRoot, outputRoot);
    console.log(JSON.stringify({ outputRoot, htmlFiles: htmlFiles.length, files: files.length }, null, 2));
  }
} finally {
  await removeIfPresent(stagingRoot);
  if (process.env.STATIC_BUILD_KEEP_WORKSPACE !== '1') {
    await removeIfPresent(workRoot);
  } else {
    console.log(`static build workspace retained: ${workRoot}`);
  }
}
