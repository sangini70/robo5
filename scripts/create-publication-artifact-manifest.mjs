import fs from 'node:fs/promises';
import path from 'node:path';

const dataRoot = path.resolve(process.env.PUBLIC_DATA_ROOT || path.join(process.cwd(), 'public', 'data'));
const outputFile = String(process.env.PUBLICATION_ARTIFACT_MANIFEST_FILE || '').trim();
if (!outputFile) throw new Error('PUBLICATION_ARTIFACT_MANIFEST_FILE is required.');

const posts = JSON.parse(await fs.readFile(path.join(dataRoot, 'posts.json'), 'utf8'));
if (!Array.isArray(posts)) throw new Error('posts.json must contain an array.');

const postsById = {};
for (const post of posts) {
  if (!post || typeof post.id !== 'string' || typeof post.updatedAt !== 'string') continue;
  postsById[post.id] = post.updatedAt;
}

const manifest = {
  schemaVersion: 1,
  artifactVersion: String(process.env.GITHUB_SHA || '').trim() || 'local',
  postsById,
};
await fs.mkdir(path.dirname(path.resolve(outputFile)), { recursive: true });
await fs.writeFile(path.resolve(outputFile), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ status: 'PASS', posts: Object.keys(postsById).length }));
