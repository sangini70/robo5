import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  updateDoc,
  where,
  Timestamp,
  type DocumentData,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { buildSearchIndex } from './admin-search';
import { assertAdminUser } from './admin-firestore-reader';
import { assertAdminWriterEmulatorMode } from './admin-writer-mode';

export type AdminPostWriteInput = Record<string, unknown> & {
  title: string;
  slug: string;
  content: string;
  status: 'draft' | 'published' | 'scheduled';
};

function requireAdminUid() {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('관리자 로그인이 필요합니다.');
  return uid;
}

async function assertSlugAvailable(slug: string, currentId?: string) {
  const normalizedSlug = slug.trim();
  const snapshot = await getDocs(query(collection(db, 'posts'), where('slug', '==', normalizedSlug)));
  const conflict = snapshot.docs.some((post) => post.id !== currentId);
  if (conflict) throw new Error('이미 사용 중인 slug입니다.');
}

/** Return the deterministic, URL-safe lock document ID for a slug. */
export function getSlugLockKey(slug: string) {
  return encodeURIComponent(slug.trim().toLowerCase());
}

export type SlugLockBackfillResult = {
  postId: string;
  slug: string;
  slugKey: string;
  action: 'created' | 'skipped-existing';
};

/** Creates only a missing lock in the isolated Client SDK transaction path. */
export async function backfillAdminSlugLock(
  postId: string,
  expectedSlug?: string,
  expectedUpdatedAt?: string,
): Promise<SlugLockBackfillResult> {
  assertAdminWriterEmulatorMode();
  await assertAdminUser();
  const postRef = doc(db, 'posts', postId);

  return runTransaction(db, async (transaction) => {
    const postSnapshot = await transaction.get(postRef);
    if (!postSnapshot.exists()) throw new Error(`Post does not exist: ${postId}.`);
    const post = postSnapshot.data();
    const slug = typeof post.slug === 'string' ? post.slug.trim() : '';
    if (!slug) throw new Error(`Post has no valid slug: ${postId}.`);
    if (expectedSlug && expectedSlug.trim() !== slug) throw new Error(`Post slug changed since dry-run: ${postId}.`);

    const updatedAt = post.updatedAt instanceof Timestamp ? post.updatedAt.toDate().toISOString() : '';
    if (expectedUpdatedAt && expectedUpdatedAt !== updatedAt) {
      throw new Error(`Post updatedAt changed since dry-run: ${postId}.`);
    }

    const slugKey = getSlugLockKey(slug);
    const lockRef = doc(db, 'slugLocks', slugKey);
    const lockSnapshot = await transaction.get(lockRef);
    if (lockSnapshot.exists()) {
      const lock = lockSnapshot.data();
      if (lock.postId !== postId || lock.slug !== slug || lock.slugKey !== slugKey) {
        throw new Error(`Existing slug lock is inconsistent or owned by another post: ${slug}.`);
      }
      return { postId, slug, slugKey, action: 'skipped-existing' };
    }

    transaction.set(lockRef, makeSlugLock(slug, postId, post.updatedAt instanceof Timestamp ? post.updatedAt : Timestamp.now()));
    return { postId, slug, slugKey, action: 'created' };
  });
}

function getSlugLockRef(slug: string) {
  return doc(db, 'slugLocks', getSlugLockKey(slug));
}

function makeSlugLock(slug: string, postId: string, now: Timestamp) {
  return {
    slug: slug.trim(),
    slugKey: getSlugLockKey(slug),
    postId,
    updatedAt: now,
  };
}

function makeSearchIndex(input: Pick<AdminPostWriteInput, 'title' | 'slug'>) {
  return buildSearchIndex(input.title, input.slug);
}

/** Creates a complete, Rules-valid draft using the signed-in admin UID. */
export async function createAdminPost(postId: string, input: AdminPostWriteInput) {
  assertAdminWriterEmulatorMode();
  const user = await assertAdminUser();
  const now = Timestamp.now();
  await assertSlugAvailable(input.slug);

  const data: DocumentData = {
    ...input,
    authorId: user.uid,
    createdAt: now,
    updatedAt: now,
    titleHistory: Array.isArray(input.titleHistory) ? input.titleHistory : [],
    searchIndex: makeSearchIndex(input),
  };

  const postRef = doc(db, 'posts', postId);
  const lockRef = getSlugLockRef(input.slug);

  await runTransaction(db, async (transaction) => {
    const postSnapshot = await transaction.get(postRef);
    const lockSnapshot = await transaction.get(lockRef);

    if (postSnapshot.exists()) throw new Error('Post ID is already in use.');
    if (lockSnapshot.exists()) throw new Error('Slug is already reserved.');

    transaction.set(postRef, data);
    transaction.set(lockRef, makeSlugLock(input.slug, postId, now));
  });
  return { id: postId, ...data };
}

/**
 * Reads and updates only the changed fields. Immutable identity fields and a
 * past published date are kept from the stored document.
 */
export async function updateAdminPost(postId: string, input: AdminPostWriteInput) {
  assertAdminWriterEmulatorMode();
  await assertAdminUser();
  await assertSlugAvailable(input.slug, postId);
  const ref = doc(db, 'posts', postId);

  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists()) throw new Error('게시글을 찾을 수 없습니다.');

    const existing = snapshot.data();
    const previousSlug = typeof existing.slug === 'string' ? existing.slug : '';
    const previousLockRef = getSlugLockRef(previousSlug);
    const nextLockRef = getSlugLockRef(input.slug);
    const previousLockSnapshot = previousLockRef.path === nextLockRef.path
      ? await transaction.get(nextLockRef)
      : await transaction.get(previousLockRef);
    const nextLockSnapshot = previousLockRef.path === nextLockRef.path
      ? previousLockSnapshot
      : await transaction.get(nextLockRef);

    if (nextLockSnapshot.exists() && nextLockSnapshot.data().postId !== postId) {
      throw new Error('Slug is already reserved.');
    }
    const changes: DocumentData = {
      ...input,
      updatedAt: Timestamp.now(),
      searchIndex: makeSearchIndex(input),
    };
    delete changes.authorId;
    delete changes.createdAt;

    if (
      existing.status === 'published' &&
      existing.publishDate instanceof Timestamp &&
      existing.publishDate.toMillis() <= Date.now()
    ) {
      changes.publishDate = existing.publishDate;
    }

    if (existing.title !== input.title) {
      const history = Array.isArray(existing.titleHistory) ? existing.titleHistory : [];
      changes.titleHistory = [
        ...history,
        { oldTitle: existing.title, newTitle: input.title, changedAt: new Date().toISOString() },
      ];
    } else if (Array.isArray(existing.titleHistory)) {
      changes.titleHistory = existing.titleHistory;
    }

    transaction.update(ref, changes);
    if (previousLockRef.path !== nextLockRef.path && previousLockSnapshot.exists()) {
      transaction.delete(previousLockRef);
    }
    transaction.set(nextLockRef, makeSlugLock(input.slug, postId, changes.updatedAt));
    return { id: postId, ...existing, ...changes };
  });
}

/** Deletes a post and releases its lock in the same transaction. */
export async function deleteAdminPost(postId: string) {
  assertAdminWriterEmulatorMode();
  await assertAdminUser();
  const postRef = doc(db, 'posts', postId);

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(postRef);
    if (!snapshot.exists()) return;

    const slug = snapshot.data().slug;
    if (typeof slug !== 'string' || !slug.trim()) {
      transaction.delete(postRef);
      return;
    }

    const lockRef = getSlugLockRef(slug);
    const lockSnapshot = await transaction.get(lockRef);
    transaction.delete(postRef);
    if (lockSnapshot.exists() && lockSnapshot.data().postId === postId) {
      transaction.delete(lockRef);
    }
  });
}
