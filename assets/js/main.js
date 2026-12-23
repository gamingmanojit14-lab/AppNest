/**
 * AppNest — Public entry point.
 * Wires up public homepage: search, filter, sort, details, download,
 * plus the admin login & dashboard (separated in admin.js).
 */
import {
  initFirebase, getConfigError, getAuthInstance, observeAuth, loginWithEmail,
  logout, isAdminUser, fetchPublishedApps, incrementDownload, getDb, fetchAppVersions, incrementVersionDownload
} from "./firebase-service.js";
import { mountAdminDashboard } from "./admin.js";
import {
  CATEGORIES, el, fmtNumber, fmtDate, safeHttpsUrl, isGithubHost, toast, debounce
} from "./ui.js";

const state = {
  apps: [],
  filtered: [],
  category: "All",
  search: "",
  sort: "newest",
  cursor: null,
  lastSize: 0,
  authUser: null,
  isAdmin: false
};

let adminApi = null; // set by admin.js

// ---------- Boot ----------
(function boot() {
  const yearEl = document.getElementById("year");
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  const init = initFirebase();
  if (!init.ok) {
    showConfigBanner(init.error);
    renderEmptyConfigState();
    wireStaticHandlers(); // wire what we can (close modals etc.)
    return;
  }

  wireStaticHandlers();
  wireAuth();
  loadCategories();
  loadApps({ reset: true });
})();

function showConfigBanner(msg) {
  const banner = el("div", {
    class: "toast error",
    text: "⚠️ " + msg,
    attrs: { style: "position:fixed;top:70px;left:50%;transform:translateX(-50%);z-index:999;max-width:90%;" }
  });
  document.body.appendChild(banner);
  console.error("[AppNest]", msg);
}

function renderEmptyConfigState() {
  const grid = document.getElementById("appGrid");
  if (grid) grid.innerHTML = "";
  const empty = document.getElementById("emptyState");
  if (empty) {
    empty.hidden = false;
    empty.querySelector("h3").textContent = "Configuration required";
    empty.querySelector("p").textContent = "Set up Firebase in firebase-config.js to load applications.";
  }
}

// ---------- Static handlers (work even before Firebase loads) ----------
function wireStaticHandlers() {
  // Admin login modal open/close
  document.getElementById("openAdminBtn")?.addEventListener("click", () => {
    if (state.isAdmin) { openAdmin(); return; }
    openModal("loginBackdrop");
  });
  document.getElementById("loginClose")?.addEventListener("click", () => closeModal("loginBackdrop"));
  document.getElementById("adminClose")?.addEventListener("click", () => closeModal("adminBackdrop"));
  document.getElementById("detailsClose")?.addEventListener("click", () => closeModal("detailsBackdrop"));

  ["detailsBackdrop", "loginBackdrop", "adminBackdrop"].forEach(id => {
    const b = document.getElementById(id);
    b?.addEventListener("click", (e) => { if (e.target === b) closeModal(id); });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      ["detailsBackdrop", "loginBackdrop", "adminBackdrop"].forEach(closeModal);
    }
  });

  // Login form
  document.getElementById("loginForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("loginEmail").value.trim();
    const password = document.getElementById("loginPassword").value;
    const err = document.getElementById("loginError");
    const submit = document.getElementById("loginSubmit");
    err.hidden = true; submit.disabled = true;
    try {
      await loginWithEmail(email, password);
      // onAuthStateChanged handles the rest.
    } catch (ex) {
      err.textContent = friendlyAuthError(ex);
      err.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });

  document.getElementById("logoutBtn")?.addEventListener("click", async () => {
    await logout();
    closeModal("adminBackdrop");
    toast("Signed out.", "success");
  });

  // Search
  const searchInput = document.getElementById("searchInput");
  const clearBtn = document.getElementById("clearSearchBtn");
  searchInput?.addEventListener("input", debounce((e) => {
    state.search = e.target.value.trim();
    clearBtn.classList.toggle("visible", state.search.length > 0);
    applyFilters();
  }, 160));
  clearBtn?.addEventListener("click", () => {
    searchInput.value = "";
    state.search = "";
    clearBtn.classList.remove("visible");
    applyFilters();
  });

  // Sort
  document.getElementById("sortSelect")?.addEventListener("change", (e) => {
    state.sort = e.target.value;
    applyFilters();
  });

  // Reset filters
  document.getElementById("resetFiltersBtn")?.addEventListener("click", () => {
    state.category = "All";
    state.search = "";
    state.sort = "newest";
    const si = document.getElementById("searchInput");
    if (si) si.value = "";
    document.getElementById("clearSearchBtn")?.classList.remove("visible");
    const ss = document.getElementById("sortSelect");
    if (ss) ss.value = "newest";
    renderCategoryChips();
    applyFilters();
  });

  // Load more
  document.getElementById("loadMoreBtn")?.addEventListener("click", () => loadMore());

  // Smooth scroll for nav
  document.querySelectorAll('[data-nav]').forEach(a => {
    a.addEventListener("click", (e) => {
      const href = a.getAttribute("href");
      if (href?.startsWith("#")) {
        e.preventDefault();
        document.querySelector(href)?.scrollIntoView({ behavior: "smooth" });
      }
    });
  });
}

function friendlyAuthError(ex) {
  const code = ex?.code || "";
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found"))
    return "Invalid email or password.";
  if (code.includes("too-many-requests")) return "Too many attempts. Try again later.";
  if (code.includes("network")) return "Network error. Check your connection.";
  return ex?.message || "Sign-in failed.";
}

// ---------- Auth flow ----------
function wireAuth() {
  observeAuth(async (user) => {
    state.authUser = user;
    if (user) {
      const adminOk = await isAdminUser(user.uid);
      state.isAdmin = adminOk;
      document.getElementById("adminEmail").textContent = user.email || "";
      if (adminOk) {
        closeModal("loginBackdrop");
        openAdmin();
        toast("Signed in as administrator.", "success");
      } else {
        // Not an admin — sign out automatically.
        await logout();
        const err = document.getElementById("loginError");
        if (err) { err.textContent = "This account is not authorized as an administrator."; err.hidden = false; }
        toast("Account is not authorized as an administrator.", "error");
      }
    } else {
      state.isAdmin = false;
      closeModal("adminBackdrop");
    }
  });
}

// ---------- Categories ----------
function loadCategories() {
  renderCategoryChips();
  // Populate admin category select
  const sel = document.getElementById("fCategory");
  if (sel) {
    sel.innerHTML = "";
    CATEGORIES.filter(c => c !== "All").forEach(c => {
      sel.appendChild(el("option", { text: c, attrs: { value: c } }));
    });
  }
}

function renderCategoryChips() {
  const row = document.getElementById("categoryChips");
  if (!row) return;
  row.innerHTML = "";
  CATEGORIES.forEach(c => {
    row.appendChild(el("button", {
      class: "chip" + (state.category === c ? " active" : ""),
      text: c,
      attrs: { "data-cat": c, role: "tab", "aria-selected": state.category === c ? "true" : "false" },
      on: { click: () => { state.category = c; renderCategoryChips(); applyFilters(); } }
    }));
  });
}

// ---------- Load apps ----------
async function loadApps({ reset = false } = {}) {
  try {
    const { apps, lastDoc, size } = await fetchPublishedApps({ cursor: reset ? null : state.cursor, pageSize: 60 });
    if (reset) { state.apps = apps; state.cursor = null; }
    else state.apps = state.apps.concat(apps);
    state.cursor = lastDoc;
    state.lastSize = size;
    updateStats();
    applyFilters();
    document.getElementById("loadMoreWrap").hidden = size < 60;
  } catch (err) {
    console.error("[AppNest] Failed to load apps:", err);
    toast("Could not load applications: " + (err?.message || err), "error");
  }
}

async function loadMore() {
  await loadApps({ reset: false });
}

function updateStats() {
  const totalDownloads = state.apps.reduce((s, a) => s + (Number(a.downloads) || 0), 0);
  const cats = new Set(state.apps.map(a => a.category).filter(Boolean));
  document.getElementById("statApps").textContent = state.apps.length;
  document.getElementById("statDownloads").textContent = fmtNumber(totalDownloads);
  document.getElementById("statCategories").textContent = cats.size;
}

// ---------- Filter + sort + render ----------
function applyFilters() {
  const q = state.search.toLowerCase();
  let list = state.apps.filter(a => {
    if (state.category !== "All" && a.category !== state.category) return false;
    if (!q) return true;
    const hay = [a.name, a.category, a.description, a.version].join(" ").toLowerCase();
    return hay.includes(q);
  });

  if (state.sort === "downloads") {
    list.sort((a, b) => (Number(b.downloads) || 0) - (Number(a.downloads) || 0));
  } else if (state.sort === "alpha") {
    list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  } else {
    list.sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() || 0;
      const tb = b.createdAt?.toMillis?.() || 0;
      return tb - ta;
    });
  }

  state.filtered = list;
  renderGrid(list);
}

function renderGrid(list) {
  const grid = document.getElementById("appGrid");
  const empty = document.getElementById("emptyState");
  const count = document.getElementById("resultCount");
  if (!grid) return;
  grid.innerHTML = "";
  count.textContent = list.length ? `(${list.length})` : "";

  if (!list.length) {
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  list.forEach(app => grid.appendChild(cardEl(app)));
}

function cardEl(app) {
  const iconUrl = safeHttpsUrl(app.iconUrl);
  const icon = el("img", {
    class: "card-icon",
    attrs: {
      src: iconUrl || "assets/favicon.svg",
      alt: app.name + " icon",
      loading: "lazy",
      onerror: "this.src='assets/favicon.svg'; this.onerror=null;"
    }
  });
  const top = el("div", { class: "card-top" }, [
    icon,
    el("div", {}, [
      el("h3", { class: "card-title", text: app.name }),
      el("div", { class: "card-cat", text: app.category || "Others" })
    ])
  ]);

  const desc = el("p", { class: "card-desc", text: app.description || "" });

  const meta = el("div", { class: "card-meta" }, [
    el("span", { text: "v" + (app.version || "—") }),
    el("span", { text: app.android || "" }),
    el("span", { text: "⬇ " + fmtNumber(app.downloads || 0) })
  ]);

  const detailsBtn = el("button", {
    class: "btn btn-primary btn-sm",
    text: "View Details",
    on: { click: () => openDetails(app) }
  });
  const foot = el("div", { class: "card-foot" }, [detailsBtn]);

  return el("article", { class: "card" }, [top, desc, meta, foot]);
}

// ---------- Details modal ----------
async function openDetails(app) {
  const box = document.getElementById("detailsContent");
  if (!box) return;
  box.innerHTML = "";

  const iconUrl = safeHttpsUrl(app.iconUrl);
  box.appendChild(el("div", { class: "details-head" }, [
    el("img", {
      class: "details-icon",
      attrs: {
        src: iconUrl || "assets/favicon.svg",
        alt: app.name + " icon",
        onerror: "this.src='assets/favicon.svg'; this.onerror=null;"
      }
    }),
    el("div", {}, [
      el("h2", { class: "details-name", text: app.name }),
      el("div", { class: "details-cat", text: app.category || "Others" })
    ])
  ]));

  box.appendChild(el("p", { class: "details-desc", text: app.description || "" }));

  const grid = el("div", { class: "details-grid" }, [
    detailItem("Version", app.version || "—"),
    detailItem("Category", app.category || "Others"),
    detailItem("Minimum Android", app.android || "—"),
    detailItem("Release date", fmtDate(app.createdAt)),
    detailItem("Last updated", fmtDate(app.updatedAt)),
    detailItem("Downloads", fmtNumber(app.downloads || 0))
  ]);
  box.appendChild(grid);

  // Version history is stored in an app subcollection. Older records
  // created before version history existed continue to use app fields.
  const versionsHeading = el("h3", { text: "Version History", attrs: { style: "margin:20px 0 10px;font-size:1rem;" } });
  box.appendChild(versionsHeading);
  const versionsBox = el("div", { class: "version-history" }, [
    el("p", { class: "muted", text: "Loading versions…" })
  ]);
  box.appendChild(versionsBox);
  try {
    const versions = await fetchAppVersions(app.id);
    versionsBox.innerHTML = "";
    if (!versions.length) {
      versionsBox.appendChild(el("div", { class: "version-row" }, [
        el("div", {}, [
          el("strong", { text: "Version " + (app.version || "—") }),
          el("div", { class: "muted", text: "Current release" })
        ]),
        el("a", { class: "btn btn-primary btn-sm", text: "Download", attrs: {
          href: safeHttpsUrl(app.downloadUrl) || "#", target: "_blank", rel: "noopener noreferrer"
        } })
      ]));
    } else {
      versions.forEach(v => {
        const url = safeHttpsUrl(v.downloadUrl);
        const row = el("div", { class: "version-row" }, [
          el("div", { class: "version-info" }, [
            el("strong", { text: "Version " + (v.version || v.id) }),
            v.isLatest ? el("span", { class: "version-latest", text: "LATEST" }) : null,
            el("div", { class: "muted", text: v.releaseNotes || "Release available" })
          ]),
          url && isGithubHost(url) ? el("button", {
            class: "btn btn-primary btn-sm", text: "Download",
            on: { click: () => {
              const a = document.createElement("a");
              a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
              document.body.appendChild(a); a.click(); a.remove();
              incrementVersionDownload(app.id, v.id);
              incrementDownload(app.id);
            }}
          }) : el("span", { class: "muted", text: "Unavailable" })
        ]);
        versionsBox.appendChild(row);
      });
    }
  } catch (err) {
    console.warn("[AppNest] Version history unavailable:", err);
    versionsBox.innerHTML = "";
    versionsBox.appendChild(el("p", { class: "muted", text: "Version history is temporarily unavailable." }));
  }

  if (app.notes) {
    box.appendChild(el("h3", { text: "What's New", attrs: { style: "margin:18px 0 8px;font-size:1rem;" } }));
    box.appendChild(el("div", { class: "details-notes", text: app.notes }));
  }

  // Actions
  const dlUrl = safeHttpsUrl(app.downloadUrl);
  const relUrl = safeHttpsUrl(app.releasePageUrl);

  const actions = el("div", { class: "details-actions" }, []);

  if (dlUrl && isGithubHost(dlUrl)) {
    actions.appendChild(el("button", {
      class: "btn btn-primary",
      text: "⬇ Download APK",
      on: { click: () => handleDownload(app, dlUrl) }
    }));
  } else {
    actions.appendChild(el("button", {
      class: "btn btn-ghost",
      text: "Download unavailable",
      attrs: { disabled: true }
    }));
  }

  if (relUrl && isGithubHost(relUrl)) {
    actions.appendChild(el("a", {
      class: "btn btn-ghost",
      text: "View on GitHub",
      attrs: { href: relUrl, target: "_blank", rel: "noopener noreferrer" }
    }));
  }

  box.appendChild(actions);
  box.appendChild(el("p", {
    class: "details-warn",
    text: "⚠️ Only install applications from sources you trust. Review permissions before installing."
  }));

  openModal("detailsBackdrop");
}

function detailItem(label, value) {
  return el("div", { class: "detail-item" }, [
    el("div", { class: "detail-label", text: label }),
    el("div", { class: "detail-value", text: value })
  ]);
}

function handleDownload(app, url) {
  // Open in a new tab / trigger browser download.
  const a = document.createElement("a");
  a.href = url;
  a.rel = "noopener noreferrer";
  a.target = "_blank";
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Non-blocking counter bump.
  incrementDownload(app.id);
  // Optimistically update UI.
  app.downloads = (Number(app.downloads) || 0) + 1;
  updateStats();
}

// ---------- Modal helpers ----------
export function openModal(id) {
  const m = document.getElementById(id);
  if (m) m.hidden = false;
  document.body.style.overflow = "hidden";
}
export function closeModal(id) {
  const m = document.getElementById(id);
  if (m) m.hidden = true;
  if (!["detailsBackdrop", "loginBackdrop", "adminBackdrop"].some(i => !document.getElementById(i)?.hidden)) {
    document.body.style.overflow = "";
  }
}

// ---------- Admin mount ----------
async function openAdmin() {
  if (!state.isAdmin) { openModal("loginBackdrop"); return; }
  openModal("adminBackdrop");
  if (!adminApi) {
    adminApi = await mountAdminDashboard({
      getAuthUser: () => state.authUser,
      onChanged: () => loadApps({ reset: true })
    });
  } else {
    adminApi.refresh();
  }
}

// Expose for admin module if needed.
window.__APP_NEST__ = { state, toast };
