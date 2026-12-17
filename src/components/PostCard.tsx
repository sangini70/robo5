import React from 'react';
import Link from 'next/link';
import { PostCardTracking } from '@/src/components/PostCardTracking';
import { getCategoryDisplayName } from '@/src/lib/category';
import { getTagSlug } from '@/src/lib/tag-slug';

interface PostCardProps {
  post: any;
}

function getListThumbnailSources(thumbnail: unknown) {
  const raw = typeof thumbnail === 'string' ? thumbnail.trim() : '';
  const match = raw.match(/^(?:https:\/\/robo-advisor\.kr)?\/thumbnails\/([^/?#]+)\.webp(?:[?#].*)?$/i);
  if (!match) {
    return { src: raw, mobile: undefined, desktop: undefined, wide: undefined };
  }

  const fileStem = match[1];
  return {
    mobile: `/thumbnails/list/${fileStem}-320.webp`,
    desktop: `/thumbnails/list/${fileStem}-640.webp`,
    wide: `/thumbnails/list/${fileStem}-960.webp`,
  };
}

export function PostCard({ post }: PostCardProps) {
  const trackingId = `post-card-${post.id ?? post.slug}`;
  const categoryLabel = getCategoryDisplayName(post.category, post.categorySlug);
  const postHref = post.language === 'en' ? `/en/${post.slug}` : `/${post.slug}`;
  const thumbnailSources = getListThumbnailSources(post.thumbnail);

  return (
    <article id={trackingId} className="group cursor-pointer flex flex-col">
      <PostCardTracking postId={post.id} trackingId={trackingId} slug={post.slug} />
      <Link href={postHref} className="block w-full aspect-[4/3] bg-gray-100 overflow-hidden mb-6 relative rounded-sm">
        {post.thumbnail && (
          <picture>
            {thumbnailSources.wide && (
              <source media="(min-width: 1440px), (min-width: 768px) and (min-resolution: 2dppx)" srcSet={thumbnailSources.wide} />
            )}
            {thumbnailSources.desktop && (
              <source media="(min-width: 768px)" srcSet={thumbnailSources.desktop} />
            )}
            <img
              src={thumbnailSources.mobile || post.thumbnail}
              alt={post.thumbnailMeta?.alt?.trim() || post.title}
              className="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-opacity duration-300"
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
            />
          </picture>
        )}
        <div className="absolute inset-0 border border-black/5 opacity-0 group-hover:opacity-100 transition-opacity duration-300"></div>
      </Link>
      
      <div className="flex justify-between items-start mb-3 gap-4">
        <h3 className="text-xl font-medium tracking-tight text-gray-900 group-hover:text-black transition-colors line-clamp-2">
          <Link href={postHref}>
            {post.title}
          </Link>
        </h3>
        {categoryLabel && (
          <span className="text-xs text-gray-500 font-medium tracking-[0.2em] uppercase shrink-0 mt-1">
            {categoryLabel}
          </span>
        )}
      </div>
      
      <p className="text-sm text-gray-600 font-light leading-relaxed line-clamp-2 mb-4">
        {post.description}
      </p>
      
      <div className="mt-auto flex items-center justify-between">
        <div className="flex gap-2 flex-wrap">
          {post.tags && post.tags.map((tag: string) => (
            <Link 
              key={tag} 
              href={`/tag/${getTagSlug(tag)}`}
              className="text-xs text-gray-400 hover:text-gray-900 transition-colors focus:outline-none focus:underline active:text-gray-600"
            >
              #{tag}
            </Link>
          ))}
        </div>
        <time dateTime={post.date} className="text-xs text-gray-400 font-light">
          {post.date}
        </time>
      </div>
    </article>
  );
}
