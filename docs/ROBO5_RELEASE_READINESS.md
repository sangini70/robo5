# ROBO5 Release Readiness

Status: CONDITIONAL / local release candidate only
Date: 2026-12-15 (Asia/Seoul)

## 1. Current completion state

The Phase 6F local integration result is complete for isolated validation. No
production Firebase deployment, GitHub Actions execution, commit, push, or
operational data change was performed.

Evidence:

- Independent Next.js build: PASS, exit code 0.
- Public static build: PASS, exit code 0.
- Admin static build: PASS, exit code 0.
- Public pipeline verification: PASS, exit code 0.
- Hosting integration verification: PASS, exit code 0; deployment was NOT_RUN.
- `git diff --check`: PASS, exit code 0.
- `actionlint`: PASS, version 1.7.12, 2 workflow files checked, 0 errors,
  0 warnings, exit code 0. The independently downloaded Windows binary ZIP
  matched the official SHA-256 checksum.

The build logs are retained in the Phase 6F independent build directory:

`C:/Users/USER/AppData/Local/Temp/robo5-phase6e1-build-20261214-231308/`

## 2. Final release candidate

Candidate path:

`D:/ROBO5/.phase6f-release-candidate`

Recorded candidate facts:

- 3,470 files.
- 106,309,973 bytes.
- 160 sitemap URLs.
- Public staging to candidate: 3,108 files compared, 0 missing, 0 SHA-256 mismatches.
- Source comparison: 122 app/src/scripts/config files compared, 0 mismatches.
- Admin assets included: `admin/`, `admin-assets/_next/`, and
  `admin-capabilities.json`.
- Candidate security scan found no service-account key patterns,
  `adminPassword`, `private-data`, or `settings.json` files.

`firebase-hosting/public` was not replaced.

## 3. Git allowlist and review gates

The file-level allowlist is maintained in:

`docs/ROBO5_RELEASE_ALLOWLIST.md`

The following require separate review or approval before staging:

- `firestore.rules`.
- Authentication and admin settings routes.
- `public/data/settings.json` deletion and historical credential exposure.
- `publish-json.yml` and Hosting deployment changes.
- Generated JSON and public image artifacts.
- Callback secrets, callback endpoint, and production Firebase credentials.

`git add -A`, commit, and push were not performed.

## 4. Workflow readiness

`publish-json.yml` retains manual dispatch and the 15-minute schedule. The
workflow currently gates Firebase targets, pending publication, JSON sync,
static public/admin builds, callback configuration, Hosting deployment, and
callback transmission.

The following behavior is locally verified or statically confirmed:

- JSON/build failure gates later stages.
- Firebase target verification is called before publication work.
- Callback payload generation binds the publication request to an artifact
  version.
- Callback configuration can block complete mode when URL or secret material
  is absent.
- Deployment success and callback processing are represented separately.

The following remains unverified:

- GitHub-hosted runner execution.
- Production Firebase Hosting deployment.
- Production callback HTTPS endpoint and secret registration.

The local Workflow review is complete. GitHub-hosted runner behavior and
production execution remain unverified.

The current `publish-json.yml` declares `workflow_dispatch` and a 15-minute
schedule. It does not declare a `push` trigger, so a normal Git push does not
start this workflow. The `verify-static-hosting.yml` workflow is manual-only.

## 5. Production transition separation

### A. Public static site

1. Review the allowlist and approve only the required product, workflow, and
   generated-artifact files.
2. Confirm the Firebase project, Hosting site, service account, and rollback
   candidate.
3. Run the target and secret preflight on the approved runner.
4. Generate JSON, build public/admin artifacts, verify the manifest, and deploy
   only after all gates pass.
5. Verify representative URLs, sitemap, canonical, JSON-LD, and asset loading.

The current workflow builds the public site and admin shell in the same Hosting
deployment job. A public-only deployment must not be assumed until that
coupling is separately approved and verified.

### B. Admin and publication broker

1. Select and approve the server runtime for the broker.
2. Register production HTTPS callback URL and HMAC secret through the approved
   secret store.
3. Confirm Firebase Auth admin account and `users/{uid}.role == admin`.
4. Compare production Rules with the reviewed isolated Rules.
5. Run Emulator and staging callback/retry tests again in the release runner.
6. Enable operational access only after rollback and failure-recovery checks.

The broker must not be exposed as operationally complete while its runtime,
callback endpoint, secrets, and deployment evidence are absent.

### D. Phase 7C security rules status

The production Rules snapshot is preserved at:

`REFERENCE/FIRESTORE_PRODUCTION_RULES_2026-12-15.txt`

The local review proposal now uses only authenticated
`users/{uid}.role == 'admin'` authorization. The verified-email and hardcoded
UID administrator exceptions were removed from the local Rules and the
administrator UI, SDK reader, and server API checks.

The local proposal also blocks client-side statistics-only writes unless the
caller is an administrator and limits that path to the three incrementing
counters. The public read condition rejects draft/scheduled documents and
published documents whose non-null `publishDate` is in the future, while
preserving missing or null `publishDate` compatibility.

This is an isolated proposal only. The production Rules were not published.
Before any Rules deployment, test the query shapes used by `app/api/sync-posts`
and the public/administrator readers because Firestore Rules are not filters:
a query must be provably safe for every possible returned document.

`slugLocks` remains an administrator-only client contract in the local Rules.
`publicationRequests` remains client-denied by default and server-only; Admin
SDK/OAuth server access bypasses Firestore Rules and must instead be protected
by server authentication and IAM.

### E. Phase 7D verification status

The Java 21 executable exists at
`C:/Program Files/Eclipse Adoptium/jdk-21.0.12.101-hotspot/bin/java.exe` and
`java -version` succeeds. Firebase CLI can start the isolated Firestore/Auth
Emulators only on alternate ports in the approved independent execution
context; the existing test scripts still target the original ports, which the
CLI reports as unavailable/taken. The required Rules assertions therefore
remain `UNVERIFIED` rather than being treated as PASS.

No repository caller of `app/api/sync-posts/route.ts` was found. The route was
not re-developed. Its unauthenticated client-SDK query is not a valid proof of
compatibility with the stricter future-date read rule, so it remains a
separate deprecation or server-only migration gate before production Rules
deployment.

### C. Runtime and Spark boundary

No approved production deployment configuration for a Next.js server, Cloud
Functions, or Cloud Run was found in the reviewed repository. The existing
Next.js route handlers are reusable broker code, but their presence is not
evidence of an operational server runtime.

Firebase Spark can retain the static Hosting/Auth/Firestore components within
their no-cost quotas, but Cloud Functions and other paid Google Cloud products
are unavailable on Spark; linking billing upgrades the project to Blaze. See
the [Firebase pricing plans](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans)
and [Firebase pricing](https://firebase.google.com/pricing). Therefore a full
server broker with an HTTPS callback cannot be declared Spark-only without an
approved external runtime. Firebase also documents Hosting integration with
Cloud Functions/Cloud Run as a serverless option, subject to that billing
boundary in this project context ([Hosting serverless overview](https://firebase.google.com/docs/hosting/serverless-overview)).

The public static site can remain independently reviewable and deployable as
an artifact, but the current workflow builds public and admin artifacts in the
same Hosting deployment job. Public-only deployment is therefore a separate
workflow decision, not an implied capability of the current file.

## 6A. Broker environment and secret contract

The server runtime must provide these environment variables without exposing
their values to the browser or static artifacts:

- `FIREBASE_CLIENT_EMAIL`
- `FIREBASE_PRIVATE_KEY`
- `FIREBASE_PROJECT_ID`
- `FIREBASE_DATABASE_ID`
- `GITHUB_TOKEN`
- `GITHUB_OWNER`, `GITHUB_REPO`, `GITHUB_WORKFLOW_FILE`, `GITHUB_BRANCH`
- `ROBO5_PUBLICATION_MODE`
- `ROBO5_PUBLICATION_CALLBACK_ACCESS_TOKEN`
- `ROBO5_PUBLICATION_CALLBACK_SECRET`

Emulator-only variables remain isolated to local verification:
`ROBO5_EMULATOR_MODE`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, and
`NEXT_PUBLIC_FIREBASE_DATABASE_ID`.

The current Workflow requires these GitHub Actions Secrets:

- `FIREBASE_CLIENT_EMAIL`
- `FIREBASE_PRIVATE_KEY`
- `FIREBASE_PROJECT_ID`
- `FIREBASE_SERVICE_ACCOUNT_ROBO5_PUBLIC_HOSTING`
- `ROBO5_PUBLICATION_CALLBACK_URL`
- `ROBO5_PUBLICATION_CALLBACK_SECRET`

It also reads the Actions Variable `FIREBASE_DATABASE_ID`. The built-in
`GITHUB_TOKEN` is supplied by GitHub Actions and is not a manually copied
repository secret. Complete publication mode must remain disabled until the
approved HTTPS route `/api/admin/publication-callback`, access token, and HMAC
secret are configured consistently.

## 6B. Operator console sequence

1. Firebase Console: select the intended project, confirm Hosting site
   `robo5-public-hosting`, confirm Spark billing status, and verify no
   unapproved Cloud Billing link.
2. Firebase Console → Authentication → Users: confirm the administrator
   account. Then Firestore Database → `users/{uid}`: confirm
   `role == admin`; do not alter Rules in this preparation step.
3. GitHub repository → Settings → Secrets and variables → Actions: register
   only the approved Secrets and the `FIREBASE_DATABASE_ID` Variable listed
   above. Use an approved Environment if production protection is required.
4. Deploy the approved broker to an HTTPS runtime chosen by the operator, then
   register its callback URL and matching secret. Keep the values out of logs,
   browser code, and generated artifacts.
5. Confirm the target preflight, release allowlist, rollback artifact, and
   branch/workflow permissions. Only then separately approve public deployment
   and admin/broker activation.

The current workflow's scheduled path is restricted to `main` by its job
conditions. Manual dispatch also requires the selected ref to satisfy the
same target conditions. No push-triggered deployment is currently configured.

## 6. Operator actions required

Before any production action, the operator must:

1. Confirm the Firebase Auth administrator account and revoke or rotate any
   credential that may have appeared in historical public settings.
2. Confirm the Firestore admin role and prevent unauthorized role changes.
3. Review `firestore.rules` separately; do not deploy unreviewed Rules.
4. Register only the required GitHub Secrets and Variables, without printing
   their values.
5. Choose the broker runtime and confirm whether its billing prerequisites are
   acceptable. Do not enable Blaze without explicit approval.
6. Confirm callback HTTPS URL, HMAC secret, target project, Database ID, and
   Hosting site.
7. Approve the release allowlist, deployment, and rollback independently.

## 7. Rollback

If any pre-deploy gate fails, retain the current Hosting output and do not
deploy. If a deployment is approved and later fails validation, restore the
previously approved Hosting artifact from its preserved candidate/backup after
confirming its manifest, then re-run URL and security checks. Publication
records must not be marked complete without evidence for the corresponding
artifact version.

## 8. Final decision

- Standards: CONDITIONAL PASS for isolated local evidence.
- Spec: CONDITIONAL PASS for the reviewed release candidate.
- Production readiness: BLOCKED pending production secret/callback setup,
  approved broker runtime, Rules review and Emulator evidence, `sync-posts`
  compatibility disposition, operator approval, and an approved
  deployment/rollback runbook.

No production transition is authorized by this document.

Phase 7D evidence:

- `npx tsc --noEmit`: PASS, exit code 0.
- Role escalation Emulator test: PASS, exit code 0; normal user role
  escalation was denied.
- Publication broker regression: PASS, exit code 0.
- Reader/Writer/SlugLock full SDK run: BLOCKED/UNVERIFIED after the reader
  fixture reported `관리자 권한이 없습니다.` and the subsequent run hit the
  Windows `spawn EPERM`/Emulator process boundary. No production data was
  used.
- Final `.phase7d-release-candidate` was not generated because the required
  Emulator security assertions and sync-posts disposition are incomplete.

## Phase 7E evidence (2026-12-15)

The Reader failure was a test-fixture/environment problem, not a Rules
weakening requirement. The test imported the Firebase runtime before the
Emulator project and Database ID were supplied, so the fixture did not
consistently target `robo5-admin-emulator`. The corrected isolated run sets
the Emulator project, Database ID, Auth URL, and Firestore port before the
test process starts.

- Reader: PASS, exit code 0.
- Writer: PASS, exit code 0.
- SDK SlugLock: PASS, exit code 0.
- Role escalation: PASS, exit code 0.
- Phase 7E security assertions (future-post reads, non-admin statistics write,
  and `publicationRequests` read/write): PASS, exit code 0.
- TypeScript after the Phase 7E test changes: PASS, exit code 0.
- Independent `npm run build`: PASS, exit code 0. The build completed after
  5m 7s of compilation; stale webpack pack-cache recovery warnings were
  observed, but compilation, type checking, and static page generation
  completed successfully.
- `node scripts/verify-static-hosting-pipeline.mjs`: PASS, exit code 0.
  JSON generation, public build, admin build, assembly, security scan, and
  failure-gate probe all passed; deployment remained `NOT_RUN`. The retained
  staging output contained 3,470 files and 106,346,079 bytes.

The staging output was copied to
`.phase7e-release-candidate`. `scripts/compare-static-manifests.mjs` reported
`IDENTICAL`, with 3,470 files, 106,346,079 bytes, no missing paths, no extra
paths, and no SHA-256 mismatches. The Phase 6F candidate and current
`firebase-hosting/public` were not changed.

`app/api/sync-posts/route.ts` was not modified. No repository caller,
Workflow reference, or internal `/api/sync-posts` call was found. The route is
therefore not proven to be an active contract; it remains a production gate
because its current client-SDK path is not proven compatible with the stricter
future-publication Rules. It must be deprecated or migrated to an explicitly
authenticated server-only path before production Rules replacement.

The final isolated Emulator policy is role-only administration through
`users/{uid}.role == 'admin'`; email/UID exceptions remain absent. Public
reads exclude draft, scheduled, and future-dated published posts, while
`publicationRequests` remains client-denied. Direct non-admin statistics
writes were denied in the Phase 7E assertion set; existing statistics data was
not changed.

Production readiness remains BLOCKED: no production Rules deployment, Hosting
deployment, GitHub Actions execution, credential rotation, or broker runtime
activation was performed. Operator approval, production Rules review,
`sync-posts` disposition, callback/broker setup, and rollback approval remain
required.
