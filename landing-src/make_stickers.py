"""Render Bobo's 17 expression stickers once and save them as small WebP files in stickers/,
plus poster.webp: a still Bobo shown in the hero until the 3D one loads on devices without a GPU.

The hosted landing page shows these files instead of rendering the stickers in every visitor's browser.
Run it again only when Bobo's look or expressions change:

    python3 build.py && python3 make_stickers.py && python3 build.py

Needs Python Playwright with Chromium, and Pillow.
"""
import base64
import functools
import http.server
import io
import threading
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

HERE = Path(__file__).parent
SITE = HERE.parent / "landing"
OUT = HERE / "stickers"


def serve():
    http.server.SimpleHTTPRequestHandler.log_message = lambda *a: None
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(SITE))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


httpd = serve()
OUT.mkdir(exist_ok=True)
with sync_playwright() as p:
    browser = p.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    # ask the page to render the stickers itself, even if the build already ships them
    page.add_init_script("document.addEventListener('DOMContentLoaded', () => { delete document.documentElement.dataset.stickers; })")
    page.goto(f"http://127.0.0.1:{httpd.server_address[1]}/index.html")
    page.wait_for_selector("#kgroups .stk")
    page.mouse.move(200, 200)  # without a GPU the 3D code loads on the first interaction
    page.locator("#kgroups").scroll_into_view_if_needed()
    total = page.locator("#kgroups .stk").count()
    page.wait_for_function(f"document.querySelectorAll('#kgroups .stk img').length >= {total}", timeout=180_000)
    items = page.evaluate("""() => [...document.querySelectorAll('#kgroups .stk')].map(b => [b.dataset.mood, b.querySelector('img').src])""")
    browser.close()
httpd.shutdown()

for key, url in items:
    png = base64.b64decode(url.split(",", 1)[1])
    Image.open(io.BytesIO(png)).save(OUT / f"{key}.webp", "WEBP", quality=88, method=6)
# a still Bobo for the hero slot, cropped to his outline
still = Image.open(OUT / "neutral.webp").convert("RGBA")
still.crop(still.getchannel("A").getbbox()).save(OUT / "poster.webp", "WEBP", quality=90, method=6)
print(f"{len(items)} stickers, {sum(f.stat().st_size for f in OUT.glob('*.webp')) / 1024:.1f} KB in {OUT}")
