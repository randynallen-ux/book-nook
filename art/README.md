# Christmas opening paintings

Painted once on 2026-12-06 with Recraft (model recraftv4_1) through a temporary Supabase
edge function, then resized to WebP for phones. They are plain files now: nothing calls
Recraft at run time.

| File | Used for |
|---|---|
| chest.webp / chest-open.webp | The sealed chest; the open one fades in behind a flash of light |
| stranger1-6.webp | Trial I, Loot Alley. Facts for each painting are in `STRANGERS` in js/intro.js |
| mount.webp | Trial II, Plummet Mount. Ledge positions are `LEDGES` in js/intro.js |
| purse.webp | The book purse |
| loot.webp / maze.webp | Dimmed backdrops behind the cold open / Trial I and the maze |

If a stranger painting is ever replaced, re-check its cloak, item, bird and the number of
coins on the barrel, and update `STRANGERS` so every quiz answer matches the picture.
