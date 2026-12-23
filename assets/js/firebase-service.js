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
  increment, setDoc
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
  // Firestore does not cascade-delete subcollections.
  const versions = await getDocs(versionsRef(id));
  for (const versionDoc of versions.docs) await deleteDoc(versionDoc.ref);
  return deleteDoc(doc(db, APPS, id));
}

export async function setPublished(id, published) {
  return updateDoc(doc(db, APPS, id), { published, updatedAt: serverTimestamp() });
}

export { serverTimestamp };


// ---------- App version history ----------
function versionsRef(appId) {
  return collection(db, APPS, appId, "versions");
}

export async function createAppVersion(appId, versionData) {
  const version = String(versionData.version || "").trim();
  if (!version) throw new Error("Version number is required.");
  const versionId = version.replaceAll("/", "_");
  // Keep history: never overwrite an existing version silently.
  const ref = doc(db, APPS, appId, "versions", versionId);
  const existing = await getDoc(ref);
  if (existing.exists()) throw new Error(`Version ${version} already exists for this app.`);
  const snap = await getDocs(versionsRef(appId));
  const batchVersions = snap.docs.map(d => d.data());
  const highestCode = batchVersions.reduce((m, v) => Math.max(m, Number(v.versionCode) || 0), 0);
  const code = Number(versionData.versionCode) || 0;
  if (code && highestCode && code <= highestCode) {
    throw new Error("The new versionCode must be greater than the previous versionCode.");
  }
  await setDoc(ref, {
    ...versionData,
    version,
    downloads: 0,
    isLatest: true,
    publishedAt: serverTimestamp(),
    createdAt: serverTimestamp()
  });
  // Mark other versions as not latest.
  for (const d of snap.docs) {
    if (d.data().isLatest) await updateDoc(d.ref, { isLatest: false });
  }
  await updateDoc(doc(db, APPS, appId), {
    version,
    versionCode: code || null,
    downloadUrl: versionData.downloadUrl || "",
    releasePageUrl: versionData.releasePageUrl || "",
    notes: versionData.releaseNotes || "",
    updatedAt: serverTimestamp()
  });
  return versionId;
}

export async function fetchAppVersions(appId) {
  const snap = await getDocs(query(versionsRef(appId), orderBy("publishedAt", "desc")));
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function incrementVersionDownload(appId, versionId) {
  try {
    await updateDoc(doc(db, APPS, appId, "versions", versionId), { downloads: increment(1) });
  } catch (err) {
    console.warn("[AppNest] Version download counter failed:", err);
  }
}

export async function setLatestVersion(appId, versionId) {
  const snap = await getDocs(versionsRef(appId));
  for (const d of snap.docs) {
    await updateDoc(d.ref, { isLatest: d.id === versionId });
  }
  const selected = snap.docs.find(d => d.id === versionId);
  if (!selected) throw new Error("Version not found.");
  const v = selected.data();
  await updateDoc(doc(db, APPS, appId), {
    version: v.version,
    versionCode: v.versionCode || null,
    downloadUrl: v.downloadUrl,
    releasePageUrl: v.releasePageUrl || "",
    notes: v.releaseNotes || "",
    updatedAt: serverTimestamp()
  });
}

export async function deleteAppVersion(appId, versionId) {
  const ref = doc(db, APPS, appId, "versions", versionId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  if (snap.data().isLatest) throw new Error("Select another latest version before deleting this one.");
  return deleteDoc(ref);
}


/** Import a scanned repository and all of its APK release assets without losing history. */
export async function importAppWithVersions(appData, versions) {
  const appRef = await createApp(appData);
  const cleaned = (versions || []).filter(v => v.downloadUrl && v.version);
  if (!cleaned.length) throw new Error("No APK release versions were selected for import.");
  const latest = cleaned[0];
  const batchData = cleaned.map((v, index) => {
    const base = `${v.version}-${v.assetName || "apk"}`.toLowerCase().replace(/[^a-z0-9_-]+/g, "_").slice(0, 120);
    return { id: `${base || "version"}-${index}`, data: {
      ...v, downloads: 0, isLatest: index === 0,
      publishedAt: v.publishedAt ? new Date(v.publishedAt) : serverTimestamp(),
      createdAt: serverTimestamp()
    }};
  });
  for (const item of batchData) {
    await setDoc(doc(db, APPS, appRef.id, "versions", item.id), item.data);
  }
  await updateDoc(doc(db, APPS, appRef.id), {
    version: latest.version, versionCode: latest.versionCode || null,
    downloadUrl: latest.downloadUrl, releasePageUrl: latest.releasePageUrl || "",
    notes: latest.releaseNotes || "", updatedAt: serverTimestamp()
  });
  return appRef.id;
}
