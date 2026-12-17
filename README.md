# Borderline

Draw a country's outline from memory and get scored on how close you got to the real shape.
Vanilla HTML/CSS/JS, no build step, no network calls beyond its own files. Works with mouse, finger and stylus.

## How to play

1. **Play → Game setup.** Pick:
   - **Mode**
     - **Classic**: lift and keep drawing as often as you like. Strokes are joined in the order you drew them and the shape closes itself (dashed lines show the joins). You can use **Undo**, **Clear** and **Done**.
     - **One Stroke**: one continuous line. Lifting your finger, pen or mouse submits it. A very short stroke counts as an accidental tap, so you get another go.
   - **Difficulty**: Easy (31 large, well-known countries), Medium (82) or Hard (every eligible country, 143).
   - **Rounds**: 5, 10 or 20. Countries are random, with no repeats in a game.
   - **Players**: 1–4, pass-and-play, with editable names.
2. Each round, every player draws the **same** country. A "Pass to …" screen appears between turns, and the next player never sees the previous drawing.
3. After everyone has drawn, the reveal shows each drawing with the real outline fading in on top, plus the score.
4. At the end, totals are shown and the winner is highlighted. Best totals are saved per mode, difficulty and round count.

**Mainland only:** only each country's largest landmass counts. For example, the UK is Great Britain, Japan is Honshu and Italy has no Sicily or Sardinia. Size and position don't matter, but orientation does (north is up).

## Scoring (0–100)

Every drawing is processed the same way, whatever the input device: strokes are joined and closed, resampled to 256 evenly spaced points, then lightly smoothed. Pressure and tilt are ignored.

1. Both shapes are moved to their centroid and scaled to the same area.
2. **Overlap:** both are rasterised to a 128×128 offscreen canvas, and the score uses IoU (intersection over union).
3. **Outline distance:** the mean distance between the two outlines, in both directions, as a fraction of the real shape's bounding-box diagonal.
4. The two parts are blended. For long, thin countries (Chile, Norway, Japan) the overlap part counts for less, because a small sideways offset kills the overlap even on a good drawing.

All weights and thresholds are constants at the top of `game.js`.
Drawings with too few points, a tiny drawing or a flat line score 0 with a short explanation.

## Run locally

The game loads its map data with `fetch`, so it won't run from `file://`. Serve the folder instead:

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy to GitHub Pages

1. Push the repository to GitHub, with `index.html` at the root.
2. Go to **Settings → Pages → Build and deployment**, choose **Deploy from a branch**, then pick `main` and `/ (root)`.
3. After a minute, the site is live at `https://<user>.github.io/<repo>/`.

All paths are relative, so it works from a project sub-path. `.nojekyll` skips Jekyll processing.

## Project layout

```
index.html      screens (menu → setup → handoff → playing → reveal → results)
style.css
game.js         geometry, scoring, input, state machine
data/countries-110m.json        Natural Earth 110m countries (world-atlas 2.0.2)
vendor/topojson-client.min.js   topojson-client 3.1.0
```

Storage uses `localStorage` only, and every key is prefixed with `borderline:`: `borderline:settings`, plus `borderline:best:<mode>:<difficulty>:<rounds>`.

## Which countries are included

From the Natural Earth 110m data, a country is left out when:
- its mainland is too small or too crude at this resolution (under 12 vertices or about 1.5 square degrees),
- its largest landmass is less than 65% of its land, which would make "mainland only" misleading (Indonesia, Philippines, Malaysia, New Zealand), or
- it isn't a sovereign country you could reasonably be asked to draw (Antarctica, French Southern Lands, Falklands, New Caledonia, Northern Cyprus, Somaliland, Western Sahara).

Greenland is kept because its shape is iconic. Antimeridian crossings are handled by unwrapping longitudes. The Easy and Medium lists are at the top of `game.js`.

## Credits

- Country shapes: [Natural Earth](https://www.naturalearthdata.com/), public domain.
- [world-atlas](https://github.com/topojson/world-atlas) by Mike Bostock, ISC licence (`data/world-atlas.LICENSE`).
- [topojson-client](https://github.com/topojson/topojson-client) by Mike Bostock, ISC licence (`vendor/topojson-client.LICENSE`).
