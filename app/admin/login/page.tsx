'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { GoogleAuthProvider, signInWithEmailAndPassword, signInWithPopup, signOut } from 'firebase/auth';
import { useAuth } from '@/src/contexts/AuthContext';
import { auth } from '@/src/firebase';
import { isAdminWriterEmulatorMode } from '@/src/lib/admin-writer-mode';

const googleProvider = new GoogleAuthProvider();

export default function AdminLogin() {
  const router = useRouter();
  const { user, isAdmin, loading } = useAuth();
  const [error, setError] = useState('');
  const [checkingPassword, setCheckingPassword] = useState(false);
  const [testEmail, setTestEmail] = useState('');
  const [testPassword, setTestPassword] = useState('');

  useEffect(() => {
    if (user && isAdmin) {
      router.replace('/admin/posts');
    }
  }, [user, isAdmin, router]);

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center bg-gray-50 text-gray-900">Loading...</div>;
  }

  const handleGoogleLogin = async () => {
    setCheckingPassword(true);
    setError('');

    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: any) {
      console.error('Error signing in with Google:', err);
      setError(err?.message || 'Google 로그인에 실패했습니다.');
    } finally {
      setCheckingPassword(false);
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
    setError('');
  };

  const handleEmulatorLogin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCheckingPassword(true);
    setError('');

    try {
      await signInWithEmailAndPassword(auth, testEmail, testPassword);
    } catch (err: any) {
      console.error('Emulator sign-in failed:', err);
      setError(err?.message || 'Emulator login failed.');
    } finally {
      setCheckingPassword(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50 text-gray-900 font-sans">
      <div className="w-full max-w-md p-8 bg-white rounded-lg shadow-sm border border-gray-200 text-center">
        <h1 className="text-2xl font-medium tracking-tight text-gray-900 mb-6">Admin Login</h1>

        {error && (
          <div className="mb-6 p-3 bg-red-50 border border-red-200 text-red-600 text-sm rounded-md">
            {error}
          </div>
        )}

        {!user ? (
          <div className="space-y-4">
            {isAdminWriterEmulatorMode && (
              <form onSubmit={handleEmulatorLogin} className="space-y-3 text-left">
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-3">
                  Emulator test login only. This form is disabled outside the isolated test project.
                </p>
                <label className="block text-sm text-gray-700">
                  Test email
                  <input
                    type="email"
                    value={testEmail}
                    onChange={(event) => setTestEmail(event.target.value)}
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2"
                    required
                  />
                </label>
                <label className="block text-sm text-gray-700">
                  Test password
                  <input
                    type="password"
                    value={testPassword}
                    onChange={(event) => setTestPassword(event.target.value)}
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2"
                    required
                  />
                </label>
                <button
                  type="submit"
                  disabled={checkingPassword}
                  className="w-full inline-flex items-center justify-center px-8 py-3.5 text-sm font-medium rounded-md text-white bg-amber-700 hover:bg-amber-800 transition-colors disabled:opacity-50"
                >
                  {checkingPassword ? 'Signing in...' : 'Sign in to Emulator'}
                </button>
              </form>
            )}
            <p className="text-sm text-gray-500 font-light">
              Google 계정으로 관리자 로그인해 주세요.
            </p>
            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={checkingPassword}
              className="w-full inline-flex items-center justify-center px-8 py-3.5 text-sm font-medium rounded-md text-white bg-gray-900 hover:bg-gray-800 transition-colors disabled:opacity-50"
            >
              {checkingPassword ? '로그인 중...' : 'Google로 로그인'}
            </button>
          </div>
        ) : isAdmin ? (
          <div>
            <p className="text-sm text-emerald-600 font-medium mb-8">
              이미 관리자 로그인되어 있습니다.
            </p>
            <div className="flex flex-col gap-3">
              <button
                onClick={() => router.push('/admin/posts')}
                className="w-full inline-flex items-center justify-center px-8 py-3.5 text-sm font-medium rounded-md text-white bg-gray-900 hover:bg-gray-800 transition-colors"
              >
                관리자 페이지로 이동
              </button>
              <button
                onClick={handleLogout}
                className="w-full inline-flex items-center justify-center px-8 py-3.5 text-sm font-medium rounded-md text-gray-700 bg-transparent hover:bg-gray-50 transition-colors"
              >
                로그아웃
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-red-600 font-medium">
              관리자 권한이 없는 Google 계정입니다.
            </p>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full inline-flex items-center justify-center px-8 py-3.5 text-sm font-medium rounded-md text-gray-700 bg-transparent hover:bg-gray-50 transition-colors"
            >
              로그아웃
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
