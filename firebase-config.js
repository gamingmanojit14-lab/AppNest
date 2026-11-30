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
  apiKey: "AIzaSyArwprVJhJPvAAwVgf-t9zGDLXl_MRXI4w",
  authDomain: "linkpotarl.firebaseapp.com",
  projectId: "linkpotarl",
  storageBucket: "linkpotarl.firebasestorage.app",
  messagingSenderId: "740085605960",
  appId: "1:740085605960:web:ea192332989c851e8e5a7d"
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
