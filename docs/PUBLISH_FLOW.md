# robo5 Publish Flow

This document defines the current operating flow for robo5.

## Source of Truth

* Firestore `posts` collection is the source of truth.
* `public/data/posts.json`, `public/data/flow-index.json`, and `public/data/detail/*.json` are generated artifacts.

## Roles

* **Admin UI**: content editing and save entry point.
* **`/api/admin/posts`**: admin CRUD endpoint that reads/writes Firestore posts.
* **`npm run sync-json`**: reads Firestore posts and generates public JSON artifacts.
* **Public site**: reads only static JSON files from `public/data/`.

## Save vs Publish

* **Save Post** means administrator content save to Firestore.
* **Publish** means generating public JSON artifacts from Firestore and deploying them.

Current Firebase Hosting publication flow:

1. Save administrator content to Firestore.
2. For immediate publication, invoke the authenticated server-side publication broker when it is available. The broker must not expose GitHub credentials to the browser.
3. The scheduled GitHub Actions workflow runs every 15 minutes and checks `.github/pending-publication.json` before running `npm run sync-json`.
4. Validate generated JSON and commit only the generated public data and pending marker when they changed.
5. Build the public static site and the static administrator shell.
6. Assemble the administrator shell into `firebase-hosting/public`.
7. Deploy the verified output to the `robo5-public-hosting` Firebase Hosting project.

JSON generation, static build, and Hosting deployment are separate states. A successful Firestore save or JSON generation does not by itself prove that the public Hosting deployment completed.

The authenticated server-side publication broker for immediate publication is a planned server-only component and is not claimed as implemented by this document.

## API Response Contract

`/api/admin/posts` currently distinguishes:

* `saved`: Firestore save completed
* `published`: public JSON publish completed
* `publishMode`: `manual` or `runtime`
* `nextStep`: next operator action when publish is manual

## No Direct Firestore Reads on Public Site

* The public site remains JSON-only.
* The public site does not directly read Firestore.
* Public runtime data is served from generated JSON artifacts.
