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
