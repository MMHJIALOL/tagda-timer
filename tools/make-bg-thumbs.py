"""Draw assets/bg-thumbs.webp, the preview tiles in Appearance's background picker.

One column, one tile per shader, in SHADER_NAMES order. Run again after adding,
removing or reordering a shader in js/bg.js:

    python tools/make-bg-thumbs.py

Only the tiles' light and dark matter: the picker tints them with the theme's
own accents (css/components.css, .bg-thumb).
"""
import base64, functools, http.server, io, pathlib, threading
from PIL import Image, ImageFilter
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
W, H, SCALE = 256, 160, 4
# Points too small to survive the shrink: grow them by this many pixels first.
GROW = {'stars': 9}


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome')
    page = b.new_page()
    page.goto(f'http://127.0.0.1:{srv.server_port}/robots.txt')
    names, shots = page.evaluate('''async ([w, h]) => {
      const { Background, SHADER_NAMES } = await import('/js/bg.js');
      const c = document.createElement('canvas');
      c.style.cssText = `position:fixed;inset:0;width:${w}px;height:${h}px`;
      document.body.append(c);
      const bg = new Background(c, document.createElement('div'));
      bg.init(); bg.stop(); bg._t = 40;
      const out = [];
      for (const n of SHADER_NAMES) { bg.setShader(n); bg.resize(); bg.draw(); out.push(c.toDataURL('image/png')); }
      return [SHADER_NAMES, out];
    }''', [W * SCALE, H * SCALE])
    b.close()
sheet = Image.new('RGB', (W, H * len(names)))
for i, s in enumerate(shots):
    im = Image.open(io.BytesIO(base64.b64decode(s.split(',')[1]))).convert('RGB')
    if names[i] in GROW:
        im = im.filter(ImageFilter.MaxFilter(GROW[names[i]]))
    sheet.paste(im.resize((W, H), Image.LANCZOS), (0, i * H))
out = ROOT / 'assets' / 'bg-thumbs.webp'
sheet.save(out, quality=72, method=6)
print(len(names), 'tiles', out.stat().st_size, 'bytes:', ', '.join(names))
