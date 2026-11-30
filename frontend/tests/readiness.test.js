import assert from "node:assert/strict";
import test from "node:test";
import { gradingNote, practiceTargets, studyActions } from "../src/readiness.js";

const report = {
  chapter_id: "chapter", map_version: 2, score_pct: 50,
  concepts: [
    { id: "loop", label: "Perulangan", status: "partial", pages: [1] },
    { id: "stop", label: "Kondisi berhenti", status: "misconception", pages: [2, 4] },
    { id: "order", label: "Urutan", status: "unknown", pages: [] },
    { id: "input", label: "Masukan", status: "understood" },
  ],
  misconception: { concept: "stop", fixed: false, belief: "Pencarian selalu menemukan hasil." },
  reread: ["Langkah yang diulang. (materi hal. 1)", "Syarat berhenti. (materi hal. 2, 4)", "Urutan"],
  transfer: { answered: true, correct: false },
};
const chapter = {
  id: "chapter", map_version: 2, status: "ready", material: { kind: "pdf", pages: 4 },
  map: { concepts: [{ id: "stop", sources: [
    { page: 2, verified: false, quote: "Belum cocok." },
    { page: 4, verified: true, quote: "Kondisi berhenti." },
  ] }] },
};

test("prioritises the misconception and keeps each topic's own hint and verified source", () => {
  const targets = practiceTargets(report, { has_text: true, chapter });
  assert.deepEqual(targets.map((t) => t.id), ["stop", "order", "loop"]);
  assert.equal(targets[0].hint, "Syarat berhenti.");
  assert.equal(targets[0].source.page, 4);
  assert.match(targets[0].prompt, /Pencarian selalu/);
  assert.equal(targets[1].hint, null);
  assert.equal(targets[2].hint, "Langkah yang diulang.");
  const actions = studyActions(report, targets);
  assert.deepEqual(actions.map((a) => a.key), ["concept-stop", "concept-order", "solo", "recall"]);
});

test("a historical, replaced, unavailable or unrelated source cannot open today's page", () => {
  const views = [
    null,
    { has_text: false, chapter },
    { has_text: true, chapter: { ...chapter, status: "draft" } },
    { has_text: true, chapter: { ...chapter, map_version: 3 } },
    { has_text: true, chapter: { ...chapter, id: "other" } },
    { has_text: true, chapter: { ...chapter, material: { kind: "pdf", pages: 3 } } },
  ];
  for (const view of views) assert.equal(practiceTargets(report, view)[0].source, undefined);
  assert.equal(practiceTargets({ ...report, chapter_id: null }, { has_text: true, chapter })[0].source, undefined);
});

test("pasted text has a verified source with no page number", () => {
  const text = { ...chapter, material: { kind: "text" }, map: { concepts: [
    { id: "order", sources: [{ page: 0, verified: true, quote: "Urutan langkah." }] },
  ] } };
  assert.equal(practiceTargets(report, { has_text: true, chapter: text })[1].source.page, 0);
});

test("old and offline sessions use only the recorded grading evidence", () => {
  assert.match(gradingNote({ mode: { saving: true } }), /belum tercatat/);
  assert.match(gradingNote({ sawOffline: true }), /Setidaknya satu/);
  assert.match(gradingNote({ offlineTurns: 1, turns: 3 }), /Sebagian giliran/);
  assert.equal(gradingNote({ offlineTurns: 0, turns: 3, mode: { offline: true } }), null);
  assert.match(gradingNote({ live: true, mode: { saving: true } }), /Kuota AI/);
});

test("a finished demo with no weak concepts can still recommend solo practice or recall", () => {
  const demo = { chapter_id: null, concepts: [], score_pct: 70, transfer: { answered: true, correct: false } };
  assert.deepEqual(studyActions(demo, []).map((a) => a.key), ["solo", "recall"]);
  const mastered = { ...demo, score_pct: 100, transfer: { answered: true, correct: true } };
  assert.deepEqual(studyActions(mastered, []).map((a) => a.key), ["recall"]);
  const review = { due: true, due_at: "2026-12-02T09:00:00Z" };
  assert.deepEqual(studyActions(mastered, [], review).map((a) => a.key), ["remind"]);
});
