// Scroll Free for Reddit
//
// Runs on reddit.com pages (see manifest.json). When you're logged out, Reddit
// covers the page with a "join" box a few seconds after it loads (on phones, a
// "Get the app" sheet instead), freezes scrolling, and stops loading posts after
// the first 3. This removes the box, keeps the page scrolling, and keeps the
// feed loading. It reads nothing about you and sends nothing anywhere.

(() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // 1. Hide the signup box and let the page scroll.
  //
  // When you are logged out, Reddit adds a "desktop-dynamic-upsell-modal" element
  // that opens a full-screen box a few seconds after the page loads, and freezes
  // scrolling by adding the class "rpl-scroll-lock" to the page. Section 2 removes
  // the element before it opens. These rules are the backup for when it opens
  // anyway: they hide it, and they undo the scroll freeze only while the box is
  // on the page, so Reddit's image viewer and menus, which use the same freeze,
  // still hold the page still behind them.
  // ---------------------------------------------------------------------------
  const style = document.createElement('style');
  style.id = 'scroll-free-for-reddit';
  style.textContent = `
    desktop-dynamic-upsell-modal,
    #desktop-dynamic-upsell-dialog {
      display: none !important;
    }
    body.rpl-scroll-lock:has(#desktop-dynamic-upsell-dialog) {
      overflow: visible !important;
      padding-right: 0 !important;
    }
    body.rpl-scroll-lock:has(#desktop-dynamic-upsell-dialog) .fixed.right-0 {
      right: 0 !important;
    }
  `;
  // Safari can run this before the page has any elements at all, so wait for the
  // first one if needed.
  const attachStyle = () => {
    const parent = document.head || document.documentElement;
    if (!parent) return false;
    parent.appendChild(style);
    return true;
  };
  if (!attachStyle()) {
    new MutationObserver((_, observer) => {
      if (attachStyle()) observer.disconnect();
    }).observe(document, { childList: true });
  }

  // ---------------------------------------------------------------------------
  // 2. Remove the signup box before Reddit can open it.
  // ---------------------------------------------------------------------------
  const signupBoxes = document.getElementsByTagName('desktop-dynamic-upsell-modal'); // live list, cheap to check
  const removeSignupBox = () => {
    while (signupBoxes.length) signupBoxes[0].remove();
  };

  // ---------------------------------------------------------------------------
  // 3. Close the "Get the app" prompts on Reddit's phone site.
  //
  // Phones get a different layout (for example the Orion browser on iPhone),
  // where logged-out visitors see app prompts that fade out the page and freeze
  // scrolling: a "Get the best of Reddit in the app" sheet, and a full-screen
  // "Get the app to keep using Reddit" page with no close button. Reddit adds
  // each as a "configured-xpromo-modal" element.
  //
  // Some of these carry a "data-experience-suppression-sensor" mark. Reddit
  // watches those while they are open: if one is taken off the page or hidden
  // then, or is missing when Reddit expects it, Reddit sends the visitor to its
  // "Get the Reddit App" page instead. So those are left to open and then closed
  // the way Reddit's own code closes them, by sending the prompt Reddit's
  // "dismiss-configured-xpromo" signal. Prompts without the mark are removed
  // before they open, as before.
  //
  // Reddit uses the same element for its other app prompts, including ones on
  // adult-content pages, whose prompt name, type, noun or mark says "nsfw". Only the login
  // prompt ("max_login") and prompts that block the page are closed;
  // adult-content prompts, and prompts that carry no label at all, are left as
  // Reddit made them.
  // ---------------------------------------------------------------------------
  const SENSOR = 'data-experience-suppression-sensor';
  const appPrompts = document.getElementsByTagName('configured-xpromo-modal'); // live list, cheap to check
  const shouldClose = (prompt) => {
    let tracking;
    try {
      tracking = JSON.parse(prompt.getAttribute('data-faceplate-tracking-context'));
    } catch {}
    if (!tracking && !prompt.hasAttribute(SENSOR)) return false; // no label: can't tell what it is
    // Only the prompt's name, type, noun and mark: tracking data elsewhere can say "nsfw": false.
    const labels = `${tracking?.experience?.name} ${tracking?.action_info?.type} ${tracking?.noun} ${prompt.getAttribute(SENSOR)}`;
    if (/nsfw/i.test(labels)) return false;
    return (
      String(tracking?.experience?.name).startsWith('max_login') ||
      !!prompt.querySelector('rpl-dialog[blocking], rpl-bottom-sheet[blocking]')
    );
  };
  const removeAppPrompt = () => {
    if (!appPrompts.length) return;
    for (const prompt of [...appPrompts]) if (!prompt.hasAttribute(SENSOR) && shouldClose(prompt)) prompt.remove();
  };
  const dismissAppPrompt = (event) => {
    const prompt = event.target.closest?.('configured-xpromo-modal');
    if (prompt && shouldClose(prompt)) prompt.dispatchEvent(new CustomEvent('dismiss-configured-xpromo'));
  };
  // These are the two dialog kinds Reddit's prompt can close with that signal.
  for (const kind of ['rpl-dialog', 'rpl-bottom-sheet']) {
    document.addEventListener(`${kind}:show`, dismissAppPrompt, true);
  }

  // ---------------------------------------------------------------------------
  // 4. Keep feeds loading.
  //
  // Reddit's feed ends with a hidden marker that tells it where to fetch the next
  // batch of posts as you scroll. For logged-out visitors Reddit leaves that
  // marker out, both on the page and in every batch it sends, so the feed stops
  // after 3 posts. Whenever you scroll near the end of a feed that has no marker,
  // this adds one pointing after the last post, and Reddit's own code then loads
  // and shows that batch.
  //
  // It waits until you are near the end so the feed has finished arriving, and it
  // never adds a second marker after the same post, so it stops cleanly when a
  // feed genuinely runs out.
  //
  // Some visitors (seen on iPhone in Orion) also get feeds marked
  // "omit-load-after", which tells Reddit's feed code never to load the marker at
  // all. The feed reads that once, when it starts, so it is switched off as soon
  // as the feed arrives. A feed that has already started (Reddit loads some pages
  // in place, after its code is running) is taken off the page and put straight
  // back, which starts it again without the setting.
  // ---------------------------------------------------------------------------
  const feeds = document.getElementsByTagName('shreddit-feed'); // live list, cheap to check
  const allowMorePosts = () => {
    for (const feed of feeds) {
      if (!feed.hasAttribute('omit-load-after')) continue;
      feed.removeAttribute('omit-load-after');
      if (feed.matches(':defined')) feed.parentNode.insertBefore(feed, feed.nextSibling);
    }
  };

  const extendedAfter = new WeakMap(); // feed -> id of the post we last added a marker after
  const restoreFeedLoading = () => {
    for (const feed of document.querySelectorAll('shreddit-feed[reload-url]')) {
      if (feed.querySelector(':scope > faceplate-partial[slot="load-after"]')) continue;
      const posts = feed.querySelectorAll('shreddit-post[id^="t3_"]');
      const lastPost = posts[posts.length - 1];
      if (!lastPost || extendedAfter.get(feed) === lastPost.id) continue;
      if (feed.getBoundingClientRect().bottom > window.innerHeight * 3) continue; // not near the end yet
      extendedAfter.set(feed, lastPost.id);
      const next = new URL(feed.getAttribute('reload-url'), location.origin);
      next.searchParams.set('after', btoa(lastPost.id)); // Reddit's own markers encode the post id this way
      const marker = document.createElement('faceplate-partial');
      marker.setAttribute('slot', 'load-after');
      marker.setAttribute('loading', 'programmatic');
      marker.setAttribute('method', 'GET');
      marker.setAttribute('src', next.pathname + next.search);
      feed.appendChild(marker);
    }
  };

  // Check at most a few times a second while the page changes or scrolls.
  // Reddit swaps page content in place when you click around, so keep watching.
  let feedCheckPending = false;
  const scheduleFeedCheck = () => {
    if (feedCheckPending) return;
    feedCheckPending = true;
    setTimeout(() => {
      feedCheckPending = false;
      restoreFeedLoading();
    }, 250);
  };
  new MutationObserver(() => {
    removeSignupBox();
    removeAppPrompt();
    allowMorePosts();
    scheduleFeedCheck();
  }).observe(document, { childList: true, subtree: true });
  window.addEventListener('scroll', scheduleFeedCheck, { passive: true });
  removeSignupBox();
  removeAppPrompt();
  allowMorePosts();
})();
