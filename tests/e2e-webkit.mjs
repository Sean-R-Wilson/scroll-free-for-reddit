// End-to-end check of the Chrome extension on live reddit.com, logged out.
// Usage: node tests/e2e-webkit.mjs [content script, default extension/content.js] [none]
//   pass "none" as the second argument to run the same checks without the extension.
import { webkit, devices } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

// WebKit run: Playwright can't load Safari extensions, so the userscript is added to every
// page before Reddit's own code runs, the way the Userscripts app does at document-start.
// Usage: node test-webkit.mjs <path to .user.js> [none]
const scriptPath = process.argv[2] || 'extension/content.js';
const shotDir = path.resolve('tests/screenshots');
fs.mkdirSync(shotDir, { recursive: true });
const withExtension = process.argv[3] !== 'none';
const tag = withExtension ? 'webkit-script' : 'webkit-none';
let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`);
};

const browser = await webkit.launch();
const ctx = await browser.newContext({
  viewport: { width: 1400, height: 1000 },
  userAgent:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15',
});
if (withExtension) await ctx.addInitScript({ content: fs.readFileSync(scriptPath, 'utf8') });
const page = ctx.pages()[0] || (await ctx.newPage());
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));
let batches = 0;
page.on('response', (r) => {
  if (/svc\/shreddit\/(community-more-posts|feeds)/.test(r.url()) && r.status() === 200) batches++;
});

const snapshot = () =>
  page.evaluate(() => {
    const d = document.getElementById('desktop-dynamic-upsell-dialog');
    const hit = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return {
      signupElement: !!document.querySelector('desktop-dynamic-upsell-modal'),
      signupVisible: (!!d && d.getClientRects().length > 0) || !!hit?.closest('#desktop-dynamic-upsell-dialog'),
      lock: document.body.classList.contains('rpl-scroll-lock'),
      scrollOff: getComputedStyle(document.body).overflowY === 'hidden' || getComputedStyle(document.documentElement).overflowY === 'hidden',
      posts: document.querySelectorAll('shreddit-post').length,
      y: Math.round(scrollY),
    };
  });

async function open(url, p = page) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    if (!(await p.getByText('Prove your humanity').count())) return true;
    console.log(`  bot check on ${url} (attempt ${attempt}), waiting and retrying`);
    await p.waitForTimeout(20000);
  }
  return false;
}

async function feedCheck(url, label) {
  if (!(await open(url))) {
    console.log(`SKIP  ${label}: Reddit kept showing its bot check`);
    return;
  }
  // Reddit opens the box within ~2-10s of load. Wait past that before judging.
  await page.waitForTimeout(12000);
  const s0 = await snapshot();
  check(`${label}: signup box not visible`, !s0.signupVisible, JSON.stringify(s0));
  check(`${label}: scrolling not frozen`, !s0.scrollOff, `lock class=${s0.lock}, scrolling switched off=${s0.scrollOff}`);
  const h0 = await page.evaluate(() => document.documentElement.scrollHeight);
  const batchesBefore = batches;
  await page.mouse.move(700, 500);
  let maxY = 0;
  for (let i = 0; i < 40; i++) {
    await page.mouse.wheel(0, 1500);
    await page.waitForTimeout(1000);
    maxY = Math.max(maxY, (await snapshot()).y);
  }
  const s1 = await snapshot();
  check(`${label}: page scrolls`, maxY > 500, `scrolled to ${maxY}px`);
  const h1 = await page.evaluate(() => document.documentElement.scrollHeight);
  check(`${label}: feed keeps loading batch after batch`, batches - batchesBefore >= 2 && h1 > h0 * 2, `${batches - batchesBefore} more batches while scrolling, page ${h0}px -> ${h1}px tall, ${s1.posts} posts on page`);
  const ids = await page.evaluate(() => [...document.querySelectorAll('shreddit-post')].map((p) => p.id));
  const dupes = ids.length - new Set(ids).size;
  check(`${label}: no duplicate posts`, dupes === 0, `${dupes} duplicates out of ${ids.length}`);
  await page.screenshot({ path: `${shotDir}/${tag}-${label}.png` });
}

await feedCheck('https://www.reddit.com/r/AskReddit/', 'askreddit');
await feedCheck('https://www.reddit.com/', 'home');
await feedCheck('https://www.reddit.com/r/pics/', 'pics');

// Image viewer on r/pics: click the middle of the first big image, as a person would.
if (page.url().includes('/r/pics')) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(800);
  const pt = await page.evaluate(() => {
    for (const img of document.querySelectorAll('shreddit-post img')) {
      const r = img.getBoundingClientRect();
      if (r.width > 200 && r.height > 150) {
        img.scrollIntoView({ block: 'center' });
        const b = img.getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      }
    }
    return null;
  });
  if (pt) {
    await page.waitForTimeout(600);
    await page.mouse.click(pt.x, pt.y);
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${shotDir}/${tag}-image-viewer.png` });
    const s = await snapshot();
    const yBefore = s.y; // measured once the viewer is open
    check('image viewer opens (address gets #lightbox)', page.url().includes('#lightbox'), page.url());
    check('image viewer holds the page still behind it', s.lock, `lock=${s.lock}`);
    await page.mouse.wheel(0, 1500);
    await page.waitForTimeout(800);
    const yDuring = (await snapshot()).y;
    check('page behind the image viewer does not scroll', yDuring === yBefore, `scrollY ${yBefore} -> ${yDuring}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1500);
    const s2 = await snapshot();
    check('closing the image viewer unfreezes the page', !s2.lock, `lock=${s2.lock}, url=${page.url()}`);
  } else {
    check('found an image to click on r/pics', false);
  }
}

// Clicking into a post, then the Log In button still works.
if (await open('https://www.reddit.com/r/AskReddit/')) {
  await page.waitForTimeout(4000);
  const link = page.locator('a[slot="full-post-link"]').first();
  await link.click({ timeout: 15000 }).catch((e) => console.log('  post click failed:', String(e).split('\n')[0]));
  await page.waitForURL((u) => u.pathname.includes('/comments/'), { timeout: 30000 }).catch(() => {});
  check('clicking a post opens it', page.url().includes('/comments/'), page.url());
  await page.waitForTimeout(10000);
  const s = await snapshot();
  check('post page: signup box not visible', !s.signupVisible, JSON.stringify(s));
  await page.mouse.move(700, 500);
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, 1500);
    await page.waitForTimeout(600);
  }
  const y = (await snapshot()).y;
  check('post page: comments scroll', y > 500, `scrolled to ${y}px`);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  await page.locator('#login-button').first().click({ timeout: 15000 }).catch((e) => console.log('  login click failed:', String(e).split('\n')[0]));
  await page.waitForTimeout(4000);
  const loginShown = await page.evaluate(() => {
    const txt = document.body.innerText;
    return /Continue with (Google|Email|Phone)|Email or username|Log In/i.test(txt) && !!document.querySelector('auth-flow-manager');
  });
  const loginVisible = await page
    .getByText(/Email or username|Continue with Email|Continue with Phone Number/i)
    .first()
    .isVisible()
    .catch(() => false);
  await page.screenshot({ path: `${shotDir}/${tag}-login.png` });
  check('Log In button still opens the login box', loginShown && loginVisible, `visible=${loginVisible}`);
} else {
  console.log('SKIP  post page and login: Reddit kept showing its bot check');
}

// Reddit's phone site, as an iPhone sees it. Every iPhone browser runs on WebKit, including
// Orion, which installs extensions from the Chrome Web Store. Reddit sends phones a
// different layout, where a "Get the app" sheet fades out the page and freezes scrolling.
const phoneCtx = await browser.newContext({ ...devices['iPhone 15'] });
if (withExtension) await phoneCtx.addInitScript({ content: fs.readFileSync(scriptPath, 'utf8') });
const phone = await phoneCtx.newPage();
phone.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));
let phoneBatches = 0;
phone.on('response', (r) => {
  if (/svc\/shreddit\/(community-more-posts|feeds)/.test(r.url()) && r.status() === 200) phoneBatches++;
});
const phoneSnapshot = () =>
  phone.evaluate(() => ({
    // The sheet's faded backdrop covers the whole screen, so a tap in the upper part of the
    // page lands on the sheet while it is open.
    tapHitsSheet: !!document.elementFromPoint(innerWidth / 2, innerHeight / 4)?.closest('.configured-xpromo'),
    lock: document.body.classList.contains('rpl-scroll-lock'),
    scrollOff: getComputedStyle(document.body).overflowY === 'hidden' || getComputedStyle(document.documentElement).overflowY === 'hidden',
    posts: document.querySelectorAll('shreddit-post').length,
    comments: document.querySelectorAll('shreddit-comment').length,
    y: Math.round(scrollY),
  }));
const appSheetVisible = () => phone.getByText(/best of Reddit in the app/i).first().isVisible().catch(() => false);

// Some iPhones (seen in Orion) get feeds marked "omit-load-after", which tells Reddit's feed
// code never to load more posts. Reddit doesn't send it to these test browsers, so this
// adds it to the feed in every page Reddit sends, as those phones receive it.
let feedsMarked = 0;
const markFeedsOmitLoadAfter = (route) =>
  route.fetch().then(async (res) => {
    if (!/html/.test(res.headers()['content-type'] || '')) return route.fulfill({ response: res });
    const body = (await res.text()).replace(/<shreddit-feed(?=[\s>])(?![^>]*omit-load-after)/g, () => {
      feedsMarked++;
      return '<shreddit-feed omit-load-after';
    });
    return route.fulfill({ response: res, body });
  });

async function phoneFeedCheck(url, label, { omitLoadAfter = false } = {}) {
  if (omitLoadAfter) await phone.route((u) => u.hostname === 'www.reddit.com', markFeedsOmitLoadAfter);
  const markedBefore = feedsMarked;
  const opened = await open(url, phone);
  if (omitLoadAfter) await phone.unrouteAll({ behavior: 'ignoreErrors' });
  if (!opened) {
    console.log(`SKIP  ${label}: Reddit kept showing its bot check`);
    return;
  }
  if (omitLoadAfter) check(`${label}: feed arrived marked omit-load-after`, feedsMarked > markedBefore, `${feedsMarked - markedBefore} feeds marked`);
  await phone.waitForTimeout(12000); // the sheet opens within about a second; wait well past it
  const s0 = await phoneSnapshot();
  const sheet = await appSheetVisible();
  await phone.screenshot({ path: `${shotDir}/${tag}-${label}-loaded.png` });
  check(`${label}: "Get the app" sheet not visible`, !sheet && !s0.tapHitsSheet, `text visible=${sheet}, ${JSON.stringify(s0)}`);
  check(`${label}: scrolling not frozen`, !s0.scrollOff, `lock class=${s0.lock}, scrolling switched off=${s0.scrollOff}`);
  // Playwright can't send swipe gestures to mobile WebKit, so scroll the page directly; the
  // check above confirms the page itself allows scrolling.
  const h0 = await phone.evaluate(() => document.documentElement.scrollHeight);
  const batchesBefore = phoneBatches;
  for (let i = 0; i < 30; i++) {
    await phone.evaluate(() => window.scrollBy(0, 1200));
    await phone.waitForTimeout(1000);
  }
  const s1 = await phoneSnapshot();
  const h1 = await phone.evaluate(() => document.documentElement.scrollHeight);
  // Each batch is several screens of posts, so this much scrolling brings at least 3. A feed
  // that stalls after one or two fails.
  check(`${label}: feed keeps loading batch after batch`, phoneBatches - batchesBefore >= 3 && h1 > h0 * 2, `${phoneBatches - batchesBefore} more batches while scrolling, page ${h0}px -> ${h1}px tall, ${s1.posts} posts on page`);
  await phone.screenshot({ path: `${shotDir}/${tag}-${label}-scrolled.png` });
}

await phoneFeedCheck('https://www.reddit.com/r/AskReddit/', 'phone-askreddit');
await phoneFeedCheck('https://www.reddit.com/', 'phone-home');
await phoneFeedCheck('https://www.reddit.com/r/popular/', 'phone-popular-omit-load-after', { omitLoadAfter: true });

// Tapping into a post on the phone: the sheet shows there too, over the comments.
if (await open('https://www.reddit.com/r/AskReddit/', phone)) {
  await phone.waitForTimeout(4000);
  await phone.locator('a[slot="full-post-link"]').first().tap({ timeout: 15000 }).catch((e) => console.log('  post tap failed:', String(e).split('\n')[0]));
  await phone.waitForURL((u) => u.pathname.includes('/comments/'), { timeout: 30000 }).catch(() => {});
  check('phone: tapping a post opens it', phone.url().includes('/comments/'), phone.url());
  await phone.waitForTimeout(10000);
  const s = await phoneSnapshot();
  const sheet = await appSheetVisible();
  await phone.screenshot({ path: `${shotDir}/${tag}-phone-post.png` });
  check('phone post page: "Get the app" sheet not visible', !sheet && !s.tapHitsSheet, `text visible=${sheet}, ${JSON.stringify(s)}`);
  check('phone post page: scrolling not frozen', !s.scrollOff, `lock class=${s.lock}, scrolling switched off=${s.scrollOff}`);
  check('phone post page: comments shown', s.comments > 0, `${s.comments} comments`);
} else {
  console.log('SKIP  phone post page: Reddit kept showing its bot check');
}

// Reddit's newer phone prompt, a full-screen "Get the app to keep using Reddit" sheet, goes only
// to some visitors after some browsing, never so far to these test browsers. It carries a mark
// that makes Reddit watch it: if the sheet is removed or hidden while it is open, Reddit sends the
// visitor to its /get-app page. So this puts a copy of that sheet, built from Reddit's own
// components, on a real phone page and opens it the way Reddit does.
const addWatchedPrompt = (p) =>
  p.evaluate(async () => {
    const ready = Promise.all(['configured-xpromo-modal', 'rpl-bottom-sheet', 'rpl-modal-card'].map((t) => customElements.whenDefined(t)));
    if (!(await Promise.race([ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 15000))]))) return false;
    const prompt = document.createElement('configured-xpromo-modal');
    prompt.setAttribute('data-experience-suppression-sensor', 'xpromo_keep_using');
    prompt.setAttribute('data-faceplate-tracking-context', JSON.stringify({ source: 'xpromo', experience: { name: 'keep_using_full_screen' }, action_info: { type: 'blocking' }, post: { nsfw: false } })); // posts' tracking data says nsfw: false
    prompt.innerHTML =
      '<rpl-bottom-sheet blocking dialog-id="scroll-free-test-prompt" class="configured-xpromo configured-xpromo-full-screen"><template>' +
      '<rpl-modal-card><span slot="title">Get the app to keep using Reddit</span><button slot="primaryButton">Get the Reddit App</button></rpl-modal-card>' +
      '</template></rpl-bottom-sheet>';
    const app = document.querySelector('shreddit-app');
    if (!app) return false;
    app.appendChild(prompt);
    return true;
  });
const openWatchedPrompt = (p, { removeAsItOpens = false } = {}) =>
  p.evaluate((removeAsItOpens) => {
    const prompt = document.querySelector('rpl-bottom-sheet[dialog-id="scroll-free-test-prompt"]').parentElement;
    window.scrollFreeTestPromptOpened = false;
    prompt.addEventListener('rpl-bottom-sheet:show', () => {
      window.scrollFreeTestPromptOpened = true;
      if (removeAsItOpens) prompt.remove();
    });
    prompt.showModal();
  }, removeAsItOpens);

if (await open('https://www.reddit.com/r/AskReddit/', phone)) {
  await phone.waitForTimeout(4000);
  const added = await addWatchedPrompt(phone);
  check('phone, watched full-screen prompt: copy added to the page', added);
  if (added) {
    await openWatchedPrompt(phone);
    await phone.waitForTimeout(5000); // Reddit re-checks the sheet within a second of it opening
    const s = await phoneSnapshot();
    const opened = await phone.evaluate(() => window.scrollFreeTestPromptOpened).catch(() => false);
    check('phone, watched full-screen prompt: opened', opened);
    const left = await phone.evaluate(() => !!document.querySelector('rpl-bottom-sheet[dialog-id="scroll-free-test-prompt"]')?.open).catch(() => false);
    const textShown = await phone.getByText(/keep using Reddit/i).first().isVisible().catch(() => false);
    await phone.screenshot({ path: `${shotDir}/${tag}-phone-watched-prompt.png` });
    check('phone, watched full-screen prompt: closed', opened && !left && !textShown, `opened=${opened}, still open=${left}, text visible=${textShown}`);
    check('phone, watched full-screen prompt: page not sent to /get-app', !new URL(phone.url()).pathname.startsWith('/get-app'), phone.url());
    check('phone, watched full-screen prompt: scrolling not frozen', !s.scrollOff, `lock class=${s.lock}, scrolling switched off=${s.scrollOff}`);
  }
} else {
  console.log('SKIP  phone, watched full-screen prompt: Reddit kept showing its bot check');
}

// Control, without the extension: removing the same copy as it opens sends the page to /get-app.
// This shows Reddit's watcher is live on the copy, so the pass above means something.
const controlCtx = await browser.newContext({ ...devices['iPhone 15'] });
const control = await controlCtx.newPage();
if (await open('https://www.reddit.com/r/AskReddit/', control)) {
  await control.waitForTimeout(4000);
  if (await addWatchedPrompt(control)) {
    await openWatchedPrompt(control, { removeAsItOpens: true });
    const sent = await control.waitForURL((u) => u.pathname.startsWith('/get-app'), { timeout: 15000 }).then(() => true, () => false);
    check('control: Reddit sends the page to /get-app when its watched prompt is removed as it opens', sent, control.url());
  } else {
    check('control: copy of the watched prompt added to the page', false);
  }
} else {
  console.log('SKIP  control for the watched prompt: Reddit kept showing its bot check');
}
await controlCtx.close();

if (pageErrors.length) console.log('page errors seen:', JSON.stringify(pageErrors.slice(0, 5), null, 2));
await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
