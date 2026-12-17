import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const buildScript = path.join(repoRoot, 'scripts', 'build-static-public.mjs');
const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'robo5-static-pipeline-'));
const fixtureRoot = path.join(tempRoot, 'fixture');
const invalidRoot = path.join(tempRoot, 'invalid-fixture');
const outputRoot = path.join(tempRoot, 'static-out');

async function copy(source, target) {
  await fs.cp(source, target, { recursive: true });
}

async function remove(target) {
  await fs.rm(target, { recursive: true, force: true });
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

async function makeFixture() {
  await copy(path.join(repoRoot, 'app'), path.join(fixtureRoot, 'app'));
  await copy(path.join(repoRoot, 'src'), path.join(fixtureRoot, 'src'));
  await copy(path.join(repoRoot, 'public'), path.join(fixtureRoot, 'public'));
  for (const file of ['tsconfig.json', 'next-env.d.ts', 'postcss.config.mjs', 'package.json', 'firebase-applet-config.json']) {
    await copy(path.join(repoRoot, file), path.join(fixtureRoot, file));
  }
  // The fixture focuses on publication filtering and hierarchical post routes;
  // pagination route generation is covered by the full static build check.
  await remove(path.join(fixtureRoot, 'app', 'page', '[page]'));

  const { writeJsonArtifacts } = await import(pathToFileURL(path.join(repoRoot, 'src/lib/sync-json-artifacts.ts')).href);
  const now = new Date();
  const posts = [
    {
      id: 'fixture-published',
      title: 'Fixture published post',
      slug: 'dollar/exchange-rate',
      language: 'ko',
      status: 'published',
      publishDate: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      content: '<h2>환율</h2><p>합성 검증 본문입니다.</p>',
      category: 'Dollar',
      tags: ['fixture'],
      seoTitle: 'Fixture SEO title',
      seoDescription: 'Fixture SEO description',
      thumbnail: 'https://robo-advisor.kr/thumbnails/japanese-yen-forecast-factors.webp',
      thumbnailMeta: { alt: 'Fixture image' },
    },
    {
      id: 'fixture-published-en',
      title: 'Fixture published English post',
      slug: 'fixture-english',
      language: 'en',
      status: 'published',
      publishDate: new Date(now.getTime() - 30 * 60 * 1000).toISOString(),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      content: '<h2>Fixture English content</h2><p>Published English fixture.</p>',
      category: 'Fixture',
      tags: ['fixture'],
      seoTitle: 'Fixture English SEO title',
      seoDescription: 'Fixture English SEO description',
      thumbnail: 'https://robo-advisor.kr/thumbnails/advantages-of-robo-advisors.webp',
      thumbnailMeta: { alt: 'Fixture English image' },
    },
    {
      id: 'fixture-draft',
      title: 'Fixture draft post',
      slug: 'draft-only',
      language: 'ko',
      status: 'draft',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      content: '<p>비공개 합성 본문</p>',
    },
    {
      id: 'fixture-future',
      title: 'Fixture future post',
      slug: 'future-only',
      language: 'ko',
      status: 'published',
      publishDate: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      content: '<p>미래 예약 합성 본문</p>',
    },
  ];
  const publicPosts = posts.filter((post) =>
    post.status === 'published' &&
    (!post.publishDate || new Date(post.publishDate).getTime() <= Date.now())
  );

  process.chdir(fixtureRoot);
  await writeJsonArtifacts(publicPosts);
  process.chdir(repoRoot);
  await copy(fixtureRoot, invalidRoot);
  await fs.writeFile(path.join(invalidRoot, 'app', 'page.tsx'), 'export default function BrokenPage( {', 'utf8');
  return { posts, publicPosts };
}

async function runBuild(sourceRoot, expectedToFail = false) {
  try {
    const result = await execFileAsync(process.execPath, [buildScript], {
      cwd: repoRoot,
      env: {
        ...process.env,
        STATIC_PUBLIC_SOURCE_ROOT: sourceRoot,
        STATIC_PUBLIC_OUTPUT_DIR: outputRoot,
      },
      maxBuffer: 20 * 1024 * 1024,
    });
    if (expectedToFail) throw new Error('Expected isolated static build to fail.');
    return { ok: true, output: result.stdout };
  } catch (error) {
    if (!expectedToFail) throw error;
    return { ok: false, output: `${error.stdout || ''}${error.stderr || ''}` };
  }
}

async function verifyJsonTransaction() {
  const jsonRoot = await fs.mkdtemp(path.join(tempRoot, 'json-transaction-'));
  const dataRoot = path.join(jsonRoot, 'public', 'data');
  const orphanPath = path.join(dataRoot, 'ko', 'detail', 'legacy', 'orphan.json');
  const postsPath = path.join(dataRoot, 'posts.json');
  const flowPath = path.join(dataRoot, 'flow-index.json');
  const { writeJsonArtifacts } = await import(pathToFileURL(path.join(repoRoot, 'src/lib/sync-json-artifacts.ts')).href);
  const baselinePosts = [{ id: 'baseline', slug: 'legacy/post', language: 'ko', status: 'published' }];
  const nextPost = { id: 'next', slug: 'dollar/exchange-rate', language: 'ko', status: 'published', category: 'Dollar' };

  await fs.mkdir(path.dirname(orphanPath), { recursive: true });
  await fs.writeFile(postsPath, JSON.stringify(baselinePosts), 'utf8');
  await fs.writeFile(flowPath, JSON.stringify({ legacy: ['legacy/post'] }), 'utf8');
  await fs.writeFile(orphanPath, '{"orphan":true}', 'utf8');

  const previousCwd = process.cwd();
  try {
    process.chdir(jsonRoot);
    await fs.rm(flowPath, { force: true });
    await fs.mkdir(flowPath, { recursive: true });
    let failed = false;
    try {
      await writeJsonArtifacts([nextPost]);
    } catch {
      failed = true;
    }
    const restoredPosts = JSON.stringify(JSON.parse(await fs.readFile(postsPath, 'utf8')));
    const rollbackPassed = failed
      && restoredPosts === JSON.stringify(baselinePosts)
      && (await exists(orphanPath));

    await fs.rm(flowPath, { recursive: true, force: true });
    await fs.writeFile(flowPath, JSON.stringify({ legacy: ['legacy/post'] }), 'utf8');
    await writeJsonArtifacts([nextPost]);
    const successfulPosts = JSON.parse(await fs.readFile(postsPath, 'utf8'));
    const successfulDetail = await exists(path.join(dataRoot, 'ko', 'detail', 'dollar', 'exchange-rate.json'));
    const orphanPreserved = await exists(orphanPath);

    return {
      jsonFailureRollback: rollbackPassed ? 'PASS' : 'FAIL',
      jsonSuccessfulCommit: successfulPosts.length === 1 && successfulPosts[0].id === 'next' ? 'PASS' : 'FAIL',
      orphanDetailPreserved: successfulDetail && orphanPreserved ? 'PASS' : 'FAIL',
    };
  } finally {
    process.chdir(previousCwd);
  }
}

try {
  const { publicPosts } = await makeFixture();
  await fs.mkdir(outputRoot, { recursive: true });

  const successfulBuild = await runBuild(fixtureRoot);
  const outputPosts = JSON.parse(await fs.readFile(path.join(outputRoot, 'data', 'posts.json'), 'utf8'));
  const outputSearchPosts = JSON.parse(await fs.readFile(path.join(outputRoot, 'data', 'search-posts.json'), 'utf8'));
  const outputPopularPosts = JSON.parse(await fs.readFile(path.join(outputRoot, 'data', 'popular-posts.json'), 'utf8'));
  const listThumbnailFiles = (await fs.readdir(path.join(outputRoot, 'thumbnails', 'list'))).filter((file) => /-\d+\.webp$/i.test(file));
  const outputHtmlFiles = (await walk(outputRoot)).filter((file) => file.endsWith('.html'));
  const imageRefs = [];
  for (const htmlFile of outputHtmlFiles) {
    const html = await fs.readFile(htmlFile, 'utf8');
    for (const match of html.matchAll(/(?:srcSet|srcset)="([^" ]*\/thumbnails\/list\/[^" ]+\.webp)/g)) imageRefs.push(match[1]);
  }
  const missingImageRefs = [];
  for (const reference of [...new Set(imageRefs)]) {
    if (!await exists(path.join(outputRoot, reference.replace(/^\//, '')))) missingImageRefs.push(reference);
  }
  const rootHtml = await fs.readFile(path.join(outputRoot, 'index.html'));
  const widgetSource = await fs.readFile(path.join(repoRoot, 'src', 'components', 'PopularPostsWidget.tsx'), 'utf8');
  const sitemap = await fs.readFile(path.join(outputRoot, 'sitemap.xml'), 'utf8');
  await fs.writeFile(path.join(outputRoot, 'preserve-sentinel.txt'), 'must-survive-failed-build\n', 'utf8');

  const failedBuild = await runBuild(invalidRoot, true);
  const sentinelAfterFailure = await fs.readFile(path.join(outputRoot, 'preserve-sentinel.txt'), 'utf8');
  const jsonTransaction = await verifyJsonTransaction();
  const report = {
    jsonGeneration: publicPosts.length === 2 && outputPosts.length === 2 ? 'PASS' : 'FAIL',
    popularIndex: outputPopularPosts.length === 1 && outputPopularPosts[0].id === 'fixture-published' ? 'PASS' : 'FAIL',
    popularIndexNoContent: outputPopularPosts.every((post) => !Object.prototype.hasOwnProperty.call(post, 'content')) ? 'PASS' : 'FAIL',
    searchIndex: outputSearchPosts.length === 1 && outputSearchPosts[0].id === 'fixture-published' ? 'PASS' : 'FAIL',
    searchIndexNoContent: outputSearchPosts.every((post) => !Object.prototype.hasOwnProperty.call(post, 'content')) ? 'PASS' : 'FAIL',
    mainHtmlBudget: rootHtml.length <= 250000 && gzipSync(rootHtml).length <= 60000 ? 'PASS' : 'FAIL',
    popularJsonBudget: Buffer.byteLength(JSON.stringify(outputPopularPosts)) <= 75000 ? 'PASS' : 'FAIL',
    popularWidgetNoFullPostsFetch: !widgetSource.includes('/data/posts.json') ? 'PASS' : 'FAIL',
    listThumbnailsGenerated: listThumbnailFiles.length > 0 && listThumbnailFiles.every((file) => /-(?:320|640|960)\.webp$/i.test(file)) ? 'PASS' : 'FAIL',
    imageReferences: listThumbnailFiles.length > 0 && missingImageRefs.length === 0 ? 'PASS' : 'FAIL',
    draftExcluded: !outputPosts.some((post) => post.id === 'fixture-draft') ? 'PASS' : 'FAIL',
    futureExcluded: !outputPosts.some((post) => post.id === 'fixture-future') ? 'PASS' : 'FAIL',
    hierarchicalDetail: (await exists(path.join(outputRoot, 'data', 'ko', 'detail', 'dollar', 'exchange-rate.json'))) ? 'PASS' : 'FAIL',
    staticHtml: (await exists(path.join(outputRoot, 'dollar', 'exchange-rate', 'index.html'))) ? 'PASS' : 'FAIL',
    englishStaticHtml: (await exists(path.join(outputRoot, 'en', 'fixture-english', 'index.html'))) ? 'PASS' : 'FAIL',
    sitemapUrl: sitemap.includes('https://robo-advisor.kr/dollar/exchange-rate') ? 'PASS' : 'FAIL',
    englishSitemapUrl: sitemap.includes('https://robo-advisor.kr/en/fixture-english') ? 'PASS' : 'FAIL',
    failedBuildPreservedPreviousOutput: failedBuild.ok === false && sentinelAfterFailure === 'must-survive-failed-build\n' ? 'PASS' : 'FAIL',
    ...jsonTransaction,
    successfulBuild: successfulBuild.ok ? 'PASS' : 'FAIL',
    deployment: 'NOT_RUN',
  };
  console.log(JSON.stringify(report, null, 2));
  if (Object.values(report).some((value) => value === 'FAIL')) process.exitCode = 1;
} finally {
  process.chdir(repoRoot);
  await remove(tempRoot);
}
