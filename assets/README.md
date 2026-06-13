# assets — source art

The game's art is the **Kenney *Tiny Dungeon*** pack (16×16 top-down tiles + characters + items).

- **License:** CC0 (public domain) — see `kenney_tinyDungeon/License.txt`. Free to use, including commercially.
- **Source:** <https://kenney.nl/assets/tiny-dungeon>

Only the packed sheet is actually loaded by the game, at **`web/public/tiles/tilemap_packed.png`** — it's
read as a `SpriteSheet` and sprites are pulled by grid coordinate (see `web/src/main.ts`). The rest of this
folder is the original pack (loose tiles + the Tiled `.tmx`/`.tsx` source) kept for reference and future
map work.
