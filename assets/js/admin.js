/**
 * Admin dashboard logic.
 * Mounted by main.js only after admin auth is verified.
 */
import {
  fetchAllApps, createApp, updateApp, deleteApp, setPublished, createAppVersion, importAppWithVersions
} from "./firebase-service.js";
import { resolveApkAssets, validateDirectApkUrl, parseGithubUrl, scanGithubRepository, scanGithubProfile, searchGithubApkRepositories } from "./github-resolver.js";
import { el, fmtNumber, fmtDate, safeHttpsUrl, toast, debounce } from "./ui.js";

let opts = null;
let allApps = [];
let adminFilter = "";
let pendingAssets = []; // assets found by resolver
let bulkItems = [];

export async function mountAdminDashboard(options) {
  opts = options;
  wireTabs();
  wirePublishForm();
  wireResolver();
  wireGithubScanner();
  wireBulkImporter();
  await refresh();
  return { refresh };
}

async function refresh() {
  try {
    allApps = await fetchAllApps();
    renderAdminStats();
    renderAdminList();
    renderRecent();
  } catch (err) {
    console.error("[AppNest admin] load failed:", err);
    toast("Failed to load applications for admin: " + (err?.message || err), "error");
  }
}

function renderAdminStats() {
  const published = allApps.filter(a => a.published);
  const totalDl = allApps.reduce((s, a) => s + (Number(a.downloads) || 0), 0);
  const cats = new Set(allApps.map(a => a.category).filter(Boolean));
  document.getElementById("dashApps").textContent = published.length;
  document.getElementById("dashDownloads").textContent = fmtNumber(totalDl);
  document.getElementById("dashCategories").textContent = cats.size;
  document.getElementById("dashUnpublished").textContent = allApps.length - published.length;
}

function renderAdminList() {
  const box = document.getElementById("adminAppList");
  if (!box) return;
  box.innerHTML = "";
  const q = adminFilter.toLowerCase();
  const list = allApps.filter(a =>
    !q || [a.name, a.category, a.version].join(" ").toLowerCase().includes(q)
  );
  if (!list.length) {
    box.appendChild(el("p", { class: "muted", text: "No applications match." }));
    return;
  }
  list.forEach(a => box.appendChild(adminRow(a)));
}

function adminRow(app) {
  const icon = safeHttpsUrl(app.iconUrl) || "assets/favicon.svg";
  const info = el("div", { class: "admin-app-info" }, [
    el("div", { class: "admin-app-name", text: app.name }),
    el("div", { class: "admin-app-meta" }, [
      `${app.category || "—"} · v${app.version || "—"} · ⬇ ${fmtNumber(app.downloads || 0)} · `,
      el("span", {
        class: app.published ? "tag-pub" : "tag-unpub",
        text: app.published ? "Published" : "Unpublished"
      })
    ])
  ]);

  const actions = el("div", { class: "admin-app-actions" }, [
    el("button", {
      class: "btn btn-ghost btn-sm", text: "Edit",
      on: { click: () => startEdit(app) }
    }),
    el("button", {
      class: "btn btn-ghost btn-sm",
      text: app.published ? "Unpublish" : "Publish",
      on: { click: () => togglePublish(app) }
    }),
    el("button", {
      class: "btn btn-danger btn-sm", text: "Delete",
      on: { click: () => confirmDelete(app) }
    })
  ]);

  return el("div", { class: "admin-app-row" }, [
    el("img", { attrs: { src: icon, alt: "", loading: "lazy", onerror: "this.src='assets/favicon.svg'; this.onerror=null;" } }),
    info,
    actions
  ]);
}

function renderRecent() {
  const box = document.getElementById("recentApps");
  if (!box) return;
  box.innerHTML = "";
  const recent = [...allApps]
    .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))
    .slice(0, 8);
  if (!recent.length) {
    box.appendChild(el("p", { class: "muted", text: "No applications yet." }));
    return;
  }
  recent.forEach(a => box.appendChild(adminRow(a)));
}

// ---------- Tabs ----------
function wireTabs() {
  document.querySelectorAll(".admin-tabs .tab").forEach(tab => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".admin-tabs .tab").forEach(t => t.classList.remove("active"));
      tab.classList.add("active");
      const target = tab.dataset.tab;
      document.querySelectorAll(".tab-panel").forEach(p => {
        p.hidden = p.dataset.panel !== target;
      });
      if (target === "recent") refresh();
    });
  });

  document.getElementById("adminSearch")?.addEventListener("input", debounce((e) => {
    adminFilter = e.target.value.trim();
    renderAdminList();
  }, 160));
}

// ---------- Publish form ----------
function wirePublishForm() {
  const form = document.getElementById("publishForm");
  if (!form) return;
  form.addEventListener("submit", onSubmitPublish);
  document.getElementById("cancelEditBtn")?.addEventListener("click", resetForm);
}

async function onSubmitPublish(e) {
  e.preventDefault();
  const errEl = document.getElementById("publishError");
  const okEl = document.getElementById("publishSuccess");
  errEl.hidden = true; okEl.hidden = true;

  const editId = document.getElementById("editId").value;
  const data = {
    name: document.getElementById("fName").value.trim(),
    category: document.getElementById("fCategory").value,
    version: document.getElementById("fVersion").value.trim(),
    versionCode: Number(document.getElementById("fVersionCode")?.value) || null,
    android: document.getElementById("fAndroid").value.trim(),
    description: document.getElementById("fDescription").value.trim(),
    notes: document.getElementById("fNotes").value.trim(),
    iconUrl: document.getElementById("fIconUrl").value.trim(),
    downloadUrl: document.getElementById("fDownloadUrl").value.trim(),
    releasePageUrl: document.getElementById("fReleasePageUrl").value.trim(),
    repositoryUrl: document.getElementById("fRepositoryUrl")?.value.trim() || "",
    published: document.getElementById("fPublished").checked
  };

  const dl = safeHttpsUrl(data.downloadUrl);
  if (!dl) return showErr(errEl, "APK download URL must be a valid HTTPS URL.");
  try { validateDirectApkUrl(dl); }
  catch (err) { return showErr(errEl, "APK URL: " + err.message); }
  const rp = safeHttpsUrl(data.releasePageUrl);
  if (!rp) return showErr(errEl, "Release page URL must be a valid HTTPS URL.");
  try { parseGithubUrl(rp); }
  catch (err) { return showErr(errEl, "Release page URL: " + err.message); }
  const icon = safeHttpsUrl(data.iconUrl);
  if (!icon) return showErr(errEl, "Icon URL must be a valid HTTPS URL.");

  const btn = document.getElementById("publishSubmit");
  btn.disabled = true;
  try {
    if (editId) {
      const old = allApps.find(a => a.id === editId);
      if (old && old.version !== data.version) {
        // Backfill the legacy current release once, then add the new release.
        await createAppVersion(editId, {
          version: old.version, versionCode: old.versionCode || null,
          downloadUrl: old.downloadUrl || "",
          releasePageUrl: old.releasePageUrl || "",
          releaseNotes: old.notes || "",
          repositoryUrl: old.repositoryUrl || "",
          published: old.published
        }).catch(err => {
          if (!String(err?.message || "").includes("already exists")) throw err;
        });
        await createAppVersion(editId, {
          version: data.version, versionCode: data.versionCode,
          downloadUrl: data.downloadUrl, releasePageUrl: data.releasePageUrl,
          releaseNotes: data.notes, repositoryUrl: data.repositoryUrl,
          published: data.published
        });
      }
      await updateApp(editId, data);
      okEl.textContent = old?.version !== data.version
        ? "New version saved. Previous versions remain in history."
        : "Application updated.";
      toast(okEl.textContent, "success");
    } else {
      const ref = await createApp(data);
      await createAppVersion(ref.id, {
        version: data.version, versionCode: data.versionCode,
        downloadUrl: data.downloadUrl, releasePageUrl: data.releasePageUrl,
        releaseNotes: data.notes, repositoryUrl: data.repositoryUrl,
        published: data.published
      });
      okEl.textContent = "Application and first version published.";
      toast(okEl.textContent, "success");
    }
    okEl.hidden = false;
    resetForm();
    await refresh();
    opts?.onChanged?.();
  } catch (err) {
    console.error("[AppNest admin] save failed:", err);
    showErr(errEl, err?.message || "Save failed.");
  } finally {
    btn.disabled = false;
  }
}

function showErr(errEl, msg) {
  errEl.textContent = msg; errEl.hidden = false;
}

function startEdit(app) {
  document.querySelector('.admin-tabs .tab[data-tab="publish"]').click();
  document.getElementById("editId").value = app.id;
  document.getElementById("fName").value = app.name || "";
  document.getElementById("fCategory").value = app.category || "Others";
  document.getElementById("fVersion").value = app.version || "";
  document.getElementById("fVersionCode").value = app.versionCode || "";
  document.getElementById("fAndroid").value = app.android || "";
  document.getElementById("fDescription").value = app.description || "";
  document.getElementById("fNotes").value = app.notes || "";
  document.getElementById("fIconUrl").value = app.iconUrl || "";
  document.getElementById("fDownloadUrl").value = app.downloadUrl || "";
  document.getElementById("fReleasePageUrl").value = app.releasePageUrl || "";
  document.getElementById("fRepositoryUrl").value = app.repositoryUrl || "";
  document.getElementById("fPublished").checked = !!app.published;
  document.getElementById("publishHeading").textContent = "Edit Application";
  document.getElementById("publishSubmit").textContent = "Save Changes";
  document.getElementById("cancelEditBtn").hidden = false;
}

function resetForm() {
  const form = document.getElementById("publishForm");
  form.reset();
  document.getElementById("editId").value = "";
  document.getElementById("fCategory").value = "Tools & Utilities";
  document.getElementById("fPublished").checked = true;
  document.getElementById("publishHeading").textContent = "Publish New Application";
  document.getElementById("publishSubmit").textContent = "Publish Application";
  document.getElementById("cancelEditBtn").hidden = true;
  const results = document.getElementById("apkResults");
  results.hidden = true; results.innerHTML = "";
  pendingAssets = [];
}

async function togglePublish(app) {
  try {
    await setPublished(app.id, !app.published);
    toast(app.published ? "Unpublished." : "Published.", "success");
    await refresh();
    opts?.onChanged?.();
  } catch (err) {
    toast("Failed to update: " + (err?.message || err), "error");
  }
}

function confirmDelete(app) {
  const ok = window.confirm(
    `Delete "${app.name}" permanently?\n\nThis removes the Firestore record only. The GitHub release asset is not affected.`
  );
  if (!ok) return;
  (async () => {
    try {
      await deleteApp(app.id);
      toast("Application deleted.", "success");
      await refresh();
      opts?.onChanged?.();
    } catch (err) {
      toast("Delete failed: " + (err?.message || err), "error");
    }
  })();
}

// ---------- GitHub repository metadata scanner ----------
function wireGithubScanner() {
  const btn = document.getElementById("scanRepoBtn");
  const input = document.getElementById("fRepositoryUrl");
  const status = document.getElementById("repoScanStatus");
  if (!btn || !input || btn.dataset.wired) return;
  btn.dataset.wired = "1";
  btn.addEventListener("click", async () => {
    const url = input.value.trim();
    if (!url) return toast("Paste a public GitHub repository URL first.", "error");
    btn.disabled = true;
    status.hidden = false;
    status.textContent = "Scanning repository, README, Gradle files and Releases…";
    try {
      const meta = await scanGithubRepository(url);
      if (meta.name) document.getElementById("fName").value = meta.name;
      if (meta.description) document.getElementById("fDescription").value = meta.description;
      if (meta.iconUrl) document.getElementById("fIconUrl").value = meta.iconUrl;
      if (meta.version) document.getElementById("fVersion").value = meta.version;
      if (meta.versionCode) document.getElementById("fVersionCode").value = meta.versionCode;
      if (meta.releasePageUrl) document.getElementById("fReleasePageUrl").value = meta.releasePageUrl;
      if (meta.releaseNotes) document.getElementById("fNotes").value = meta.releaseNotes;
      if (meta.apkAssets.length) {
        document.getElementById("fDownloadUrl").value = meta.apkAssets[0].url;
        status.textContent = `Found ${meta.apkAssets.length} APK asset(s). Selected: ${meta.apkAssets[0].name}. Check all fields before publishing.`;
      } else {
        status.textContent = "Metadata scanned, but no APK was found in public Releases. Add a direct APK URL manually.";
      }
      toast("Repository scan completed. Review the detected values.", "success");
    } catch (err) {
      status.textContent = err.message || "Repository scan failed.";
      toast(status.textContent, "error");
    } finally { btn.disabled = false; }
  });
}

// ---------- GitHub resolver ----------
function wireResolver() {
  const btn = document.getElementById("resolveBtn");
  const input = document.getElementById("fReleasePageUrl");
  if (!btn || !input) return;

  input.addEventListener("input", () => {
    const v = input.value.trim();
    // Auto-fill direct APK URL when a direct asset URL is pasted.
    if (/\.apk(?:\?|#|$)/i.test(v)) {
      try {
        validateDirectApkUrl(v);
        document.getElementById("fDownloadUrl").value = v;
        const results = document.getElementById("apkResults");
        results.hidden = true; results.innerHTML = "";
      } catch { /* not direct */ }
    }
  });

  btn.addEventListener("click", async () => {
    const url = input.value.trim();
    if (!url) return toast("Paste a GitHub Release URL first.", "error");
    const results = document.getElementById("apkResults");
    results.hidden = false; results.innerHTML = "";
    results.appendChild(el("p", { class: "muted", text: "Fetching release…" }));
    btn.disabled = true;
    try {
      const info = await resolveApkAssets(url);
      pendingAssets = info.assets;
      results.innerHTML = "";
      results.appendChild(el("p", {
        class: "muted",
        text: `${info.owner}/${info.repo} · ${info.tag} · ${info.assets.length} APK asset(s)`
      }));
      // If tag URL, auto-fill release page URL.
      if (!document.getElementById("fReleasePageUrl").dataset.fromDirect) {
        input.value = info.releasePageUrl;
      }
      info.assets.forEach((asset, idx) => {
        const label = `${asset.name}${asset.size ? " · " + Math.round(asset.size/1024) + " KB" : ""}`;
        const row = el("div", { class: "apk-asset" }, [
          el("span", { text: label }),
          el("button", {
            class: "btn btn-primary btn-sm",
            text: "Use this APK",
            attrs: { type: "button" },
            on: { click: (ev) => {
              document.getElementById("fDownloadUrl").value = asset.browser_download_url;
              document.querySelectorAll(".apk-asset").forEach(n => n.classList.remove("selected"));
              ev.target.closest(".apk-asset").classList.add("selected");
              toast("Direct APK URL set.", "success");
            }}
          })
        ]);
        results.appendChild(row);
      });
      // Auto-select if only one asset.
      if (info.assets.length === 1) {
        document.getElementById("fDownloadUrl").value = info.assets[0].browser_download_url;
        results.querySelector(".apk-asset")?.classList.add("selected");
      }
    } catch (err) {
      results.innerHTML = "";
      results.appendChild(el("p", { class: "form-error", text: err.message }));
    } finally {
      btn.disabled = false;
    }
  });
}


// ---------- Multi-source GitHub APK importer ----------
function wireBulkImporter() {
  const status = document.getElementById("bulkScanStatus");
  const preview = document.getElementById("bulkPreview");
  const list = document.getElementById("bulkPreviewList");
  if (!status || status.dataset.wired) return;
  status.dataset.wired = "1";

  const showStatus = message => { status.hidden = false; status.textContent = message; };
  const scanOne = async url => {
    showStatus("Scanning repository metadata and all available APK releases…");
    return await scanGithubRepository(url);
  };
  const showPreview = (items, title) => {
    bulkItems = items;
    list.innerHTML = "";
    document.getElementById("bulkPreviewTitle").textContent = `${title} · ${items.length} repository result(s)`;
    items.forEach((item, index) => {
      const row = document.createElement("div"); row.className = "bulk-preview-item";
      const check = document.createElement("input"); check.type = "checkbox"; check.checked = item.apkAssets?.length > 0; check.disabled = !item.apkAssets?.length;
      check.dataset.index = String(index);
      const body = document.createElement("div"); body.className = "bulk-preview-info";
      const name = document.createElement("strong"); name.textContent = item.name || `${item.owner}/${item.repo}`;
      const meta = document.createElement("small");
      meta.textContent = `${item.owner}/${item.repo} · ${item.apkAssets?.length || 0} APK asset(s) · ${item.iconUrl ? "logo found" : "no logo detected"}${item.scanError ? " · " + item.scanError : ""}`;
      body.append(name, meta);
      const link = document.createElement("a"); link.href = item.repositoryUrl; link.target = "_blank"; link.rel = "noopener"; link.textContent = "Repository";
      row.append(check, body, link); list.appendChild(row);
    });
    preview.hidden = false;
    showStatus("Preview ready. Review the detected apps and select which ones to publish. Older releases are retained as version history.");
  };

  document.getElementById("globalSearchBtn")?.addEventListener("click", async e => {
    const btn = e.currentTarget; btn.disabled = true; preview.hidden = true;
    try {
      const limit = Math.max(1, Math.min(100, Number(document.getElementById("globalLimit").value) || 20));
      const result = await searchGithubApkRepositories({
        category: document.getElementById("globalCategory").value,
        query: document.getElementById("globalKeyword").value,
        limit,
        onProgress: p => showStatus(`Global search: inspecting ${p.done}/${p.total} — ${p.repository || "repositories"}`)
      });
      showPreview(result.results, `Global search (${result.repositoriesScanned} repositories inspected)`);
    } catch (err) { showStatus(err.message || "Global GitHub search failed."); toast(status.textContent, "error"); }
    finally { btn.disabled = false; }
  });

  document.getElementById("profileScanBtn")?.addEventListener("click", async e => {
    const btn = e.currentTarget; btn.disabled = true; preview.hidden = true;
    try {
      const max = Math.max(1, Math.min(1000, Number(document.getElementById("profileLimit").value) || 100));
      const result = await scanGithubProfile(document.getElementById("profileUrl").value, max,
        p => showStatus(p.stage === "repositories" ? `Loading public repositories: ${p.done}…` : `Scanning ${p.done}/${p.total}: ${p.repository}`));
      showPreview(result.results, `Profile @${result.username} (${result.repositoriesScanned} repositories inspected)`);
    } catch (err) { showStatus(err.message || "Profile scan failed."); toast(status.textContent, "error"); }
    finally { btn.disabled = false; }
  });

  document.getElementById("singleRepoScanBtn")?.addEventListener("click", async e => {
    const btn = e.currentTarget; btn.disabled = true; preview.hidden = true;
    try {
      const item = await scanOne(document.getElementById("singleRepoUrl").value);
      showPreview([item], "Single repository scan");
    } catch (err) { showStatus(err.message || "Repository scan failed."); toast(status.textContent, "error"); }
    finally { btn.disabled = false; }
  });

  document.getElementById("publishSelectedBtn")?.addEventListener("click", async e => {
    const btn = e.currentTarget;
    const selected = [...list.querySelectorAll('input[type="checkbox"]:checked')]
      .map(input => bulkItems[Number(input.dataset.index)]).filter(item => item?.apkAssets?.length);
    if (!selected.length) return toast("Select at least one repository containing APK releases.", "error");
    btn.disabled = true; let success = 0; const errors = [];
    try {
      for (const item of selected) {
        try {
          const assets = [...item.apkAssets].sort((a, b) =>
            new Date(b.release?.published_at || b.release?.created_at || 0) - new Date(a.release?.published_at || a.release?.created_at || 0));
          const versions = assets.map(asset => ({
            version: asset.release?.tag_name || (asset.source === "repository" ? `Repository file: ${asset.path}` : item.version || "unknown"),
            versionCode: null,
            downloadUrl: asset.url,
            assetName: asset.name,
            releasePageUrl: asset.release?.html_url || (asset.path ? `${item.repositoryUrl}/blob/HEAD/${asset.path}` : item.releasePageUrl),
            releaseNotes: asset.release?.body || (asset.source === "repository" ? "APK stored in the repository (not a GitHub Release)." : ""),
            repositoryUrl: item.repositoryUrl,
            publishedAt: asset.release?.published_at || asset.release?.created_at || null
          }));
          const first = versions[0];
          await importAppWithVersions({
            name: item.name || `${item.owner}/${item.repo}`,
            category: (() => { const c = document.getElementById("globalCategory")?.value; return !c || c === "All Categories" ? document.getElementById("fCategory").value : c; })(),
            version: first.version, versionCode: null,
            android: "Android (version not detected)",
            description: item.description || `${item.owner}/${item.repo}`,
            notes: first.releaseNotes,
            iconUrl: item.iconUrl || "",
            downloadUrl: first.downloadUrl,
            releasePageUrl: first.releasePageUrl,
            repositoryUrl: item.repositoryUrl,
            published: true
          }, versions);
          success++;
        } catch (err) { errors.push(`${item.owner}/${item.repo}: ${err.message}`); }
      }
      await refresh(); opts?.onChanged?.();
      showStatus(`Import finished: ${success}/${selected.length} app(s) published.${errors.length ? " Errors: " + errors.join(" | ") : ""}`);
      toast(`${success} app(s) imported with their APK release history.`, success ? "success" : "error");
    } finally { btn.disabled = false; }
  });
}
