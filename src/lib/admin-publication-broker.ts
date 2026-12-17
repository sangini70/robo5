export type PublicationState =
  | 'saved'
  | 'scheduled'
  | 'requested'
  | 'processing'
  | 'published'
  | 'failed';

export type PublicationStage = 'marker' | 'json' | 'build' | 'hosting' | 'dispatch';

export type PublicationRecord = {
  state: PublicationState;
  requestKey: string;
  attempt: number;
  failedStage?: PublicationStage;
  error?: string;
};

export type PublicationPost = {
  id: string;
  status?: string;
  publishDate?: string | null;
  updatedAt?: string | null;
};

/** Returns the earliest future published post, or null when no marker is needed. */
export function getNextPendingPublicationDate(posts: PublicationPost[], now = new Date()) {
  const candidates = posts
    .filter((post) => String(post.status || '').trim() === 'published')
    .map((post) => post.publishDate ? new Date(post.publishDate) : null)
    .filter((date): date is Date => Boolean(date) && !Number.isNaN(date.getTime()) && date > now)
    .sort((a, b) => a.getTime() - b.getTime());

  return candidates[0]?.toISOString() || null;
}

export function createPublicationRequestKey(postId: string, updatedAt: string | null | undefined) {
  return `${postId}:${updatedAt || 'unknown'}`;
}

export function createPublicationRecord(
  post: PublicationPost,
  now = new Date(),
  previous?: PublicationRecord,
): PublicationRecord {
  const due = post.publishDate ? new Date(post.publishDate) : null;
  const isScheduled = String(post.status || '').trim() === 'published'
    && Boolean(due)
    && !Number.isNaN(due!.getTime())
    && due! > now;
  const requestKey = createPublicationRequestKey(post.id, post.updatedAt);

  if (isScheduled) {
    return { state: 'scheduled', requestKey, attempt: previous?.requestKey === requestKey ? previous.attempt : 0 };
  }

  if (previous?.requestKey === requestKey && ['requested', 'processing', 'published'].includes(previous.state)) {
    return previous;
  }

  return { state: 'requested', requestKey, attempt: (previous?.attempt || 0) + 1 };
}

export function markPublicationProcessing(record: PublicationRecord): PublicationRecord {
  return { ...record, state: 'processing' };
}

export function markPublicationPublished(record: PublicationRecord): PublicationRecord {
  return { ...record, state: 'published', failedStage: undefined, error: undefined };
}

export function markPublicationFailed(
  record: PublicationRecord,
  failedStage: PublicationStage,
  error: string,
): PublicationRecord {
  return { ...record, state: 'failed', failedStage, error };
}

export function canRetryPublication(record: PublicationRecord) {
  return record.state === 'failed';
}

export function shouldDispatchImmediatePublication(post: PublicationPost, now = new Date()) {
  if (String(post.status || '').trim() !== 'published') return false;
  if (!post.publishDate) return true;
  const date = new Date(post.publishDate);
  return !Number.isNaN(date.getTime()) && date <= now;
}

export type MockPublicationResult = {
  state: 'published' | 'failed';
  stages: Record<'json' | 'build' | 'hosting', 'passed' | 'failed'>;
  requestKey: string;
};

/** Local-only pipeline adapter. It never calls GitHub, Firebase, or Hosting. */
export function runMockPublicationPipeline(
  post: PublicationPost,
  options: { failAt?: PublicationStage; now?: Date } = {},
): MockPublicationResult {
  const requestKey = createPublicationRequestKey(post.id, post.updatedAt);
  const stages = {} as Record<PublicationStage, 'passed' | 'failed'>;
  for (const stage of ['json', 'build', 'hosting'] as PublicationStage[]) {
    stages[stage] = options.failAt === stage ? 'failed' : 'passed';
    if (options.failAt === stage) {
      return { state: 'failed', stages, requestKey };
    }
  }
  return { state: 'published', stages, requestKey };
}
