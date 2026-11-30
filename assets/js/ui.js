/**
 * UI helpers — DOM utilities, formatting, toasts, sanitisation.
 */

export const CATEGORIES = [
  "All",
  "Video & Streaming",
  "Downloaders",
  "Tools & Utilities",
  "Photo & Editing",
  "Music & Audio",
  "Games",
  "Education",
  "Internet & Network",
  "Security",
  "Others"
];

export function el(tag, opts = {}, children = []) {
  const node = document.createElement(tag);
  if (opts.class) node.className = opts.class;
  if (opts.text != null) node.textContent = opts.text; // safe
  if (opts.html != null) node.innerHTML = opts.html;   // only for pre-vetted markup
  if (opts.attrs) for (const [k, v] of Object.entries(opts.attrs)) {
    if (v === false || v == null) continue;
    node.setAttribute(k, v === true ? "" : v);
  }
  if (opts.on) for (const [evt, fn] of Object.entries(opts.on)) node.addEventListener(evt, fn);
  for (const c of [].concat(children)) if (c) node.appendChild(
    typeof c === "string" ? document.createTextNode(c) : c
  );
  return node;
}

export function fmtNumber(n) {
  if (n == null) return "0";
  const num = Number(n);
  if (num >= 1e6) return (num / 1e6).toFixed(1) + "M";
  if (num >= 1e3) return (num / 1e3).toFixed(1) + "k";
  return String(num);
}

export function fmtDate(ts) {
  if (!ts) return "—";
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

/** Validate & sanitise an https URL (returns null if invalid). */
export function safeHttpsUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" ? u.href : null;
  } catch { return null; }
}

/** Only allow github.com / api.github.com hosts. */
export function isGithubHost(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && (
      u.hostname === "github.com" ||
      u.hostname === "www.github.com" ||
      u.hostname === "api.github.com" ||
      u.hostname === "objects.githubusercontent.com" ||
      u.hostname.endsWith(".githubusercontent.com")
    );
  } catch { return false; }
}

export function toast(message, type = "info", ttl = 4200) {
  const wrap = document.getElementById("toastWrap");
  if (!wrap) return;
  const t = el("div", { class: `toast ${type}`, text: message });
  wrap.appendChild(t);
  setTimeout(() => t.remove(), ttl);
}

export function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

/** Debounce helper. */
export function debounce(fn, wait = 220) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}
