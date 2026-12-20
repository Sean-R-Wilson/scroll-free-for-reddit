# Scroll Free for Reddit

A browser extension for Chrome (and Edge, Brave, Arc) and Safari. When you're logged out, Reddit greys out the page with a signup box a few seconds after it loads, stops scrolling, and stops loading posts after the first 3. Scroll Free removes the box, keeps the page scrolling and keeps the feed loading.

It runs only on reddit.com, asks for no other permissions, and collects nothing.

To publish it to the stores, see [PUBLISHING.md](PUBLISHING.md).

## Folders

- `extension/`: the extension itself. One copy serves both Chrome and Safari.
  - `content.js`: everything the extension does on Reddit pages, with comments explaining each part
  - `manifest.json`: the extension's name, version, icons and where it runs
  - `popup.html`, `popup.css`: the small panel shown when you click the toolbar button
- `docs/`: the public website (home, privacy policy, support), served by GitHub Pages
- `store/`: listing text for each store, and the screenshots and promo images to upload
- `design/`: sources for the store images and website illustration
- `scripts/`: building, checking and image rendering
- `tests/`: end-to-end tests that load live reddit.com, logged out, in Chrome and WebKit (Safari's engine), including Reddit's phone layout as an iPhone sees it

## Commands

Run `npm install` once first.

- `npm run check`: checks the extension against store rules and lists placeholders still to fill in
- `npm run package:chrome`: builds the Chrome Web Store upload file in `dist/`
- `npm run assets`: redraws the icons, store images and website illustration
- `npm test`: runs the check, then the Chrome and WebKit end-to-end tests (about 10 minutes, needs internet)
- `node scripts/screenshot-site.mjs`: photographs the website at desktop and phone sizes into `tests/screenshots/` and fails if a page needs sideways scrolling

Changes reach `main` through pull requests validated by the no-mistakes gate. `.no-mistakes.yaml` sets which local checks it runs; there is no cloud CI.

The end-to-end tests use Playwright's own Chromium and WebKit browsers. Reddit sometimes shows automated browsers a "Prove your humanity" check. The tests wait and retry when that happens.

## How it works

Reddit adds an element called `desktop-dynamic-upsell-modal` that opens the box and adds the class `rpl-scroll-lock` to the page to stop scrolling. The extension removes that element as soon as it appears, with CSS as a backup in case it ever opens.

Phones get Reddit's phone layout instead, with app prompts that fade out the page and freeze scrolling the same way: a "Get the best of Reddit in the app" sheet, and a full-screen "Get the app to keep using Reddit" page with no close button. Each arrives as a `configured-xpromo-modal` element. The extension closes the login prompt (tracking data naming a prompt starting with `max_login`) and any prompt that blocks the page. Adult-content prompts (prompt name, type, noun or mark mentioning `nsfw`) and prompts with no label are left alone.

Some prompts carry a `data-experience-suppression-sensor` mark. Reddit watches those while they are open, and if one is removed or hidden then, or is missing when Reddit expects it, it sends the visitor to its "Get the Reddit App" page (`/get-app`). The extension lets those open and immediately closes them with Reddit's own `dismiss-configured-xpromo` signal, which Reddit treats as a normal close, so the sheet may show for a moment. Prompts without the mark are removed before they open. Reddit sends the full-screen prompt only to some visitors after some browsing and hasn't sent it to the test browsers, so the WebKit test puts a copy of it, built from Reddit's own components, on a real phone page, checks the extension closes it without a redirect, and checks that removing it without the extension does redirect. This is what makes the extension work in the Orion browser on iPhone, which installs extensions from the Chrome Web Store. Chrome on iPhone can't run extensions at all, and Safari on iPhone would need an App Store version of the extension.

For logged-out visitors, Reddit also leaves out the marker at the end of the feed that tells it where to fetch the next posts (`faceplate-partial slot="load-after"`). When you scroll near the end of a feed, the extension adds that marker back, pointing after the last post, and Reddit's own code loads the next batch.

Some visitors, seen on iPhone in Orion, also get feeds marked `omit-load-after`, which tells Reddit's feed code never to load that marker, so the feed stops at 3 posts even with the marker back. The feed reads the setting once, when it starts, so the extension removes it as soon as the feed arrives. If the feed has already started, the extension takes it off the page and puts it straight back, which starts it again without the setting. Reddit doesn't send this setting to the test browsers, so the WebKit test adds it to a phone feed itself and checks the feed still loads.

If Reddit renames these, the extension stops working until it's updated. The tests catch that, except for the full-screen prompt, whose test uses a copy.
