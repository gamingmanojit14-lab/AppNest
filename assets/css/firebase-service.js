/**
 * Firebase service layer.
 * Initializes Firebase, exposes typed helpers for Firestore & Auth.
 * All Firestore reads/writes in the app flow through this module.
 */
import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, addDoc, updateDoc,
  deleteDoc, query, where, orderBy, limit, startAfter, serverTimestamp,
  increment
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig, isConfigMissing } from "../../firebase-config.js";

let app = null, auth = null, db = null;
let configError = null;

export function initFirebase() {
  if (isConfigMissing(firebaseConfig)) {
    configError =
      "Firebase is not configured. Edit firebase-config.js and replace all 'YOUR_…' placeholders with your project's values.";
    return { ok: false, error: configError };
  }
  try {
    app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
    return { ok: true };
  } catch (err) {
    configError = "Firebase initialization failed: " + (err?.message || err);
    return { ok: false, error: configError };
  }
}

export function getConfigError() { return configError; }
export function getAuthInstance() { return auth; }
export function getDb() { return db; }

// ---------- Auth ----------
export function observeAuth(cb) {
  if (!auth) return () => {};
  return onAuthStateChanged(auth, cb);
}
export async function loginWithEmail(email, password) {
  return signInWithEmailAndPassword(auth, email, password);
}
export async function logout() {
  return signOut(auth);
}

// ---------- Admin check ----------
export async function isAdminUser(uid) {
  if (!uid || !db) return false;
  try {
    const snap = await getDoc(doc(db, "admins", uid));
    return snap.exists();
  } catch (err) {
    console.error("[AppNest] Admin check failed:", err);
    return false;
  }
}

// ---------- Public app reads ----------
const APPS = "apps";

/**
 * Fetch published applications (paginated).
 * Uses a lightweight query — returns up to `pageSize` docs.
 */
export async function fetchPublishedApps({ pageSize = 60, cursor = null } = {}) {
  const col = collection(db, APPS);
  let q = query(
    col,
    where("published", "==", true),
    orderBy("createdAt", "desc"),
    limit(pageSize)
  );
  if (cursor) q = query(q, startAfter(cursor));
  const snap = await getDocs(q);
  const apps = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  return { apps, lastDoc: snap.docs[snap.docs.length - 1] || null, size: snap.size };
}

/** Admin-only: fetch ALL apps (published + unpublished). */
export async function fetchAllApps() {
  const snap = await getDocs(query(collection(db, APPS), orderBy("createdAt", "desc")));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function getAppById(id) {
  const snap = await getDoc(doc(db, APPS, id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

// ---------- Public download counter ----------
export async function incrementDownload(appId) {
  try {
    await updateDoc(doc(db, APPS, appId), { downloads: increment(1) });
  } catch (err) {
    // Non-blocking: download must proceed even if counter fails.
    console.warn("[AppNest] Download counter failed (non-fatal):", err);
  }
}

// ---------- Admin writes ----------
export async function createApp(data) {
  return addDoc(collection(db, APPS), {
    ...data,
    downloads: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
}

export async function updateApp(id, data) {
  return updateDoc(doc(db, APPS, id), {
    ...data,
    updatedAt: serverTimestamp()
  });
}

export async function deleteApp(id) {
  return deleteDoc(doc(db, APPS, id));
}

export async function setPublished(id, published) {
  return updateDoc(doc(db, APPS, id), { published, updatedAt: serverTimestamp() });
}

export { serverTimestamp };
