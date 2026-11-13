// All calls go to /api. Vite (dev) and Caddy (VPS) forward them to the FastAPI backend.
const BASE = import.meta.env.VITE_API_BASE || "";
const CLIENT_KEY = "ajarin-client";

// Until login exists, projects belong to a random id kept in this browser and sent with every request.
export function clientId() {
  let id = "";
  try { id = localStorage.getItem(CLIENT_KEY) || ""; } catch { /* private mode */ }
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    id = Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 32);
    try { localStorage.setItem(CLIENT_KEY, id); } catch { /* the id then lasts for this tab only */ }
  }
  return id;
}

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function request(path, { method = "GET", json, form } = {}) {
  const headers = { "X-Ajarin-Client": clientId() };
  let body;
  if (json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(json);
  } else if (form) {
    body = form;
  }
  let res;
  try {
    res = await fetch(`${BASE}/api${path}`, { method, headers, body });
  } catch {
    throw new ApiError("Tidak bisa terhubung ke server. Cek koneksi internetmu lalu coba lagi.", 0);
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    let msg = "Server tidak bisa memproses permintaan ini.";
    if (typeof data.detail === "string") msg = data.detail;
    else if (Array.isArray(data.detail)) msg = "Isian belum lengkap atau terlalu panjang.";
    if (res.status === 429) msg = data.detail || "Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.";
    throw new ApiError(msg, res.status);
  }
  return data;
}

export const api = {
  health: () => request("/health"),
  topics: () => request("/topics"),

  projects: () => request("/projects"),
  createProject: (p) => request("/projects", { method: "POST", json: p }),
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
    return request(`/chapters/${id}/material`, { method: "POST", form });
  },
  uploadText: (id, text, name) => {
    const form = new FormData();
    form.append("text", text);
    if (name) form.append("name", name);
    return request(`/chapters/${id}/material`, { method: "POST", form });
  },
  remap: (id) => request(`/chapters/${id}/remap`, { method: "POST" }),
  material: (id) => request(`/chapters/${id}/material`),
  saveMap: (id, map) => request(`/chapters/${id}/map`, { method: "PUT", json: { map } }),
  approveMap: (id, map) => request(`/chapters/${id}/map/approve`, { method: "POST", json: { map } }),
  mapVersion: (id, v) => request(`/chapters/${id}/map/versions/${v}`),
  startChapterSession: (id, confidence) => request(`/chapters/${id}/sessions`, { method: "POST", json: { confidence } }),
  startReview: (id) => request(`/chapters/${id}/reviews`, { method: "POST" }),
  finishReview: (sessionId) => request(`/sessions/${sessionId}/review/finish`, { method: "POST" }),

  startDemo: (topicId, confidence) => request("/sessions", { method: "POST", json: { topic_id: topicId, confidence } }),
  session: (id) => request(`/sessions/${id}`),
  sendTurn: (id, text) => request(`/sessions/${id}/turns`, { method: "POST", json: { text } }),
  transferQuestion: (id) => request(`/sessions/${id}/transfer-question`),
  answerTransfer: (id, answer) => request(`/sessions/${id}/transfer`, { method: "POST", json: { answer } }),
  report: (id) => request(`/sessions/${id}/report`),
};
