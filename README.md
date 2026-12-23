# AppNest# AppNest — Android Application Distribution Platform

A personal Android app store front-end + admin dashboard.
Visitors browse and download APKs (hosted on GitHub Releases) without
creating an account. A single administrator publishes / edits / deletes
apps through a Firebase-authenticated dashboard.

## Stack

- **Frontend:** vanilla HTML/CSS/JS (ES Modules), Firebase JS SDK v10
- **Auth:** Firebase Authentication (email + password)
- **DB:** Cloud Firestore
- **APK hosting:** GitHub Releases (public repos; no token required)
- **Deployment:** Firebase Hosting (or any static host serving HTTPS)

---

## 1. Firebase project setup

1. Go to https://console.firebase.google.com → **Add project** → follow prompts.
2. In the project, click the **Web** icon (`</>`) → register a web app.
3. Copy the **Firebase SDK config** object shown.
4. Paste the values into `firebase-config.js` (replace every `YOUR_…`).
   > Firebase web config is a **public** identifier — not a secret. Never put
   > private keys or Admin SDK credentials in any frontend file.

## 2. Enable Authentication

- Firebase Console → **Authentication** → **Get started**.
- **Sign-in method** tab → enable **Email/Password**.
- **Users** tab → **Add user** → enter your admin email + password.
- Copy the new user's **UID** (shown in the User table).

## 3. Enable Firestore

- Firebase Console → **Firestore Database** → **Create database**
  → choose **Production mode** → pick a region close to you.

## 4. Register admin

- Firestore → **Data** → **Start collection** → Collection ID: `admins`
- **Document ID:** the UID you copied in step 2 (must match exactly).
- Add field: `role` (string) = `admin`.
- **No other user should be added here.** Admin records are provisioned
  by you only, via the Console — the security rules deny client writes.

## 5. Deploy Firestore security rules

Install the Firebase CLI if needed:

```bash
npm install -g firebase-tools
firebase login


## GitHub repository auto-import and version history

The Admin → Publish New form now includes **GitHub Repository URL — Auto Import**.
Paste a public repository URL and select **Scan Repository**. The scanner uses
the unauthenticated GitHub REST API to inspect repository metadata, README,
Gradle files, image assets and public Releases. It attempts to detect:

- App name (README heading, then repository name)
- Description (repository description, then README introduction)
- Version name / version code (Gradle, then latest public release tag)
- An image asset that looks like an app icon (best-effort)
- Latest release notes and APK release assets

The scanner is best-effort. Repositories use different layouts, so always review
the detected values and select/check the correct APK URL before publishing.
Public GitHub API rate limits apply; no token is required.

### Version history

Each app has a `versions` subcollection:

`apps/{appId}/versions/{versionId}`

Publishing a new app creates its first version record. Editing an app and
changing its version number creates a new version record while retaining the
previous one. The public app details view displays all saved versions and
separate GitHub download links.

For an existing app created before this feature, the first version change
backfills its previous current version into the history before adding the new
one. Existing app documents remain in place.

### Deploy updated Firestore rules

Publish the included `firestore.rules` in Firebase Console → Firestore Database
→ Rules, or deploy with Firebase CLI. The rules permit public reads of version
history only for published apps, admin-only version creation/deletion, and a
restricted +1 public version download counter.

### APK hosting

APK files remain hosted as GitHub Release assets. AppNest stores the release
asset URL; it does not upload APK binaries into Firestore. A GitHub release
asset must be a public `.apk` asset for direct download to work.

## GitHub APK Import Center (multi-source)
The Admin → Publish New tab now includes four import paths:

1. **Global GitHub APK Search** — search public repositories by category and optional keyword, with a configurable repository inspection limit (1–100).
2. **GitHub Profile / Organization** — scan public repositories owned by a GitHub user or organization, with a configurable limit (1–1000).
3. **Single Repository** — scan one public repository URL.
4. **Manual Entry** — continue using the regular application form below the scanner.

All scan modes show a Preview list before publishing. Select the repositories to import. Each selected repository becomes a separate AppNest app entry, with each APK asset found in its GitHub Releases saved as an individual version-history record. The newest release is marked latest; older releases and multiple APK assets remain available separately. Repository logos are extracted from likely icon/logo image files when present; no logo is fabricated when none is found.

**Important API limits:** public unauthenticated GitHub API access is rate-limited. Profile scans can involve several API requests per repository, so large scans may stop when GitHub rate limits are reached. Reduce the scan limit and retry after the reset time. The global search endpoint is also limited to the first 100 search results per query. The scanner currently reads up to 1,000 release records per repository (10 pages × 100).

After replacing the project files, deploy the updated Firestore Rules from `firestore.rules` if they have not already been deployed. No Firebase configuration values need to be changed.

APK discovery checks both GitHub Release assets and `.apk` files committed directly in the repository tree. Repository-stored APKs are labelled as repository files in the version history; they are not incorrectly presented as formal GitHub Releases.
