"""Build the coloring starter pack: coloring/pack/<name>/{art.webp, thumb.webp, ids.png, page.json}.

py -3.11 tools/make_coloring_pack.py <folder of name.svg files> [names...]

Each SVG is drawn at 1100 px wide with headless Chrome, then cut into shapes by the
same converter the app uses on the phone (js/coloring-convert.js, run with Node).
ids.png stores the shape id of every pixel as R*256 + G. Needs Chrome, Node, Pillow.
"""
import json, os
import pathlib
import re
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
CHROME = r'C:\Program Files\Google\Chrome\Application\chrome.exe'
W = int(os.environ.get('COLOR_W', 1100))  # detailed pages: 2200
OUT = pathlib.Path(os.environ['COLOR_OUT']) if os.environ.get('COLOR_OUT') else ROOT / 'coloring' / 'pack'


def svg_size(text):
    vb = re.search(r'viewBox="([\d.\s-]+)"', text)
    _, _, vw, vh = (float(v) for v in vb.group(1).split())
    return W, round(W * vh / vw)


def build(src: pathlib.Path, name: str):
    out = OUT / name
    out.mkdir(parents=True, exist_ok=True)
    text = re.sub(r'<metadata.*?</metadata>', '', src.read_text(encoding='utf-8'), flags=re.S)
    w, h = svg_size(text)
    with tempfile.TemporaryDirectory() as tmp:
        tmp = pathlib.Path(tmp)
        (tmp / 'art.svg').write_text(text, encoding='utf-8')
        (tmp / 'wrap.html').write_text(f'<!doctype html><body style="margin:0;background:#fff"><img src="art.svg" style="display:block;width:{w}px;height:{h}px">', encoding='utf-8')
        subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
                        f'--screenshot={tmp / "r.png"}', f'--window-size={w},{h}', (tmp / 'wrap.html').as_uri()],
                       check=True, capture_output=True)
        shot = Image.open(tmp / 'r.png').convert('RGB')
        shot.save(out / 'art.webp', quality=88, method=6)
        shot.resize((360, round(360 * h / w)), Image.LANCZOS).save(out / 'thumb.webp', quality=82, method=6)
        rgba = np.asarray(shot.convert('RGBA'))
        assert rgba.shape[:2] == (h, w), rgba.shape
        (tmp / 'in.rgba').write_bytes(rgba.tobytes())
        res = subprocess.run(['node', 'tools/convert_page.mjs', str(tmp / 'in.rgba'), str(w), str(h), str(tmp / 'out')],
                             cwd=ROOT, check=True, capture_output=True, text=True)
        ids = np.frombuffer((tmp / 'out.ids').read_bytes(), dtype='<u2').reshape(h, w)
        enc = np.zeros((h, w, 3), np.uint8)
        enc[..., 0] = ids >> 8
        enc[..., 1] = ids & 255
        Image.fromarray(enc).save(out / 'ids.png', optimize=True)
        meta = json.loads((tmp / 'out.json').read_text())
        (out / 'page.json').write_text(json.dumps(meta, separators=(',', ':')))
        # preview of the finished page with outlines, for checking by eye
        pal = np.array([[int(p[i:i + 2], 16) for i in (1, 3, 5)] for p in meta['palette']], np.uint8)
        rc = np.array([0] + [r[0] for r in meta['regions']])
        prev = pal[rc[ids]]
        edge = np.zeros(ids.shape, bool)
        edge[:, 1:] |= ids[:, 1:] != ids[:, :-1]
        edge[1:, :] |= ids[1:, :] != ids[:-1, :]
        prev[edge] = (60, 50, 60)
        Image.fromarray(prev).resize((w // 2, h // 2)).save(tmp.parent / f'coloring-preview-{name}.png')
    print(f'{name}: {res.stdout.strip()}')


def main():
    folder = pathlib.Path(sys.argv[1])
    names = sys.argv[2:] or [p.stem for p in sorted(folder.glob('*.svg'))]
    for n in names:
        build(folder / f'{n}.svg', n)


main()
