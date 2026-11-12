// All calls go to /api. Vite (dev) or Firebase Hosting (prod) forwards them to the backend.
const BASE = import.meta.env.VITE_API_BASE || "";

async function request(path, options = {}) {
  const res = await fetch(`${BASE}/api${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = typeof body.detail === "string" ? body.detail : "Server tidak bisa memproses permintaan ini.";
    throw new Error(detail);
  }
  return body;
}

export const api = {
  health: () => request("/health"),
  topics: () => request("/topics"),
  startSession: (topicId, confidence) =>
    request("/sessions", { method: "POST", body: JSON.stringify({ topic_id: topicId, confidence }) }),
  sendTurn: (sessionId, text) =>
    request(`/sessions/${sessionId}/turns`, { method: "POST", body: JSON.stringify({ text }) }),
  transferQuestion: (sessionId) => request(`/sessions/${sessionId}/transfer-question`),
  answerTransfer: (sessionId, answer) =>
    request(`/sessions/${sessionId}/transfer`, { method: "POST", body: JSON.stringify({ answer }) }),
  report: (sessionId) => request(`/sessions/${sessionId}/report`),
};
