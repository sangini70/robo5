import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { signInWithEmailAndPassword, type User } from 'firebase/auth';
import { auth, db } from './firebase';
import { buildSearchToken } from './admin-search';

export type AdminFirestorePost = DocumentData & { id: string };

const ADMIN_DATE_FIELDS = ['createdAt', 'publishDate', 'updatedAt'] as const;

export function normalizeAdminDateValue(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;

  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  if (typeof (value as { toDate?: unknown })?.toDate === 'function') {
    const parsed = (value as { toDate: () => Date }).toDate();
    return parsed instanceof Date && !Number.isNaN(parsed.getTime())
      ? parsed.toISOString()
      : null;
  }

  return null;
}

export function normalizeAdminPostDates<T extends Record<string, any>>(post: T): T {
  const normalized: Record<string, any> = { ...post };

  for (const field of ADMIN_DATE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(post, field)) {
      normalized[field] = normalizeAdminDateValue(post[field]);
    }
  }

  return normalized as T;
}

export type AdminPostPage = {
  posts: AdminFirestorePost[];
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
};

/** Signs in through Firebase Auth; no credential is persisted by this module. */
export async function signInAdmin(email: string, password: string): Promise<User> {
  const credential = await signInWithEmailAndPassword(auth, email, password);
  await assertAdminUser(credential.user);
  return credential.user;
}

/** Uses the Firestore users/{uid}.role contract for administrator access. */
export async function assertAdminUser(user: User = auth.currentUser as User): Promise<User> {
  if (!user) {
    throw new Error('관리자 로그인이 필요합니다.');
  }

  const profile = await getDoc(doc(db, 'users', user.uid));
  const hasAdminRole = profile.exists() && profile.data().role === 'admin';

  if (!hasAdminRole) {
    throw new Error('관리자 권한이 없습니다.');
  }

  return user;
}

function withId(snapshot: QueryDocumentSnapshot<DocumentData>): AdminFirestorePost {
  return normalizeAdminPostDates({ id: snapshot.id, ...snapshot.data() });
}

/** Reads one post. Firestore Rules decide whether a draft is readable. */
export async function readAdminPost(postId: string): Promise<AdminFirestorePost | null> {
  await assertAdminUser();
  const snapshot = await getDoc(doc(db, 'posts', postId));
  return snapshot.exists()
    ? normalizeAdminPostDates({ id: snapshot.id, ...snapshot.data() })
    : null;
}

/** Performs the advisory slug check used by the Emulator-only PostForm path. */
export async function isAdminSlugAvailable(slug: string, currentPostId?: string): Promise<boolean> {
  await assertAdminUser();
  const normalizedSlug = slug.trim();
  if (!normalizedSlug) return false;

  const snapshot = await getDocs(
    query(collection(db, 'posts'), where('slug', '==', normalizedSlug)),
  );
  return !snapshot.docs.some((post) => post.id !== currentPostId);
}

/**
 * Reads the same ten-item cursor window as the existing admin API.
 * The returned snapshot is intentionally kept as the next-page cursor so it
 * is not converted to or reconstructed from user-controlled data.
 */
export async function listAdminPosts(
  cursor: QueryDocumentSnapshot<DocumentData> | null = null,
  pageSize = 10,
): Promise<AdminPostPage> {
  await assertAdminUser();
  const safePageSize = Math.max(1, Math.min(10, Math.floor(pageSize)));
  const constraints: QueryConstraint[] = [
    orderBy('updatedAt', 'desc'),
    orderBy(documentId(), 'desc'),
    limit(safePageSize + 1),
  ];

  if (cursor) {
    constraints.push(startAfter(cursor));
  }

  const snapshot = await getDocs(query(collection(db, 'posts'), ...constraints));
  const pageDocs = snapshot.docs.slice(0, safePageSize);

  return {
    posts: pageDocs.map(withId),
    nextCursor: snapshot.docs.length > safePageSize ? pageDocs[pageDocs.length - 1] ?? null : null,
    hasMore: snapshot.docs.length > safePageSize,
  };
}

/**
 * Uses the existing searchIndex.tokens contract. Candidate filtering remains
 * client-side, matching the current REST implementation's exact title/slug
 * check after ARRAY_CONTAINS_ANY.
 */
export async function searchAdminPosts(searchTerm: string): Promise<AdminFirestorePost[]> {
  await assertAdminUser();
  const normalizedSearch = buildSearchToken(searchTerm);
  const tokens = Array.from(
    new Set(
      searchTerm
        .split(/[\s-]+/)
        .map((value) => buildSearchToken(value))
        .filter(Boolean),
    ),
  ).slice(0, 30);

  if (!normalizedSearch || tokens.length === 0) {
    return [];
  }

  const snapshot = await getDocs(
    query(
      collection(db, 'posts'),
      where('searchIndex.tokens', 'array-contains-any', tokens),
    ),
  );

  return snapshot.docs
    .map(withId)
    .filter((post) => {
      const title = buildSearchToken(post.title);
      const slug = buildSearchToken(post.slug);
      return title.includes(normalizedSearch) || slug.includes(normalizedSearch);
    });
}
