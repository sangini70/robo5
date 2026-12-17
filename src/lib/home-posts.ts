import { getCategoryDisplayName } from '@/src/lib/category';

function formatPostDate(post: any) {
  const dateObj = post.publishDate ? new Date(post.publishDate) : post.createdAt ? new Date(post.createdAt) : new Date();
  const yyyy = dateObj.getFullYear();
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
  const dd = String(dateObj.getDate()).padStart(2, '0');
  const hh = String(dateObj.getHours()).padStart(2, '0');
  const min = String(dateObj.getMinutes()).padStart(2, '0');
  return `${yyyy}.${mm}.${dd} ${hh}:${min}`;
}

export function normalizeHomePosts(posts: any[]) {
  return [...posts]
    .sort((a: any, b: any) => {
      const dateA = a.publishDate ? new Date(a.publishDate) : a.createdAt ? new Date(a.createdAt) : new Date(0);
      const dateB = b.publishDate ? new Date(b.publishDate) : b.createdAt ? new Date(b.createdAt) : new Date(0);
      return dateB.getTime() - dateA.getTime();
    })
    .map((post: any) => ({
      status: post.status,
      id: post.id,
      slug: post.slug,
      title: post.title,
      language: post.language,
      publishDate: post.publishDate,
      createdAt: post.createdAt,
      postViews: post.postViews || 0,
      flowType: post.flowType,
      thumbnail: post.thumbnail,
      thumbnailMeta: post.thumbnailMeta?.alt ? { alt: post.thumbnailMeta.alt } : undefined,
      category: getCategoryDisplayName(post.category, post.categorySlug),
      categorySlug: post.categorySlug,
      description: post.description || post.excerpt || '',
      tags: Array.isArray(post.tags) ? post.tags : [],
      date: formatPostDate(post),
    }));
}
