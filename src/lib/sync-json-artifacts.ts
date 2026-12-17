import fs from 'fs';
import path from 'path';

function getSafeSlugSegments(slug: unknown) {
  const rawSlug = typeof slug === 'string' ? slug.trim() : '';
  const slugSegments = rawSlug.split('/').filter(Boolean);

  if (
    !rawSlug
    || slugSegments.length === 0
    || slugSegments.some(segment =>
      segment === '.'
      || segment === '..'
      || segment.includes('\\')
      || !/^[^<>:"|?*]+$/.test(segment)
    )
  ) {
    throw new Error(`Invalid post slug for JSON artifact: ${String(slug)}`);
  }

  return slugSegments;
}

function removeIfPresent(target: string) {
  fs.rmSync(target, { recursive: true, force: true });
}

function writeJsonFile(filePath: string, value: unknown) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8');
}

function toSearchPost(post: any) {
  return {
    status: post.status,
    id: post.id,
    slug: post.slug,
    title: post.title,
    language: post.language,
    publishDate: post.publishDate,
    createdAt: post.createdAt,
    postViews: post.postViews || 0,
    thumbnail: post.thumbnail,
    thumbnailMeta: post.thumbnailMeta,
    category: post.category,
    categorySlug: post.categorySlug,
    description: post.description,
    tags: post.tags,
  };
}

export async function writeJsonArtifacts(posts: any[]) {
  const dataDir = path.join(process.cwd(), 'public', 'data');
  const slugSegmentsByPost = posts.map(post => getSafeSlugSegments(post.slug));
  const stagingDir = path.join(dataDir, `.sync-json-staging-${process.pid}-${Date.now()}`);
  const backupDir = path.join(dataDir, `.sync-json-backup-${process.pid}-${Date.now()}`);

  const flowIndex: Record<string, string[]> = {};
  posts.forEach(post => {
    const language = post.language ?? 'ko';
    if (post.category && language === 'ko') {
      const categorySource = post.categorySlug ?? post.category;
      const categoryKey = categorySource.trim().toLowerCase();
      if (!flowIndex[categoryKey]) flowIndex[categoryKey] = [];
      if (!flowIndex[categoryKey].includes(post.slug)) flowIndex[categoryKey].push(post.slug);
    }
  });

  const artifactSpecs = [
    { relativePath: 'posts.json', value: posts },
    {
      relativePath: 'search-posts.json',
      value: posts.filter(post => post.language !== 'en').map(toSearchPost),
    },
    {
      relativePath: 'popular-posts.json',
      value: posts
        .filter(post => post.language !== 'en')
        .map(post => ({
          id: post.id,
          slug: post.slug,
          title: post.title,
          language: post.language,
          publishDate: post.publishDate,
          createdAt: post.createdAt,
          postViews: post.postViews || 0,
          dailyViews: post.dailyViews || {},
        })),
    },
    { relativePath: 'flow-index.json', value: flowIndex },
    ...posts.map((post, index) => ({
      relativePath: path.join(
        post.language === 'en' ? 'en' : 'ko',
        'detail',
        ...slugSegmentsByPost[index],
      ) + '.json',
      value: post,
    })),
  ];

  const relativePaths = new Set<string>();
  for (const spec of artifactSpecs) {
    const normalizedPath = path.normalize(spec.relativePath);
    if (relativePaths.has(normalizedPath)) {
      throw new Error(`Duplicate JSON artifact path: ${spec.relativePath}`);
    }
    relativePaths.add(normalizedPath);
  }

  const operations: Array<{ target: string; backup: string; hadOriginal: boolean }> = [];

  try {
    fs.mkdirSync(stagingDir, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });

    for (const spec of artifactSpecs) {
      writeJsonFile(path.join(stagingDir, spec.relativePath), spec.value);
    }

    for (const spec of artifactSpecs) {
      const target = path.join(dataDir, spec.relativePath);
      const backup = path.join(backupDir, spec.relativePath);
      const hadOriginal = fs.existsSync(target);
      const operation = { target, backup, hadOriginal };
      operations.push(operation);

      if (hadOriginal) {
        fs.mkdirSync(path.dirname(backup), { recursive: true });
        fs.copyFileSync(target, backup);
      }

      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(path.join(stagingDir, spec.relativePath), target);
    }

    console.log('Generated posts.json');
    console.log('Generated search-posts.json');
    console.log('Generated popular-posts.json');
    console.log('Generated flow-index.json');
    console.log(`Generated ${posts.length} detail JSON files.`);
  } catch (error) {
    for (const operation of [...operations].reverse()) {
      try {
        if (operation.hadOriginal && fs.existsSync(operation.backup)) {
          removeIfPresent(operation.target);
          fs.mkdirSync(path.dirname(operation.target), { recursive: true });
          fs.renameSync(operation.backup, operation.target);
        } else if (!operation.hadOriginal) {
          removeIfPresent(operation.target);
        }
      } catch (rollbackError) {
        console.error(`Failed to roll back JSON artifact ${operation.target}:`, rollbackError);
      }
    }
    throw new Error(`JSON artifact transaction failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    removeIfPresent(stagingDir);
    removeIfPresent(backupDir);
  }
}
