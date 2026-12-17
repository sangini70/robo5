import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const WIDTHS = [320, 640, 960];
const QUALITY_BY_WIDTH = new Map([
  [320, 90],
  [640, 90],
  [960, 85],
]);

export async function generateListThumbnails(inputDir, outputDir) {
  await fs.mkdir(outputDir, { recursive: true });
  const entries = await fs.readdir(inputDir, { withFileTypes: true });
  const sourceFiles = entries
    .filter((entry) => entry.isFile() && /\.webp$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort();

  let generated = 0;
  for (const fileName of sourceFiles) {
    const sourcePath = path.join(inputDir, fileName);
    const sourceBuffer = await fs.readFile(sourcePath);
    const stem = fileName.replace(/\.webp$/i, '');
    for (const width of WIDTHS) {
      const targetPath = path.join(outputDir, `${stem}-${width}.webp`);
      await sharp(sourceBuffer)
        .resize({ width, fit: 'cover', position: 'attention' })
        .webp({ quality: QUALITY_BY_WIDTH.get(width) })
        .toFile(targetPath);
      generated += 1;
    }
  }

  return { sourceFiles: sourceFiles.length, generated };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inputDir = path.resolve(process.argv[2] || path.join(process.cwd(), 'public', 'thumbnails'));
  const outputDir = path.resolve(process.argv[3] || path.join(inputDir, 'list'));
  const result = await generateListThumbnails(inputDir, outputDir);
  console.log(JSON.stringify({ inputDir, outputDir, ...result }));
}
