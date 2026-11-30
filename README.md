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
