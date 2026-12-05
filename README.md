# Collage Splitter

Cut a photo collage into separate image files. It finds the grid for you, you can nudge the lines, and it exports a zip at the original resolution. Everything runs in the browser tab: nothing is uploaded, and the app works with no internet except for the optional Gemini check.

## What it does

- Reads a collage from your phone or computer.
- Finds the gaps between the photos and turns them into a grid. If it guesses wrong, drag a line, or add and remove lines with the +/- steppers.
- Optionally asks Gemini how many rows and columns it sees, and offers to use that answer.
- Crops every cell from the original image, so a 12 megapixel collage gives you 12 megapixel of cells, not downscaled copies.
- Packs the cells into one zip, or shares the zip to your phone's share sheet (Google Drive, Files, AirDrop).
- Keeps working offline after the first load.

## Requirements

- Node.js 18 or newer, and npm. Check with `node -v`.
- A modern browser. Chrome, Edge, Safari 16+, or Firefox.

If you do not want to run Node at all, see [Ship the built files](#ship-the-built-files) below.

## Run it on your computer

```bash
git clone https://github.com/thisgmailisminelilfella-dev/collage-splitter.git
cd collage-splitter
npm install
npm run dev
```

Open http://localhost:3000.

`localhost` counts as a secure origin, so the file picker, camera and share sheet all work there. The service worker registers in production builds only, which is why `npm run dev` never serves a stale cache.

## Run it on your phone, from your computer

The phone has to reach the computer over the same Wi-Fi network, so the dev server has to listen on your local IP, not just loopback. `vite.config.ts` already sets `host: "0.0.0.0"`, so:

```bash
npm run dev
```

Then find the LAN address Vite prints, for example:

```
  Local:   http://localhost:3000/
  Network: http://192.168.1.42:3000/
```

Type the Network address into your phone's browser. Same Wi-Fi is required, and some routers block device-to-device traffic (guest networks usually do). If the page will not load, check that both devices are on the same subnet, and that your firewall allows port 3000.

To use a different port:

```bash
npm run dev -- --port 5173
```

The `--` passes the flag through to Vite. Anything from 1024 to 65535 is fine, and the number has no meaning beyond "which door the server listens on".

## Run it on the phone itself

There is no way to run a Node dev server on iOS. On Android you can do it with Termux:

```bash
pkg install nodejs-lts git
git clone https://github.com/thisgmailisminelilfella-dev/collage-splitter.git
cd collage-splitter
npm install
npm run dev
```

Open http://localhost:3000 in Chrome. This is the only setup where `localhost` genuinely means the phone, which also means it installs as an app and works offline. Stop the server and the installed app keeps working.

For everyone else, use one of these instead:

**Host the static build once, then install it.** Any static host works. Run `npm run build`, upload `dist/` to Cloudflare Pages, Netlify, GitHub Pages or similar, open the URL on the phone, and choose "Add to Home Screen". After that it launches from the home screen with no server involved and no port to remember. The hosting step exists because installable apps need an HTTPS origin, and Gemini's API also expects a real origin.

**Serve the build from your computer over the LAN.** `npm run preview` serves `dist/` on port 3000 with the same `host: "0.0.0.0"` setting. Works the same as the dev server, but with the real production files and the service worker enabled. Not installable over plain HTTP on a LAN IP.

## Ship the built files

```bash
npm run build
```

This writes static files to `dist/`. You need a server because browsers refuse to run module scripts and service workers from `file://`. Any of these work:

```bash
npm run preview                      # Node, port 3000
npx serve dist                       # Node, port 3000
python3 -m http.server 3000 -d dist  # Python, no Node needed
```

## The Gemini key (optional)

The detector does the splitting. Gemini is a second opinion on the row and column counts, which helps when a collage has photos that run edge to edge with no visible gap.

1. Open Settings in the app.
2. Paste a key from https://aistudio.google.com/apikey.
3. Save, then press "Check the grid with Gemini".

The key is stored in `localStorage` on that device and sent only to `generativelanguage.googleapis.com`. It is not sent anywhere else, and there is no server in this project to send it to.

Free tier limits apply per Google Cloud project, not per browser. As of writing, `gemini-2.5-flash-lite` allows roughly 1,000 requests a day and `gemini-2.5-flash` around 250, both changeable by Google. Each press of the button is one request. That is why the app sends a single small image and asks only for two numbers.

There is deliberately no key pool or rotation across accounts. Cycling free-tier keys to get around per-project quotas breaks Google's terms and gets keys suspended. If you need more than the free tier, enable billing on one project and keep using one key.

## How the grid detection works

The app does not ask a model where the cuts go. It measures them:

1. The image is drawn to a small canvas (long edge 1000 px) for analysis only. This never affects output quality.
2. Every pixel is converted to brightness, and the app measures how much brightness changes between neighbouring columns and neighbouring rows.
3. A gap between two photos is flat, so its columns have almost no change. Those flat bands become candidate separators.
4. Each candidate is compared with the energy around it, not with the whole image, and it has to be much quieter than its neighbours. A smooth area such as open sky does not count as a gap.
5. Separator positions are stored as fractions of the image. Cropping multiplies them by the full pixel dimensions, so the output uses the original file, not the analysis copy.

That last point matters for quality: the analysis canvas is a measuring tool. The pixels that get saved come from the `ImageBitmap` at its native size.

## Limits worth knowing

- One cell can be at most about 16 million pixels, which is a canvas limit in mobile Safari. If a single cell is bigger than that, it is scaled down and the app says so in the status line. With any normal collage this never triggers, because each cell is a fraction of the whole.
- More than 400 cells is refused. Splitting that many would exhaust phone memory long before it finished.
- HEIC files from an iPhone: Safari converts them on import. Other browsers may not read them. Convert to JPEG first if a file will not open.
- Zip levels: JPEGs are stored without recompression because they are already compressed. PNGs are deflated.

## Project layout

```
index.html                  Markup and the settings dialog
src/main.ts                 UI wiring and state
src/detect.ts               Column and row profiles, separator search
src/crop.ts                 Full-resolution cropping and canvas guard
src/zip.ts                  Zip packing with fflate
src/gemini.ts               Optional grid suggestion, one request
src/settings.ts             localStorage for the key, model, format
src/styles.css              Styles
public/manifest.webmanifest Installable app manifest
public/sw.js                Offline cache
```

## Troubleshooting

**`npm run dev` fails with a port error.** Another process has 3000. Use `npm run dev -- --port 5174`.

**Vite reports a stale dev process lock.** Vite 8 refuses to start when it finds a dead process it still has a lock for. Start with `npx vite --bypass-lock`, or delete the lock file inside `node_modules/.vite`.

**The phone shows a blank page or connection refused.** Use the Network address, not `localhost`, and check you are on the same Wi-Fi. On macOS, allow incoming connections for Node in the firewall prompt.

**Vite answers "Blocked request. This host is not allowed."** Vite only serves the hostnames listed in `server.allowedHosts`. Add yours to `vite.config.ts`, or set `PREVIEW_HOST` before starting:

```bash
PREVIEW_HOST=my-box.local npm run dev
```

**The grid is wrong.** Drag the lines. If the detector found none, use the + steppers to add lines, or ask Gemini and press "Use Gemini's grid". Both just give you a starting layout; the lines on screen are what gets cropped.

**The share button is missing.** `navigator.share` with files needs HTTPS or localhost, plus a browser that supports it. Chrome on Android and Safari on iOS do. Desktop Firefox and Chrome on Linux do not. Use the download link instead.

**Nothing works after an update.** The service worker serves cached files. Reload twice, or clear site data for the page.

## Privacy

No analytics, no accounts, no backend. Images stay in the browser tab. The only network request the app can make is the Gemini call, and only when you press that button with a key saved.

## Licence

MIT.
