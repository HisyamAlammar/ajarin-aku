// All calls go to /api. Vite (dev) and Caddy (VPS) forward them to the FastAPI backend.
import { humanToken } from "./human.js";

const BASE = import.meta.env.VITE_API_BASE || "";
const CLIENT_KEY = "ajarin-client";
let tabClientId = "";

// Until login exists, projects belong to a random id kept in this browser and sent with every request.
export function clientId() {
  let id = "";
  try { id = localStorage.getItem(CLIENT_KEY) || ""; } catch { /* private mode */ }
  if (!id) {
    try { id = sessionStorage.getItem(CLIENT_KEY) || tabClientId; } catch { id = tabClientId; }
  }
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    id = Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 32);
    try { localStorage.setItem(CLIENT_KEY, id); }
    catch {
      try { sessionStorage.setItem(CLIENT_KEY, id); } catch { /* in-memory fallback */ }
    }
  }
  tabClientId = id;
  return id;
}

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function send(path, { method, json, form, human, timeout }) {
  const headers = { "X-Ajarin-Client": clientId() };
  let body;
  if (json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(json);
  } else if (form) {
    body = form;
  }
  if (human) {
    let token;
    try { token = await humanToken(human); } catch (e) { throw new ApiError(e.message, 0); }
    if (token) headers["X-Turnstile-Token"] = token;
  }
  // without a limit a dropped mobile connection leaves the button spinning forever; uploads get no limit
  const ctl = new AbortController();
  const timer = form ? null : setTimeout(() => ctl.abort(), timeout || 30000);
  try {
    const res = await fetch(`${BASE}/api${path}`, { method, headers, body, signal: ctl.signal });
    return res;
  } catch {
    throw new ApiError("Tidak bisa terhubung ke server. Cek koneksi internetmu lalu coba lagi.", 0);
  } finally {
    clearTimeout(timer);
  }
}

// human: the Turnstile action for expensive requests (see human.js); a refused token is retried once with a fresh one.
async function request(path, { method = "GET", json, form, human, timeout } = {}) {
  let res = await send(path, { method, json, form, human, timeout });
  if (human && res.status === 403 && res.headers.get("X-Human-Check") === "failed") {
    res = await send(path, { method, json, form, human, timeout });
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    let msg = "Server tidak bisa memproses permintaan ini.";
    if (typeof data.detail === "string") msg = data.detail;
    else if (Array.isArray(data.detail)) msg = "Isian belum lengkap atau terlalu panjang.";
    else if (res.headers.get("cf-mitigated") === "challenge") {
      // Cloudflare wants a browser check, which a background request cannot show. A reload passes it.
      msg = "Cloudflare meminta pemeriksaan keamanan. Muat ulang halaman ini, lalu coba lagi.";
    } else if (res.status >= 500) msg = "Server sedang sibuk atau bermasalah. Coba lagi sebentar lagi.";
    if (res.status === 429) msg = data.detail || "Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.";
    throw new ApiError(msg, res.status);
  }
  return data;
}

export const api = {
  health: () => request("/health"),
  topics: () => request("/topics"),

  projects: () => request("/projects"),
  createProject: (p) => request("/projects", { method: "POST", json: p, human: "create_project" }),
  project: (id) => request(`/projects/${id}`),
  patchProject: (id, p) => request(`/projects/${id}`, { method: "PATCH", json: p }),
  deleteProject: (id) => request(`/projects/${id}`, { method: "DELETE" }),
  addChapter: (projectId, title) => request(`/projects/${projectId}/chapters`, { method: "POST", json: { title } }),
  reorder: (projectId, ids) => request(`/projects/${projectId}/chapters/reorder`, { method: "POST", json: { ids } }),

  chapter: (id) => request(`/chapters/${id}`),
  patchChapter: (id, p) => request(`/chapters/${id}`, { method: "PATCH", json: p }),
  deleteChapter: (id) => request(`/chapters/${id}`, { method: "DELETE" }),
  uploadPdf: (id, file) => {
    const form = new FormData();
    form.append("file", file);
    return request(`/chapters/${id}/material`, { method: "POST", form, human: "upload" });
  },
  uploadText: (id, text, name) => {
    const form = new FormData();
    form.append("text", text);
    if (name) form.append("name", name);
    return request(`/chapters/${id}/material`, { method: "POST", form, human: "upload" });
  },
  remap: (id) => request(`/chapters/${id}/remap`, { method: "POST", human: "remap" }),
  material: (id) => request(`/chapters/${id}/material`),
  materialFile: (id) => request(`/chapters/${id}/material/file`),
  saveMap: (id, map) => request(`/chapters/${id}/map`, { method: "PUT", json: { map } }),
  approveMap: (id, map) => request(`/chapters/${id}/map/approve`, { method: "POST", json: { map } }),
  mapVersion: (id, v) => request(`/chapters/${id}/map/versions/${v}`),
  startChapterSession: (id, confidence) =>
    request(`/chapters/${id}/sessions`, { method: "POST", json: { confidence }, human: "start_session" }),
  startReview: (id) => request(`/chapters/${id}/reviews`, { method: "POST", human: "start_review" }),
  finishReview: (sessionId) => request(`/sessions/${sessionId}/review/finish`, { method: "POST" }),

  startDemo: (topicId, confidence) =>
    request("/sessions", { method: "POST", json: { topic_id: topicId, confidence }, human: "start_session" }),
  session: (id) => request(`/sessions/${id}`),
  sendTurn: (id, text) => request(`/sessions/${id}/turns`, { method: "POST", json: { text }, timeout: 75000 }),
  transferQuestion: (id) => request(`/sessions/${id}/transfer-question`),
  answerTransfer: (id, answer) => request(`/sessions/${id}/transfer`, { method: "POST", json: { answer } }),
  report: (id) => request(`/sessions/${id}/report`),
};
