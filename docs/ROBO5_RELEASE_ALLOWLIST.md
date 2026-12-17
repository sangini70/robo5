# ROBO5 Release Allowlist

Version: 6E-draft
Scope: local review only; no staging, commit, push, Firebase deployment, or GitHub Actions execution was performed.

## Status legend

- `M`: tracked file modified locally
- `D`: tracked file deleted locally; security review required
- `??`: untracked candidate or local artifact
- `INCLUDE-CANDIDATE`: may be staged after review
- `REVIEW`: requires explicit product/security review before staging
- `EXCLUDE`: local/generated/protected material; do not stage automatically

## Product and administrator code

| Path | Git status | Purpose / related feature | Main dependencies | Decision |
|---|---:|---|---|---|
| `app/[...slug]/page.tsx` | M | Korean post pages, tag links, SEO | `src/lib/posts.ts`, `src/lib/tag-slug.ts` | INCLUDE-CANDIDATE |
| `app/en/[...slug]/page.tsx` | M | English post pages and tag links | `src/lib/posts.ts`, `src/lib/tag-slug.ts` | INCLUDE-CANDIDATE |
| `app/tag/[slug]/page.tsx` | M | Tag filtering, canonical, JSON-LD | `src/lib/posts.ts`, `src/lib/tag-slug.ts` | INCLUDE-CANDIDATE |
| `app/page.tsx` | M | Main page lightweight props | `src/lib/home-posts.ts` | INCLUDE-CANDIDATE |
| `app/page/[page]/page.tsx` | M | Pagination pages | `src/lib/posts.ts` | INCLUDE-CANDIDATE |
| `app/search/page.tsx` | M | Search page | `src/components/SearchContent.tsx` | INCLUDE-CANDIDATE |
| `app/layout.tsx` | M | Metadata, favicon, analytics boundary | `public/favicon.svg` | REVIEW |
| `app/admin/login/page.tsx` | M | Firebase Auth login | `src/firebase.ts` | INCLUDE-CANDIDATE |
| `src/contexts/AuthContext.tsx` | ?? | Role-only administrator UI gate | Firebase Auth, `users/{uid}` | REVIEW; Phase 7C security change |
| `app/admin/(protected)/posts/page.tsx` | M | Admin post list/search/pagination | admin reader, auth context | INCLUDE-CANDIDATE |
| `app/admin/(protected)/posts/[id]/edit/page.tsx` | M | Admin edit route | `PostForm.tsx`, admin reader | INCLUDE-CANDIDATE |
| `app/admin/(protected)/settings/page.tsx` | M | Admin settings UI | settings API | REVIEW |
| `app/admin/post-editor/` | ?? | Static admin editor shell | `PostForm.tsx` | INCLUDE-CANDIDATE after file review |
| `app/api/admin/posts/route.ts` | M | Admin CRUD, marker, dispatch, publication record, role-only auth | writer/store/broker/auth | REVIEW; Phase 7C security change |
| `app/api/sync-posts/route.ts` | existing | Legacy unauthenticated client-SDK sync endpoint; no repository caller found | Firebase client SDK | REVIEW; do not enable with stricter public Rules without migration |
| `app/api/admin/backup/posts/route.ts` | M | Admin backup API | server auth, Firestore | REVIEW |
| `app/api/admin/restore/posts/route.ts` | M | Atomic restore and SlugLock contract | restore transaction | REVIEW |
| `app/api/admin/publication-callback/route.ts` | ?? | Signed deployment callback receiver | publication store | INCLUDE-CANDIDATE |
| `app/api/admin/settings/route.ts` | M | Admin settings API | server auth, private settings | REVIEW |
| `src/components/PostCard.tsx` | M | Card rendering and responsive images/tags | `tag-slug.ts`, list thumbnails | INCLUDE-CANDIDATE |
| `src/components/PopularPostsWidget.tsx` | M | Lightweight popular-posts data | `public/data/popular-posts.json` | INCLUDE-CANDIDATE |
| `src/components/SearchContent.tsx` | M | Lightweight search data | `public/data/search-posts.json` | INCLUDE-CANDIDATE |
| `src/components/admin/PostForm.tsx` | M | Admin post editing and Slug checks | reader/writer, Auth | INCLUDE-CANDIDATE |
| `src/lib/tag-slug.ts` | ?? | Stable legacy-compatible tag URLs | tag pages and build script | INCLUDE-CANDIDATE |
| `src/lib/home-posts.ts` | ?? | Main-page list projection | `app/page.tsx` | INCLUDE-CANDIDATE |
| `src/lib/admin-firestore-reader.ts` | ?? | SDK admin reads/search and role-only admin check | Firebase SDK, Rules | REVIEW; Phase 7C security change |
| `src/lib/admin-firestore-writer.ts` | ?? | SDK CRUD and SlugLock transactions | Firebase SDK, Rules | INCLUDE-CANDIDATE |
| `src/lib/admin-publication-broker.ts` | ?? | Publication state contract | publication store | INCLUDE-CANDIDATE |
| `src/lib/admin-publication-store.ts` | ?? | Persistent publication requests | Firestore REST | INCLUDE-CANDIDATE |
| `src/lib/admin-server-auth.ts` | ?? | Server ID-token/role validation | Firebase Auth/Firestore | REVIEW; Phase 7C security change |
| `src/lib/admin-writer-mode.ts` | ?? | Emulator/production writer guard | Firebase runtime | INCLUDE-CANDIDATE |
| `src/lib/firebase-runtime.ts` | ?? | Firebase target/runtime selection | environment variables | INCLUDE-CANDIDATE |
| `src/lib/firestore-restore-transaction.ts` | ?? | Atomic restore/delete with SlugLock | Firestore REST | INCLUDE-CANDIDATE |
| `src/lib/firestore-slug-lock-backfill-rest.ts` | ?? | Lock-only backfill executor | Firestore REST | REVIEW |
| `src/lib/admin-search.ts` | ?? | Admin search index | reader/writer | INCLUDE-CANDIDATE |
| `src/lib/category.ts` | M | Category normalization/filtering | category pages/cards | INCLUDE-CANDIDATE |
| `src/lib/posts.ts` | M | Public data/detail loading | generated JSON | INCLUDE-CANDIDATE |
| `src/lib/firebase.ts` | M | Client Firebase configuration | Auth/Firestore SDK | REVIEW |
| `src/firebase.ts` | M | Client Firebase initialization | Auth/Firestore SDK | REVIEW |

## Build, publication, callback, and verification files

| Path | Git status | Purpose / related feature | Main dependencies | Decision |
|---|---:|---|---|---|
| `.github/workflows/publish-json.yml` | M | Scheduled/manual JSON, build, Hosting, callback flow | all publication scripts | REVIEW |
| `.github/workflows/verify-static-hosting.yml` | ?? | Verification-only workflow | static pipeline scripts | REVIEW |
| `scripts/sync-json.ts` | M | Firestore to public JSON sync | `sync-json-artifacts.ts` | INCLUDE-CANDIDATE |
| `src/lib/sync-json-artifacts.ts` | M | Atomic JSON artifact generation | public data contract | INCLUDE-CANDIDATE |
| `scripts/build-static-public.mjs` | ?? | Public static build and tag params | Next.js, `tag-slug.ts` | INCLUDE-CANDIDATE |
| `scripts/build-static-admin.mjs` | ?? | Admin static shell build | admin routes | INCLUDE-CANDIDATE |
| `scripts/assemble-admin-hosting.mjs` | ?? | Admin/public Hosting assembly | static outputs | INCLUDE-CANDIDATE |
| `scripts/verify-static-public-pipeline.mjs` | ?? | Public pipeline regression | build/static output | INCLUDE-CANDIDATE |
| `scripts/verify-static-hosting-pipeline.mjs` | ?? | Full Hosting staging verification | public/admin assembly | INCLUDE-CANDIDATE |
| `scripts/compare-static-manifests.mjs` | ?? | Exact path/size/SHA-256 comparison | Node fs/crypto | INCLUDE-CANDIDATE |
| `scripts/create-publication-artifact-manifest.mjs` | ?? | Published artifact post-version manifest | `public/data/posts.json` | INCLUDE-CANDIDATE |
| `scripts/generate-publication-callback-payload.mjs` | ?? | Firestore request to artifact-bound payload | service-account OAuth, manifest | INCLUDE-CANDIDATE |
| `scripts/send-publication-callbacks.mjs` | ?? | HMAC callback sender/retry | callback receiver | INCLUDE-CANDIDATE |
| `scripts/verify-publication-callback-config.mjs` | ?? | Complete-mode gate | Workflow secrets/vars | INCLUDE-CANDIDATE |
| `scripts/verify-publication-callback-sender.mjs` | ?? | Sender mock test | local HTTP mock | INCLUDE-CANDIDATE |
| `scripts/verify-publication-callback-payload.mjs` | ?? | Payload/version binding mock test | synthetic fixture | INCLUDE-CANDIDATE |
| `scripts/verify-publication-callback-emulator.mjs` | ?? | Callback receiver Emulator test | Auth/Firestore Emulator | INCLUDE-CANDIDATE |
| `scripts/verify-publication-persistence-emulator.mjs` | ?? | Publication record persistence test | Firestore Emulator | INCLUDE-CANDIDATE |
| `scripts/verify-publication-restart-emulator.mjs` | ?? | Restart recovery test | publication store | INCLUDE-CANDIDATE |
| `scripts/verify-publication-api-persistence-emulator.mjs` | ?? | API persistence test | admin API/Emulator | INCLUDE-CANDIDATE |
| `scripts/verify-publication-broker-emulator.mjs` | ?? | Broker state/failure test | mock publication adapter | INCLUDE-CANDIDATE |
| `scripts/verify-firebase-targets.mjs` | ?? | Project/Database/Hosting gate | Firebase config | INCLUDE-CANDIDATE |
| `scripts/verify-firebase-target-fixtures.mjs` | ?? | Target-gate negative fixtures | target verifier | INCLUDE-CANDIDATE |
| `scripts/generate-list-thumbnails.mjs` | ?? | Approved responsive list images | existing originals | INCLUDE-CANDIDATE |
| `scripts/serve-static-preview.mjs` | ?? | Local preview only | staging output | EXCLUDE unless explicitly needed |
| `scripts/prepare-image-quality-comparison.mjs` | ?? | Local image comparison only | original/derived images | EXCLUDE |
| `scripts/seed-admin-emulator-browser.ts` | ?? | Emulator synthetic seed | Auth/Firestore Emulator | INCLUDE-CANDIDATE |
| `scripts/seed-publication-restart-emulator.mjs` | ?? | Restart fixture | Emulator | INCLUDE-CANDIDATE |
| `scripts/verify-admin-firestore-reader-emulator.ts` | ?? | Reader regression | Emulator | INCLUDE-CANDIDATE |
| `scripts/verify-admin-firestore-writer-emulator.ts` | ?? | Writer regression | Emulator | INCLUDE-CANDIDATE |
| `scripts/verify-admin-firestore-slug-locks-emulator.ts` | ?? | SlugLock regression | Emulator | INCLUDE-CANDIDATE |
| `scripts/verify-admin-rest-slug-locks-emulator.ts` | ?? | REST SlugLock regression | Emulator REST | INCLUDE-CANDIDATE |
| `scripts/verify-admin-restore-slug-locks-emulator.ts` | ?? | Restore regression | restore transaction | INCLUDE-CANDIDATE |
| `scripts/verify-admin-role-escalation-emulator.ts` | ?? | Role escalation protection | Rules/Emulator | INCLUDE-CANDIDATE |
| `scripts/verify-admin-firestore-backfill-emulator.ts` | ?? | Backfill regression | SDK/Emulator | REVIEW |
| `scripts/verify-rest-slug-lock-backfill-emulator.ts` | ?? | REST backfill regression | REST/Emulator | REVIEW |
| `scripts/verify-phase7e-security-emulator.ts` | ?? | Phase 7E future-post, stats-write, and publicationRequests denial assertions | Auth/Firestore Emulator | INCLUDE-CANDIDATE |

## Configuration, data, and documentation review

| Path | Git status | Purpose / related feature | Decision |
|---|---:|---|---|
| `firestore.rules` | M | Auth/role/data protection | REVIEW; separate approval |
| `REFERENCE/FIRESTORE_PRODUCTION_RULES_2026-12-15.txt` | ?? | Read-only production Rules preservation snapshot | REVIEW; preserve, never deploy as generated output |
| `firebase.emulator.json` | ?? | Emulator-only target configuration | INCLUDE-CANDIDATE after target review |
| `firebase-hosting/firebase.json` | ?? | Hosting target/configuration | REVIEW |
| `docs/PUBLISH_FLOW.md` | M | Publication contract documentation | REVIEW |
| `docs/ROBO5_RELEASE_READINESS.md` | M | Release and security gate status | REVIEW; Phase 7C update |
| `docs/ROBO5_RELEASE_ALLOWLIST.md` | M | File-level release scope | REVIEW; Phase 7C update |
| `.gitignore` | M | Secret/generated output protection | REVIEW |
| `public/favicon.svg` | ?? | Favicon asset | INCLUDE-CANDIDATE |
| `public/data/popular-posts.json` | ?? | Lightweight public widget data | INCLUDE-CANDIDATE per JSON contract |
| `public/data/search-posts.json` | ?? | Lightweight search data | INCLUDE-CANDIDATE per JSON contract |
| `public/data/settings.json` | D | Historical sensitive settings exposure | REVIEW; security approval required |
| `public/data/` other generated JSON | existing/varies | Public publication artifacts | follow existing publication contract |
| `public/thumbnails/` | existing/varies | Original and approved derived images | preserve; do not bulk replace |
| `ROBO5_HANDOVER_2026-11-11.md` | ?? | Project handover | REVIEW |
| `ROBO5_ADMIN_SYSTEM_HANDOVER_2026-11-12.md` | ?? | Admin handover | REVIEW |
| `REFERENCE/` | ?? | User/reference material | preserve; separate review |

## Explicit exclusions

The following are not release candidates without separate approval:

- `firebase-hosting/public/` current deployed candidate
- `firebase-static-out/`
- `firebase-admin-static-out/`
- `firebase-admin-emulator-static-out/`
- `firebase-admin-emulator-hosting/`
- `.phase3u-public-validation/`
- `.phase4a-hosting-staging*/`
- `.phase4b-previous-hosting-public/`
- `.static-public-work-*/`
- `quality-compare/`
- `tsconfig.tsbuildinfo`
- private settings, service-account material, tokens, and backups

## Required release gate

No file may be staged from this document until:

1. the current source passes TypeScript and build/static verification;
2. the final staging copy matches its deployment candidate file-for-file and SHA-256-for-SHA-256;
3. `firestore.rules`, authentication changes, generated JSON, and Workflow changes receive separate review;
4. production Firebase, GitHub Secrets, callback server, and rollback approval are explicitly confirmed.
