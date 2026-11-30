/**
 * Firebase Web Configuration
 * ------------------------------------------------------------
 * Replace the placeholder values below with your own Firebase
 * project's web app configuration.
 *
 * Where to find these values:
 *   Firebase Console → Project Settings (gear) → General
 *   → Your apps → (Web app) → SDK setup and configuration
 *   → Config
 *
 * NOTE: Firebase web config is a *public* identifier, not a secret.
 * Do NOT put private keys, service-account JSON, or Admin SDK
 * credentials here. Firestore Security Rules enforce access.
 */
export const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID"
};

/**
 * Returns true if the config appears to be unset (placeholders still present).
 * Used to show a helpful setup message instead of crashing.
 */
export function isConfigMissing(cfg) {
  if (!cfg) return true;
  return Object.values(cfg).some(
    (v) => typeof v !== "string" || v.startsWith("YOUR_") || v === ""
  );
}
