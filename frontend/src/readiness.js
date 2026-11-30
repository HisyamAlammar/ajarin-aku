// Exam-readiness helpers. Everything here is derived from data the app really has: the evaluator's verdict per
// concept in the session report, the solo-question answer, the confidence the student gave, and the review
// schedule. Nothing predicts an exam grade.
import { inDays } from "./lib.js";

export const CALIBRATION = {
  calibrated: { tone: "ok", label: "tebakan dekat dengan skor" },
  overconfident: { tone: "warn", label: "tebakan di atas skor" },
  underconfident: { tone: "accent", label: "tebakan di bawah skor" },
};

export const dateLong = (iso) =>
  new Intl.DateTimeFormat("id", { weekday: "long", day: "numeric", month: "long" }).format(new Date(iso));

// Same values as REVIEW_CONCEPTS / REVIEW_TURNS in backend/app/projects.py.
export const REVIEW_CONCEPTS = 3;
export const REVIEW_TURNS = 8;

// A chapter counts as mastered when its last session scored >= 80 and the solo question was right (projects.py).
export const isMastered = (rep) => !!rep && rep.score_pct >= 80 && rep.transfer?.correct === true;

/** report.concepts -> { paham, sebagian, belum, total }; "belum" = not explained yet or still wrong, original order. */
export function groupConcepts(concepts = []) {
  const paham = [], sebagian = [], belum = [];
  for (const c of concepts) {
    if (c.status === "understood") paham.push(c);
    else if (c.status === "partial") sebagian.push(c);
    else belum.push(c);
  }
  return { paham, sebagian, belum, total: concepts.length };
}

// A report refers to the material used for that session. Replacing a chapter's material
// can change every page number, even while a new map is still waiting for approval.
function matchedSource(concept, chapter) {
  const mapped = chapter?.map?.concepts?.find((c) => c.id === concept.id);
  return mapped?.sources?.find((s) => s.verified && s.quote?.trim() && (
    chapter.material?.kind === "text" ? s.page === 0 :
    s.page > 0 && s.page <= chapter.material?.pages && concept.pages?.includes(s.page)
  ));
}

export function practiceTargets(rep, view, version = rep.map_version) {
  const chapter = view?.chapter;
  const sourceMap = view?.has_text && chapter?.id === rep.chapter_id && chapter.status === "ready"
    && version > 0 && version === chapter.map_version ? chapter : null;
  const weak = (rep.concepts || []).filter((c) => c.status !== "understood");
  const mis = rep.misconception;
  return weak.map((c, index) => {
    let reason = "Konsep ini belum muncul dalam penjelasan sesi ini.";
    let prompt = "Coba jelaskan artinya, lalu beri satu contoh.";
    let priority = 1;
    if (c.status === "partial") {
      reason = "Penjelasanmu baru mencakup sebagian konsep.";
      prompt = "Tambahkan alasan atau langkah yang menghubungkan contohmu dengan konsep ini.";
      priority = 2;
    }
    const correctBelief = mis?.belief && c.id === mis.concept && !mis.fixed;
    if (c.status === "misconception" || correctBelief) {
      reason = correctBelief
        ? (mis.reinforced ? "Penjelasanmu menguatkan keyakinan keliru Bobo." : "Keyakinan awal Bobo belum diluruskan.")
        : "Penjelasan terakhir untuk konsep ini masih keliru.";
      prompt = correctBelief
        ? `Bobo mengira “${mis.belief}”. Beri satu contoh yang menunjukkan letak kelirunya.`
        : "Bandingkan penjelasanmu dengan materi, lalu perbaiki bagian yang keliru.";
      priority = 0;
    }
    // The API sends reread hints in weak-concept order with a generated page suffix.
    // Bind the hint before sorting. Source links below use the independently verified map.
    const hint = rep.reread?.length === weak.length
      ? rep.reread[index]?.replace(/\s*\(materi hal\. [\d, ]+\)$/, "").trim()
      : null;
    return { ...c, reason, prompt, priority, hint: hint && hint !== c.label ? hint : null, source: matchedSource(c, sourceMap) };
  }).sort((a, b) => a.priority - b.priority);
}

export function studyActions(rep, targets, review) {
  const actions = targets.slice(0, 2).map((target) => ({ key: `concept-${target.id}`, target }));
  const mis = rep.misconception;
  if (mis?.belief && !mis.fixed && !targets.some((t) => t.id === mis.concept)) {
    actions.push({ key: "fix-belief", text: `Bobo mengira “${mis.belief}”. Luruskan dengan satu contoh saat berlatih lagi.` });
  }
  if (rep.transfer?.answered && !rep.transfer.correct) {
    actions.push({ key: "solo", text: rep.transfer.explanation
      ? "Baca pembahasan uji mandiri di rapor ini. Tutup pembahasannya dan jelaskan alasan jawabanmu dengan kata-kata sendiri."
      : "Kerjakan lagi soal uji mandiri tanpa bantuan. Jelaskan alasanmu sebelum memilih jawaban." });
  }
  if (isMastered(rep) && review?.due_at) {
    actions.push({ key: "remind", text: review.due ? "Sudah waktunya mengingat kembali. Buka bab ini dan ingatkan Bobo tanpa catatan."
      : `Pengingat berikutnya ${inDays(review.due_at)} (${dateLong(review.due_at)}). Coba jelaskan dari ingatan.` });
  } else if (!actions.length || !isMastered(rep)) {
    actions.push({ key: "recall", text: "Besok, coba jelaskan lagi tanpa membuka catatan." });
  }
  return actions.slice(0, 4);
}

/**
 * How this session was graded, or null when there is nothing to warn about. Never claims "graded by AI":
 * the server does not record per session whether the AI or the keyword rules graded each turn, unless
 * offlineTurns (number) is supplied by the backend.
 * live = true for the short wording shown while teaching.
 */
export function gradingNote({ offlineTurns, turns, sawOffline = false, mode, live = false } = {}) {
  const rules = "Dinilai dengan aturan kata kunci (mode offline), bukan AI. Anggap sebagai perkiraan kasar.";
  if (typeof offlineTurns === "number") {
    if (offlineTurns > 0) {
      return typeof turns === "number" && offlineTurns < turns
        ? "Sebagian giliran dinilai dengan aturan kata kunci (mode offline), bukan AI. Anggap sebagai perkiraan kasar."
        : rules;
    }
    return null;
  }
  if (sawOffline) return live ? "Mode offline: penilaian pakai aturan kata kunci, bisa meleset." : "Setidaknya satu giliran memakai aturan kata kunci. Anggap hasilnya sebagai perkiraan.";
  if (!live) return "Cara penilaian sesi ini belum tercatat. Gunakan rapor sebagai petunjuk latihan.";
  if (mode?.saving) {
    return "Kuota AI hari ini habis: penilaian pakai aturan kata kunci, bisa meleset.";
  }
  if (mode?.offline) {
    return "Mode offline: penilaian pakai aturan kata kunci, bisa meleset.";
  }
  return null;
}
