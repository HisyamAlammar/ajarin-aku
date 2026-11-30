// One GET /api/health per page load, shared by the header status chip, the session screens and the
// chapter readiness panel, so every screen tells the student the same thing about how grading works.
import { useEffect, useState } from "react";
import { api } from "./api.js";

let pending = null;
const fetchHealth = () => (pending ||= api.health().catch(() => ({ ok: false, unreachable: true })));

function modeOf(health) {
  if (!health) return { loading: true, unreachable: false, offline: false, saving: false, health: null };
  return {
    loading: false,
    unreachable: !!health.unreachable,
    offline: health.offline === true, // no AI key on the server, or today's AI budget is used up
    saving: health.ai_budget === "exhausted",
    health,
  };
}

export function useAiMode() {
  const [health, setHealth] = useState(null);
  useEffect(() => {
    let live = true;
    fetchHealth().then((h) => live && setHealth(h));
    return () => { live = false; };
  }, []);
  return modeOf(health);
}
