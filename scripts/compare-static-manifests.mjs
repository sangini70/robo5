import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';

const [leftArg, rightArg] = process.argv.slice(2);
if (!leftArg || !rightArg) {
  console.error('Usage: node scripts/compare-static-manifests.mjs <left> <right>');
  process.exit(2);
}

async function walk(root, current = root) {
  const entries = await fs.readdir(current, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const absolute = path.join(current, entry.name);
    if (entry.isDirectory()) files.push(...await walk(root, absolute));
    else if (entry.isFile()) files.push(absolute);
  }
  return files;
}

async function manifest(rootArg) {
  const root = path.resolve(rootArg);
  const files = await walk(root);
  const entries = {};
  let bytes = 0;
  for (const file of files) {
    const relative = path.relative(root, file).replaceAll('\\', '/');
    const content = await fs.readFile(file);
    const hash = crypto.createHash('sha256').update(content).digest('hex');
    entries[relative] = { bytes: content.length, sha256: hash };
    bytes += content.length;
  }
  return { root, entries, fileCount: files.length, bytes };
}

const [left, right] = await Promise.all([manifest(leftArg), manifest(rightArg)]);
const leftNames = new Set(Object.keys(left.entries));
const rightNames = new Set(Object.keys(right.entries));
const missing = [...rightNames].filter((name) => !leftNames.has(name)).sort();
const extra = [...leftNames].filter((name) => !rightNames.has(name)).sort();
const hashMismatch = [...leftNames]
  .filter((name) => rightNames.has(name) && (
    left.entries[name].bytes !== right.entries[name].bytes
    || left.entries[name].sha256 !== right.entries[name].sha256
  ))
  .sort()
  .map((name) => ({
    path: name,
    left: left.entries[name],
    right: right.entries[name],
  }));

const result = {
  status: missing.length || extra.length || hashMismatch.length ? 'DIFFERENT' : 'IDENTICAL',
  left: { root: left.root, fileCount: left.fileCount, bytes: left.bytes },
  right: { root: right.root, fileCount: right.fileCount, bytes: right.bytes },
  missing,
  extra,
  hashMismatch,
};
console.log(JSON.stringify(result, null, 2));
if (result.status !== 'IDENTICAL') process.exitCode = 1;
