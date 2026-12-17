'use client';

import React, { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { readAdminPost } from '@/src/lib/admin-firestore-reader';
import { useAuth } from '@/src/contexts/AuthContext';
import AdminLayout from '../(protected)/layout';

const PostForm = dynamic(() => import('@/src/components/admin/PostForm').then((mod) => mod.PostForm), { ssr: false });

function getPostId(pathname: string | null) {
  const match = pathname?.match(/^\/admin\/posts\/([^/]+)\/edit\/?$/);
  return match ? decodeURIComponent(match[1]) : '';
}

export default function AdminPostEditorFallback() {
  const pathname = usePathname();
  const router = useRouter();
  const { loading: authLoading, isAdmin } = useAuth();
  const id = getPostId(pathname);
  const [initialData, setInitialData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!id) {
      setError('게시글 ID를 확인할 수 없습니다.');
      setLoading(false);
      return;
    }

    if (authLoading || !isAdmin) return;

    let active = true;
    readAdminPost(id)
      .then((post) => {
        if (!active) return;
        if (post) setInitialData(post);
        else setError('게시글을 찾을 수 없습니다.');
      })
      .catch(() => {
        if (active) setError('게시글을 불러오지 못했습니다. 관리자 권한과 Firebase 연결을 확인하세요.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [id, authLoading, isAdmin]);

  if (loading) {
    return <AdminLayout><div className="text-gray-500">Loading...</div></AdminLayout>;
  }
  if (error) {
    return (
      <AdminLayout>
        <div className="space-y-4">
        <p className="text-red-600">{error}</p>
        <button type="button" className="text-blue-600 underline" onClick={() => router.push('/admin/posts')}>
          게시글 목록으로 돌아가기
        </button>
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <div>
      <div className="mb-8 border-b border-gray-200 pb-6">
        <h1 className="text-3xl font-medium tracking-tight text-gray-900">Edit Post</h1>
        <p className="mt-2 text-sm text-gray-500">Firebase Hosting 정적 경로용 편집 셸입니다.</p>
      </div>
      {initialData && <PostForm initialData={initialData} postId={id} />}
      </div>
    </AdminLayout>
  );
}
