"""Record the Christmas opening's narration (narrator: Ryan, en-GB-RyanNeural via edge-tts).

Reads the text from js/narration.js (through Node, so the words match the screen exactly)
and writes narration/<key>.mp3. Run from the book-nook folder:  py -3.11 tools/make_narration.py
Needs: Node, Python 3.11 with edge-tts, and an internet connection.
"""
import asyncio
import json
import pathlib
import subprocess

import edge_tts

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'narration'
VOICE = dict(voice='en-GB-RyanNeural', rate='-10%', pitch='-4Hz')

JS = """
import('./js/narration.js').then((m) => {
  const out = {};
  for (const k of Object.keys(m.NARR)) out[k] = m.spoken(k);
  console.log(JSON.stringify(out));
});
"""


def lines():
    res = subprocess.run(['node', '--input-type=module', '-e', JS], cwd=ROOT, capture_output=True, text=True, check=True)
    return json.loads(res.stdout)


async def main():
    OUT.mkdir(exist_ok=True)
    todo = lines()
    for key, text in todo.items():
        await edge_tts.Communicate(text, **VOICE).save(str(OUT / f'{key}.mp3'))
        print(f'{key}: {text[:60]}...')
    keep = {f'{k}.mp3' for k in todo}
    for f in OUT.glob('*.mp3'):
        if f.name not in keep:
            f.unlink()
            print('removed old', f.name)


asyncio.run(main())
