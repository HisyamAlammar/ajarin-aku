"""Build the static site in ../landing from the sources in pages/.

pages/landing.html and pages/bobo-lab.html are page fragments (the claude.ai artifact host adds
the document skeleton). For hosting they are wrapped into full documents. segera.html is made
from pages/segera.src.html plus pieces of the landing page, so Bobo and the theme stay identical.

For hosting, every page is then made lighter (see host()):
- fonts are served from /fonts instead of Google Fonts (no render-blocking third-party CSS),
- the 3D module and three.js are bundled and minified into /assets (only the parts of three.js
  that are used), instead of an import map to a CDN.
The sources keep the CDN and Google Fonts so they still work as claude.ai artifacts.

Usage:  npm install && python3 build.py        (writes ../landing)
"""
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import quote

HERE = Path(__file__).parent
PAGES = HERE / "pages"
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent / "landing"
OUT.mkdir(parents=True, exist_ok=True)

landing = (PAGES / "landing.html").read_text(encoding="utf-8")
lab = (PAGES / "bobo-lab.html").read_text(encoding="utf-8")
seg_src = (PAGES / "segera.src.html").read_text(encoding="utf-8")

FAVICON_SVG = ("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'>"
               "<circle cx='32' cy='32' r='30' fill='#f4b731'/>"
               "<rect x='11' y='18' width='42' height='26' rx='12' fill='#0d1626'/>"
               "<rect x='21' y='24' width='7' height='13' rx='3.5' fill='#5fd6de'/>"
               "<rect x='36' y='24' width='7' height='13' rx='3.5' fill='#5fd6de'/></svg>")
FAVICON = "data:image/svg+xml," + quote(FAVICON_SVG, safe="/:=' ")


def between(text, start, end, include_end=True):
    i = text.index(start)
    j = text.index(end, i)
    return text[i:j + len(end)] if include_end else text[i:j]


def lines_from(text, first, last):
    """From the line that starts with `first` through the line that starts with `last`."""
    rows = text.split("\n")
    a = next(k for k, r in enumerate(rows) if r.startswith(first))
    b = next(k for k in range(a, len(rows)) if rows[k].startswith(last))
    return "\n".join(rows[a:b + 1])


def wrap(fragment, lang, metas):
    head_end = fragment.index("</style>") + len("</style>")
    head, body = fragment[:head_end], fragment[head_end:]
    head = head.replace('<meta name="claude:viewport-fit-sides" content="cover">\n', "")
    return ("<!doctype html>\n"
            f'<html lang="{lang}">\n<head>\n<meta charset="utf-8">\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
            + metas + f'<link rel="icon" href="{FAVICON}">\n'
            + head + "\n</head>\n<body>" + body.rstrip() + "\n</body>\n</html>\n")


# ---------- index.html ----------
index_metas = (
    '<meta name="description" content="Ajari Bobo materi kuliahmu. Kalau Bobo paham, berarti kamu juga paham. Prototipe Ajarin Aku untuk STACK 2026.">\n'
    '<meta property="og:title" content="Ajarin Aku">\n'
    '<meta property="og:description" content="Ajari Bobo, murid AI yang membawa satu miskonsepsi. Kalau Bobo paham, berarti kamu juga paham.">\n'
    '<meta property="og:type" content="website">\n'
    '<meta name="theme-color" content="#fbfaf5">\n')
pages = {"index": wrap(landing, "id", index_metas)}

# ---------- bobo-lab.html ----------
lab_metas = ('<meta name="description" content="Bobo Lab: 17 ekspresi Bobo, murid AI di Ajarin Aku.">\n'
             '<meta name="robots" content="noindex">\n')
pages["bobo-lab"] = wrap(lab, "id", lab_metas)

# ---------- segera.html ----------
css = landing[landing.index("<style>"):landing.index("</style>")]
base_css = "\n".join([
    lines_from(css, ":root{", ".slot{"),
    lines_from(css, "/* ---------- menubar", "@media (max-width:420px)"),
    lines_from(css, "/* ---------- windows", ".caption{"),
    lines_from(css, ".pillbtn{", ".silver{"),
    lines_from(css, ".sticky{", ".sticky{"),
    lines_from(css, ".minibtn{", ".minibtn{"),
    lines_from(css, ".paperzone{", "@media (max-width:1300px){.paperzone::after"),
])

after_footer = landing[landing.index("</footer>"):]
doodles = between(after_footer, "<script>\n", "</script>", include_end=False)[len("<script>\n"):].rstrip()
assert "doodle" in doodles, "first script after the footer should be the doodle generator"

module = landing[landing.index('<script type="module">'):]
bobo = between(module, "/* ================= helpers", "/* ================= stickers", include_end=False).rstrip()
TUFT = "part(headPivot, new THREE.TorusGeometry(0.11, 0.04, 8, 18, Math.PI * 1.4)"
assert bobo.count(TUFT) == 1, "hair tuft line moved; update build script"
bobo = bobo.replace(TUFT, "const tuft = " + TUFT)
for name in ("function applyRig", "function drawFace", "function drawEmote", "const MOODS", "function burst"):
    assert name in bobo, name

seg = (seg_src.replace("/*@BASECSS@*/", base_css)
              .replace("/*@DOODLES@*/", doodles)
              .replace("/*@BOBO@*/", bobo)
              .replace("/*@FAVICON@*/", FAVICON))
assert "/*@" not in seg
pages["segera"] = seg


# ---------- hosting: local fonts and bundled modules ----------
FONTS = {  # family as the pages name it -> fontsource variable file (latin subset)
    "Bricolage Grotesque": ("bricolage-grotesque", "bricolage-grotesque-latin-opsz-normal.woff2", "200 800"),
    "Plus Jakarta Sans": ("plus-jakarta-sans", "plus-jakarta-sans-latin-wght-normal.woff2", "200 800"),
    "JetBrains Mono": ("jetbrains-mono", "jetbrains-mono-latin-wght-normal.woff2", "100 800"),
    "Caveat": ("caveat", "caveat-latin-wght-normal.woff2", "400 700"),
}
PRELOAD = ("Bricolage Grotesque", "Plus Jakarta Sans")  # the headline and body text
LATIN = ("U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,"
         "U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD")
GOOGLE = re.compile(r'<link rel="preconnect" href="https://fonts\.googleapis\.com">\n'
                    r'<link rel="preconnect" href="https://fonts\.gstatic\.com" crossorigin>\n'
                    r'<link rel="stylesheet" href="https://fonts\.googleapis\.com/css2\?[^"]*">')


def font_tags():
    out = (OUT / "fonts")
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir()
    pre, faces = [], []
    for family, (pkg, file, weight) in FONTS.items():
        shutil.copy(HERE / "node_modules" / "@fontsource-variable" / pkg / "files" / file, out / file)
        if family in PRELOAD:
            pre.append(f'<link rel="preload" href="fonts/{file}" as="font" type="font/woff2" crossorigin>')
        faces.append(f"@font-face{{font-family:'{family}';font-style:normal;font-display:swap;font-weight:{weight};"
                     f"src:url(fonts/{file}) format('woff2');unicode-range:{LATIN}}}")
    return "\n".join(pre) + "\n<style>" + "".join(faces) + "</style>"


# When to start the 3D code. With a GPU: right after the first paint, so text and the loading screen show at
# once even on slow networks. Without one (software WebGL, which is also how Lighthouse and PageSpeed test):
# a still Bobo is shown and the 3D code loads on the visitor's first interaction, because compiling and
# drawing 3D without a GPU would freeze the page for seconds.
START = """(()=>{const d=document.documentElement;let on=0;const go=()=>{if(on)return;on=1;
const s=document.createElement("script");s.type="module";s.src="@ENTRY@";document.body.append(s)};
let soft=false;try{const g=document.createElement("canvas").getContext("webgl");
if(!g)soft=true;else{const e=g.getExtension("WEBGL_debug_renderer_info");
soft=/swiftshader|llvmpipe|softpipe|software|basic render/i.test(g.getParameter(e?e.UNMASKED_RENDERER_WEBGL:g.RENDERER)||"");
const l=g.getExtension("WEBGL_lose_context");l&&l.loseContext()}}catch(x){}
if(soft){d.classList.add("bobo-later");window.__bootReady&&window.__bootReady();
["pointerdown","pointermove","keydown","wheel","touchstart","scroll"].forEach(v=>addEventListener(v,go,{once:true,passive:true}))}
else addEventListener("DOMContentLoaded",()=>requestAnimationFrame(()=>setTimeout(go)))})()""".replace("\n", "")
MODULE = re.compile(r'<script type="importmap">.*?</script>\n?', re.S)
INLINE_MODULE = re.compile(r'<script type="module">\n(.*?)</script>', re.S)


def bundle(pages):
    """One esbuild run for all pages; three.js lands in a shared chunk the browser caches once."""
    tmp = HERE / ".build"
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir()
    assets = OUT / "assets"
    shutil.rmtree(assets, ignore_errors=True)
    entries = []
    for name, html in pages.items():
        m = INLINE_MODULE.search(html)
        if m:
            (tmp / f"{name}.js").write_text(m.group(1), encoding="utf-8")
            entries.append(str(tmp / f"{name}.js"))
    subprocess.run([str(HERE / "node_modules" / ".bin" / "esbuild"), *entries, "--bundle", "--format=esm", "--splitting",
                    "--minify", "--target=es2022", "--legal-comments=none", f"--outdir={assets}",
                    "--entry-names=[name]-[hash]", "--chunk-names=three-[hash]", f"--metafile={tmp / 'meta.json'}",
                    "--log-level=warning"], check=True, cwd=HERE)
    meta = json.loads((tmp / "meta.json").read_text())
    files = {}
    for path, info in meta["outputs"].items():
        if info.get("entryPoint"):
            name = Path(info["entryPoint"]).stem
            chunks = [Path(i["path"]).name for i in info.get("imports", []) if i.get("kind") == "import-statement"]
            files[name] = (Path(path).name, chunks)
    shutil.rmtree(tmp)
    return files


STICKERS = HERE / "stickers"  # made by make_stickers.py


def host(name, html, fonts, files):
    if name == "index" and any(STICKERS.glob("*.webp")):
        html = html.replace('<html lang="id">', '<html lang="id" data-stickers="stickers/">', 1)
    html, n = GOOGLE.subn(lambda _: fonts, html)
    assert n == 1, f"{name}: Google Fonts link not found"
    if name in files:
        entry, chunks = files[name]
        tag = "<script>" + START.replace("@ENTRY@", f"assets/{entry}") + "</script>"
        html = MODULE.sub("", html, count=1)
        html, n = INLINE_MODULE.subn(lambda _: tag, html, count=1)
        assert n == 1, name
    return html


shutil.rmtree(OUT / "stickers", ignore_errors=True)
if any(STICKERS.glob("*.webp")):
    shutil.copytree(STICKERS, OUT / "stickers")
fonts = font_tags()
files = bundle(pages)
for name, html in pages.items():
    (OUT / f"{name}.html").write_text(host(name, html, fonts, files), encoding="utf-8")

# long cache for files whose names change with their content
(OUT / "vercel.json").write_text(json.dumps({"headers": [
    {"source": "/assets/(.*)", "headers": [{"key": "Cache-Control", "value": "public, max-age=31536000, immutable"}]},
    {"source": "/fonts/(.*)", "headers": [{"key": "Cache-Control", "value": "public, max-age=31536000, immutable"}]},
    {"source": "/stickers/(.*)", "headers": [{"key": "Cache-Control", "value": "public, max-age=86400"}]},
]}, indent=2) + "\n", encoding="utf-8")

for f in sorted(OUT.rglob("*")):
    if f.is_file():
        print(f"{str(f.relative_to(OUT)):48} {f.stat().st_size / 1024:7.1f} KB")
