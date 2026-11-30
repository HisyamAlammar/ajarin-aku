import { useEffect, useState } from "react";
import { useAiMode } from "./aiMode.js";
import { Icon, Logo, ThemeToggle, ToastProvider } from "./components/ui.jsx";
import { useRoute, useTheme } from "./lib.js";
import ChapterPage from "./screens/Chapter.jsx";
import ProjectPage from "./screens/Project.jsx";
import SessionPage from "./screens/Session.jsx";
import Shelf from "./screens/Shelf.jsx";

export default function App() {
  const route = useRoute();
  const [theme, toggleTheme] = useTheme();

  useEffect(() => {
    const titles = { shelf: "Rak proyek", project: "Proyek", chapter: "Bab", session: "Kelas" };
    document.title = `${titles[route.name]} · Ajarin Aku`;
  }, [route.name]);

  return (
    <ToastProvider>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }}>Lewati ke isi</a>
      <header className="menubar">
        <div className="wrap">
          <a className="brand" href="#/" aria-label="Ajarin Aku, ke rak proyek">
            <Logo />
            <b>Ajarin <span>Aku</span></b>
          </a>
          <div className="status">
            <AiStatus />
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
          </div>
        </div>
      </header>
      <div className="desk">
        {route.name === "shelf" && <Shelf />}
        {route.name === "project" && <ProjectPage key={route.id} id={route.id} />}
        {route.name === "chapter" && <ChapterPage key={route.id} id={route.id} tab={route.tab} />}
        {route.name === "session" && <SessionPage key={route.id} id={route.id} />}
      </div>
    </ToastProvider>
  );
}

// Which AI is answering, so the student knows when the app runs on simple rules instead.
function AiStatus() {
  const { health: h } = useAiMode();
  const [open, setOpen] = useState(false);
  if (!h) return null;
  const saving = h.ai_budget === "exhausted";
  const tone = h.unreachable ? "bad" : h.offline ? "warn" : "ok";
  const text = h.unreachable ? "Server tidak terhubung" : saving ? "Mode hemat" : h.offline ? "Mode offline" : "AI aktif";
  const agents = h.agents || {};
  const name = { bobo: "Bobo", evaluator: "Penilai", extractor: "Pemeta materi" };
  return (
    <div className="aistatus" onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); } }}>
      <button type="button" className={`xpchip t-${tone}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="dot" />{text}
      </button>
      {open && (
        <div className="pop" role="dialog" aria-label="Status AI">
          {h.unreachable ? <p>Aplikasi tidak bisa menghubungi server. Coba muat ulang halaman.</p> : (
            <>
              <p className="small">{saving ? "Kuota AI hari ini sudah habis. Sampai tengah malam penilaian memakai aturan kata kunci; alurnya tetap bisa dicoba, dan AI aktif lagi besok."
                : h.offline ? "Server ini berjalan tanpa AI. Balasan Bobo memakai kalimat siap pakai dan penilaian memakai aturan kata kunci, jadi hasilnya bisa meleset. Alurnya tetap bisa dicoba." : "Siapa yang bekerja di balik layar:"}</p>
              <dl>
                {Object.entries(agents).map(([k, a]) => (
                  <div key={k}><dt>{name[k] || k}</dt><dd className="mono">{a.provider === "offline" ? "aturan (tanpa AI)" : a.provider}{a.fallback ? ` → ${a.fallback}` : ""}</dd></div>
                ))}
              </dl>
            </>
          )}
          <button type="button" className="x" aria-label="Tutup" onClick={() => setOpen(false)}><Icon name="x" size={14} /></button>
        </div>
      )}
    </div>
  );
}
