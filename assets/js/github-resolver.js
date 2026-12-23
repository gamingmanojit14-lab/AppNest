/**
 * GitHub Release URL resolver.
 * Supports:
 *   A) Direct APK asset URL:
 *        https://github.com/OWNER/REPO/releases/download/TAG/file.apk
 *   B) Release page URL:
 *        https://github.com/OWNER/REPO/releases/tag/TAG
 *   C) Latest release URL:
 *        https://github.com/OWNER/REPO/releases/latest
 *
 * Uses the public GitHub REST API — no token required for
 * public repositories. Handles rate limits gracefully.
 */

const GH_API = "https://api.github.com";
const DIRECT_RE = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([^/?#]+\.apk)(?:[?#].*)?$/i;
const TAG_RE   = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/tag\/([^/?#]+)\/?$/i;
const LATEST_RE= /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/latest\/?$/i;

/**
 * Parse any supported GitHub URL.
 * @returns {{kind: 'direct'|'tag'|'latest', owner, repo, tag?, assetName?, url}}
 */
export function parseGithubUrl(raw) {
  const url = (raw || "").trim();
  let m = url.match(DIRECT_RE);
  if (m) return { kind: "direct", owner: m[1], repo: m[2], tag: m[3], assetName: m[4], url };

  m = url.match(TAG_RE);
  if (m) return { kind: "tag", owner: m[1], repo: m[2], tag: decodeURIComponent(m[3]), url };

  m = url.match(LATEST_RE);
  if (m) return { kind: "latest", owner: m[1], repo: m[2], url };

  throw new Error(
    "Unsupported GitHub URL. Use a release page URL (…/releases/tag/v1.0.0), " +
    "a latest-release URL (…/releases/latest), or a direct .apk asset URL."
  );
}

/** Validate a direct APK asset URL. */
export function validateDirectApkUrl(raw) {
  const m = (raw || "").trim().match(DIRECT_RE);
  if (!m) throw new Error("URL must be a GitHub release download URL ending in .apk");
  return true;
}

async function ghFetch(path) {
  const res = await fetch(`${GH_API}${path}`, {
    headers: { Accept: "application/vnd.github+json" }
  });
  if (res.status === 403) {
    const remain = res.headers.get("x-ratelimit-remaining");
    if (remain === "0") {
      const reset = res.headers.get("x-ratelimit-reset");
      const when = reset ? new Date(Number(reset) * 1000).toLocaleTimeString() : "soon";
      throw new Error(`GitHub API rate limit exceeded. Try again after ${when}.`);
    }
    throw new Error("GitHub API access forbidden.");
  }
  if (res.status === 404) throw new Error("Release or repository not found (is the repo public?).");
  if (!res.ok) throw new Error(`GitHub API error ${res.status}`);
  return res.json();
}

/**
 * Resolve APK assets for a release URL.
 * @returns {Promise<{owner, repo, tag, assets: Array<{name, size, browser_download_url}>, releasePageUrl}>}
 */
export async function resolveApkAssets(rawUrl) {
  const p = parseGithubUrl(rawUrl);

  if (p.kind === "direct") {
    return {
      owner: p.owner, repo: p.repo, tag: p.tag,
      releasePageUrl: `https://github.com/${p.owner}/${p.repo}/releases/tag/${p.tag}`,
      assets: [{ name: p.assetName, size: null, browser_download_url: p.url }]
    };
  }

  let release;
  if (p.kind === "latest") {
    release = await ghFetch(`/repos/${p.owner}/${p.repo}/releases/latest`);
  } else {
    release = await ghFetch(`/repos/${p.owner}/${p.repo}/releases/tags/${encodeURIComponent(p.tag)}`);
  }

  const apkAssets = (release.assets || [])
    .filter(a => /\.apk$/i.test(a.name))
    .map(a => ({ name: a.name, size: a.size, browser_download_url: a.browser_download_url }));

  if (!apkAssets.length) {
    throw new Error(`No APK assets found in release "${release.tag_name}".`);
  }

  return {
    owner: p.owner, repo: p.repo, tag: release.tag_name,
    releasePageUrl: release.html_url,
    assets: apkAssets
  };
}


/**
 * Scan a public GitHub repository and infer Android app metadata.
 * No token is required for public repositories (subject to GitHub rate limits).
 * Metadata is best-effort: values are only filled when a source is found.
 */
export async function scanGithubRepository(raw) {
  const u = new URL((raw || "").trim());
  if (u.protocol !== "https:" || u.hostname !== "github.com") {
    throw new Error("Enter a valid public GitHub repository URL.");
  }
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length < 2) throw new Error("Repository URL must look like https://github.com/OWNER/REPO");
  const owner = parts[0], repo = parts[1].replace(/\.git$/i, "");
  const headers = { Accept: "application/vnd.github+json" };
  async function api(path) {
    const res = await fetch(`${GH_API}${path}`, { headers });
    if (res.status === 404) return null;
    if (res.status === 403 || res.status === 429) throw new Error("GitHub API rate limit reached. Wait a while and try again.");
    if (!res.ok) throw new Error(`GitHub API error (${res.status}).`);
    return res.json();
  }
  const repoInfo = await api(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
  if (!repoInfo) throw new Error("Repository not found or not public.");
  const [readme, tree] = await Promise.all([
    api(`/repos/${owner}/${repo}/readme`),
    api(`/repos/${owner}/${repo}/git/trees/${encodeURIComponent(repoInfo.default_branch || "main")}?recursive=1`)
  ]);
  // GitHub returns at most 100 releases per page. Walk pages so older APK releases are retained.
  const releases = [];
  for (let page = 1; page <= 10; page++) {
    const pageRows = await api(`/repos/${owner}/${repo}/releases?per_page=100&page=${page}`) || [];
    releases.push(...pageRows);
    if (pageRows.length < 100) break;
  }
  const decode = b64 => {
    try { return decodeURIComponent(escape(atob((b64 || "").replace(/\n/g, "")))); }
    catch { try { return atob((b64 || "").replace(/\n/g, "")); } catch { return ""; } }
  };
  const readmeText = readme?.content ? decode(readme.content) : "";
  const files = (tree?.tree || []).filter(x => x.type === "blob").map(x => x.path);
  const findFile = regex => files.find(f => regex.test(f));
  const gradlePath = findFile(/(^|\/)app\/build\.gradle(\.kts)?$/i) || findFile(/(^|\/)build\.gradle(\.kts)?$/i);
  let gradleText = "";
  if (gradlePath) {
    const blob = await api(`/repos/${owner}/${repo}/contents/${gradlePath.split("/").map(encodeURIComponent).join("/")}`);
    if (blob?.content) gradleText = decode(blob.content);
  }
  const manifestPath = findFile(/(^|\/)AndroidManifest\.xml$/i);
  let manifestText = "";
  if (manifestPath) {
    const blob = await api(`/repos/${owner}/${repo}/contents/${manifestPath.split("/").map(encodeURIComponent).join("/")}`);
    if (blob?.content) manifestText = decode(blob.content);
  }
  const readmeTitle = (readmeText.match(/^#\s+(.+)$/m) || [])[1]?.trim();
  const gradleVersion = (gradleText.match(/versionName\s*[= ]\s*["']([^"']+)["']/) || [])[1];
  const gradleCode = (gradleText.match(/versionCode\s*[= ]\s*(\d+)/) || [])[1];
  const latestRelease = (releases || []).find(r => !r.draft && !r.prerelease) || (releases || [])[0] || null;
  const releaseVersion = latestRelease?.tag_name?.replace(/^v/i, "");
  const releaseApks = (releases || []).flatMap(r => (r.assets || [])
    .filter(a => /\.apk$/i.test(a.name))
    .map(a => ({ name:a.name, size:a.size, url:a.browser_download_url, release:r, source: "release" })));
  const repositoryApks = (tree?.tree || []).filter(x => x.type === "blob" && /\.apk$/i.test(x.path))
    .map(x => ({ name: x.path.split("/").pop(), path: x.path, size: x.size || null,
      url: `https://raw.githubusercontent.com/${owner}/${repo}/${repoInfo.default_branch}/${x.path.split("/").map(encodeURIComponent).join("/")}`,
      release: null, source: "repository" }));
  const apkAssets = [...releaseApks, ...repositoryApks];
  const imagePaths = files.filter(f => /\.(png|jpe?g|webp|svg)$/i.test(f));
  const preferred = imagePaths.find(f => /(^|\/)(app[-_]?icon|ic_launcher|logo|icon)([-_.@/]|$)/i.test(f))
    || imagePaths.find(f => /(^|\/)assets?\//i.test(f))
    || imagePaths[0];
  const iconUrl = preferred
    ? `https://raw.githubusercontent.com/${owner}/${repo}/${repoInfo.default_branch}/${preferred.split("/").map(encodeURIComponent).join("/")}`
    : "";
  const description = (repoInfo.description || (readmeText
    .replace(/^#.*$/gm, "").replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[[^\]]+\]\([^)]+\)/g, "$1").trim().split(/\n\s*\n/)[0])) || "";
  const release = latestRelease;
  return {
    owner, repo, repositoryUrl: repoInfo.html_url,
    name: readmeTitle || repoInfo.name.replace(/[-_]/g, " "),
    description: description.slice(0, 2000),
    iconUrl,
    version: gradleVersion || releaseVersion || "",
    versionCode: gradleCode ? Number(gradleCode) : null,
    releasePageUrl: release?.html_url || `https://github.com/${owner}/${repo}/releases`,
    releaseNotes: release?.body || "",
    latestReleaseTag: release?.tag_name || "",
    apkAssets,
    defaultBranch: repoInfo.default_branch,
    hasAndroidManifest: !!manifestPath,
    hasGradleFile: !!gradlePath,
    imageCandidates: imagePaths.slice(0, 40).map(path => ({
      path,
      url: `https://raw.githubusercontent.com/${owner}/${repo}/${repoInfo.default_branch}/${path.split("/").map(encodeURIComponent).join("/")}`
    }))
  };
}


/** Fetch every public repository for a GitHub user/org (up to safety limit). */
export async function scanGithubProfile(raw, maxRepos = 1000, onProgress = () => {}) {
  const url = new URL((raw || "").trim());
  if (url.protocol !== "https:" || !["github.com", "www.github.com"].includes(url.hostname)) {
    throw new Error("Enter a GitHub profile URL such as https://github.com/USERNAME");
  }
  const username = url.pathname.split("/").filter(Boolean)[0];
  if (!username || ["settings", "explore", "topics", "marketplace", "features"].includes(username.toLowerCase())) {
    throw new Error("This is not a valid GitHub user/organization profile URL.");
  }
  const profile = await ghFetch(`/users/${encodeURIComponent(username)}`);
  const endpoint = profile?.type === "Organization" ? `/orgs/${encodeURIComponent(username)}/repos?type=public&sort=updated&per_page=100&page=` : `/users/${encodeURIComponent(username)}/repos?type=owner&sort=updated&per_page=100&page=`;
  const all = [];
  for (let page = 1; page <= 10 && all.length < maxRepos; page++) {
    const rows = await ghFetch(`${endpoint}${page}`);
    if (!Array.isArray(rows) || !rows.length) break;
    all.push(...rows.slice(0, Math.max(0, maxRepos - all.length)));
    onProgress({ stage: "repositories", done: all.length, total: maxRepos, username });
    if (rows.length < 100) break;
  }
  const results = [];
  for (let i = 0; i < all.length; i++) {
    onProgress({ stage: "scanning", done: i + 1, total: all.length, repository: all[i].full_name });
    try {
      const scanned = await scanGithubRepository(all[i].html_url);
      if (scanned.apkAssets.length) results.push(scanned);
    } catch (error) {
      results.push({ owner: all[i].owner.login, repo: all[i].name, repositoryUrl: all[i].html_url,
        name: all[i].name.replace(/[-_]/g, " "), description: all[i].description || "",
        iconUrl: "", version: "", versionCode: null,
        releasePageUrl: `${all[i].html_url}/releases`, releaseNotes: "",
        apkAssets: [], scanError: error.message, imageCandidates: [] });
    }
  }
  return { username, repositoriesScanned: all.length, results };
}

/** Search public repositories globally by category/query, then inspect APK releases. */
export async function searchGithubApkRepositories({ category = "Android", query = "", limit = 20, onProgress = () => {} } = {}) {
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 20));
  const categoryTerms = {
    "All Categories": "android",
    "Video & Streaming": "android video OR streaming",
    "Downloaders": "android downloader",
    "Tools & Utilities": "android tools",
    "Photo & Editing": "android photo OR image editor",
    "Music & Audio": "android music OR audio",
    "Games": "android game",
    "Education": "android education",
    "Internet & Network": "android network OR browser",
    "Security": "android security",
    "Others": "android"
  };
  const terms = [categoryTerms[category] || category, query.trim()].filter(Boolean).join(" ");
  const q = `${terms} in:name,description,readme`;
  const found = await ghFetch(`/search/repositories?q=${encodeURIComponent(q)}&sort=updated&order=desc&per_page=${safeLimit}`);
  const results = [];
  const repos = found.items || [];
  for (let i = 0; i < repos.length; i++) {
    onProgress({ stage: "scanning", done: i + 1, total: repos.length, repository: repos[i].full_name });
    try {
      const scanned = await scanGithubRepository(repos[i].html_url);
      if (scanned.apkAssets.length) results.push(scanned);
    } catch (error) {
      // A single inaccessible or rate-limited repository should not erase earlier results.
      if (/rate limit/i.test(error.message)) throw error;
    }
  }
  return { query: q, repositoriesScanned: repos.length, results };
}
