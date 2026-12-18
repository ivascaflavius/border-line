# Borderline

**Play it here: https://ivascaflavius.github.io/border-line/**

Draw a country's outline from memory and get scored on how close you got to the real shape.
Vanilla HTML/CSS/JS, no build step, no network calls beyond its own files. Works with mouse, finger and stylus, online or offline.

## How to play

From the menu, **Quick play** repeats your last settings, and **New game** opens the full setup. The first time you play, a three-step intro explains the idea.

### Games

- **Draw it**: you're given a country's name and draw its outline.
  - **Classic**: lift and keep drawing as often as you like. Strokes are joined in order and the shape closes itself. Use **Undo**, **Clear** and **Done**.
  - **One Stroke**: one continuous line. Lifting your finger, pen or mouse submits it.
- **Guess the Shape**: you see an outline and pick the country from four names. A right answer within 5 seconds scores 100, then 2 points less per extra second (never below 50). A wrong answer scores 0.

### Options

- **Region**: World, Europe, Africa, Americas, or Asia & Oceania.
- **Difficulty**: Easy (55 big or very recognisable countries), Medium (118) or Hard (all 151). Combined with the region, the setup screen shows how many countries are in the pool.
- **Help** (Draw it only):
  - **Memorise first**: the real outline is shown for 3 seconds, then hidden.
  - **Neighbours**: the surrounding land is shown, and you draw into the gap.
- **Timer**: off, 30 or 15 seconds per turn. When it runs out, whatever you've drawn is submitted. Switching apps or tabs pauses it.
- **Rounds**: 5, 10 or 20, with no repeats in a game.
- **Players**: 1–4, pass-and-play. Each player has a colour. Between turns, a "Pass to …" screen shows the standings, and on Android the phone gives a short vibration. The next player never sees the previous drawing.

### Reveal and results

- **Reveal:** each drawing appears first, then the real outline fades in on top. After that, the **missed land** (red) and the **extra area** (violet) are shaded in, the score counts up, and the two scoring parts (overlap and outline) are shown underneath.
- **Results:** totals, the winner, a gallery of every round's drawings and a **Share** button. Share produces an image and uses the phone's share sheet, or downloads the image on desktop.

### Atlas, achievements and high scores

- **Atlas:** your best drawing of every country, with how many you've drawn and mastered (80+) overall and per region. Tap a country to see it larger or **practise** it in a one-off round. Practice rounds count for the atlas and achievements, but not for high scores.
- **Achievements:** 18 of them, covering skill, exploration, modes and pass-and-play, with progress bars. A banner appears when you unlock one.
- **High scores:** the top 10 for every combination of game (Classic / One Stroke / Guess), difficulty, region and round count. Entries note any help or timer used.

The atlas and achievements belong to the device, so in pass-and-play everyone's drawings count toward them.

### Settings

Sound on/off, and the theme: Auto (follows the device), Light (paper) or Dark (night chart). **How to play** and **About** are in the menu.

### Playing on a phone or tablet

The layout adapts to phones in portrait and landscape, tablets and desktops. In landscape on a phone, the buttons move to a side column so the canvas uses the full height. For a full-screen, app-like feel, add it to your home screen: in Chrome on Android, use **⋮ → Add to home screen**; in Safari on iPhone or iPad, use **Share → Add to Home Screen**. After the first visit it works offline. A small service worker keeps a copy of the game and picks up new versions in the background.

**Mainland only:** only each country's largest landmass counts. For example, the UK is Great Britain, Japan is Honshu and Italy has no Sicily or Sardinia. Size and position don't matter, but orientation does (north is up). Shapes are true to proportion: each country is projected around its own centre with an equirectangular projection corrected for latitude (not Mercator).

## Which countries are included

Only **UN member states** are included, and only those that can be drawn fairly from the Natural Earth 1:110m data. A member state is left out when:
- its mainland is too small or too crude at this resolution (under 9 vertices or about 0.4 square degrees), or
- its largest landmass is less than 65% of its land, which would make "mainland only" misleading (Indonesia, Philippines, Malaysia, New Zealand).

Places in the data that aren't UN member states are never included: Antarctica, Falkland Islands, French Southern Lands, Greenland, Kosovo, Northern Cyprus, New Caledonia, Palestine, Puerto Rico, Somaliland, Taiwan and Western Sahara.

**Borderline makes no political statement.** Including or leaving out a place says nothing about its status. Borders and names are shown exactly as published in the public-domain Natural Earth data. The rules and lists are at the top of `game.js`.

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
3. After a minute or so, the site is live at https://ivascaflavius.github.io/border-line/.

All paths are relative, so it works from a project sub-path. `.nojekyll` skips Jekyll processing.

**Updates and offline mode:** after a deploy, returning players get the new version on their next visit, because the service worker refreshes its copy in the background. If you add or rename files, add them to the `FILES` list in `sw.js` and bump `CACHE` (e.g. `borderline-v3`).

## Project layout

```
index.html            all screens
style.css             atlas look, light and dark themes
game.js               geometry, scoring, countries, game modes, atlas, achievements, UI
theme-init.js         applies the saved theme before first paint (inline scripts are blocked by the CSP)
sw.js                 offline cache
manifest.webmanifest, icons/   home-screen install
data/countries-110m.json       Natural Earth 110m countries (world-atlas 2.0.2)
vendor/topojson-client.min.js  topojson-client 3.1.0
vendor/fonts/                  Fraunces heading font (OFL)
```

Storage uses `localStorage` only, and every key is prefixed with `borderline:`. The keys are:
- `settings`
- `theme`
- `sound`
- `introSeen`
- `atlas`: the best drawing per country
- `achievements`
- `scores:<game>:<difficulty>:<rounds>[:<region>]`: the top 10 for each combination

## Credits

Built by Flavius Ivasca (ivascaflavius@gmail.com) with [Claude Code](https://www.anthropic.com/claude-code), Anthropic's AI coding assistant.

- Country shapes: [Natural Earth](https://www.naturalearthdata.com/), public domain.
- [world-atlas](https://github.com/topojson/world-atlas) by Mike Bostock, ISC licence (`data/world-atlas.LICENSE`).
- [topojson-client](https://github.com/topojson/topojson-client) by Mike Bostock, ISC licence (`vendor/topojson-client.LICENSE`).
- [Fraunces](https://github.com/undercasetype/Fraunces) by Undercase Type, SIL Open Font License 1.1 (`vendor/fonts/Fraunces-OFL.txt`).
