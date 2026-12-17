import { Metadata } from 'next';
import { HomeContent } from '@/src/components/HomeContent';
import { getPostsFromJson } from '@/src/lib/posts';
import { normalizeHomePosts } from '@/src/lib/home-posts';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  alternates: {
    canonical: 'https://robo-advisor.kr/',
    languages: {
      'ko-KR': 'https://robo-advisor.kr/',
      'en-US': 'https://robo-advisor.kr/en',
      'x-default': 'https://robo-advisor.kr/',
    },
  },
};

export default function Home() {
  const posts = normalizeHomePosts(
    getPostsFromJson().filter((post: any) => post.language === 'ko')
  );
  const homepagePostsCount = 4;
  const pageSize = 8;
  const totalPages = Math.max(1, 1 + Math.ceil(Math.max(0, posts.length - homepagePostsCount) / pageSize));

  return <HomeContent page={1} totalPages={totalPages} initialPosts={posts} />;
}
