/**
 * background.js — Voice Buddy's service worker.
 *
 * The side panel listens to your voice and works out WHAT you want
 * (using parser.js). It then sends a message here, and this file DOES it:
 * opening tabs, zooming, bookmarking, saving notes, and asking content.js
 * to click/type/scroll inside the web page.
 *
 * Every reply has the same shape:  { ok: true/false, reply: "text to show and speak" }
 */

// Chrome's own zoom levels, so "zoom in" feels like pressing Ctrl and +.
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

// Actions that must run inside the web page (handled by content.js).
const PAGE_ACTIONS = new Set([
  'scrollDown', 'scrollUp', 'scrollTop', 'scrollBottom', 'pageDown', 'pageUp',
  'readPage', 'click', 'type', 'typeIn', 'pressEnter', 'submit',
  'play', 'pause', 'mute', 'unmute', 'nextVideo', 'seek', 'volumeUp', 'volumeDown'
]);

const ok = (reply, extra) => Object.assign({ ok: true, reply }, extra || {});
const fail = (reply, extra) => Object.assign({ ok: false, reply }, extra || {});

// ---------------------------------------------------------------------------
// Setup: clicking the toolbar icon opens the side panel; first install opens
// the microphone permission page.
// ---------------------------------------------------------------------------
function enablePanelOnIconClick() {
  try {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch((err) => console.warn('Voice Buddy: setPanelBehavior failed', err));
  } catch (err) {
    console.warn('Voice Buddy: side panel API not available', err);
  }
}
enablePanelOnIconClick();

chrome.runtime.onInstalled.addListener((details) => {
  enablePanelOnIconClick();
  if (details.reason === 'install') {
    chrome.tabs
      .create({ url: chrome.runtime.getURL('permission.html') })
      .catch((err) => console.warn('Voice Buddy: could not open permission page', err));
  }
});

// ---------------------------------------------------------------------------
// Keyboard shortcut (Ctrl+Shift+Space / Cmd+Shift+Space).
// We open the side panel (does nothing if it is already open) and leave a
// "toggle request" in session storage. The side panel watches that value and
// turns the mic on/off. This works whether the panel was open or not.
// ---------------------------------------------------------------------------
chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== 'toggle-listening') return;
  const windowId = tab && typeof tab.windowId === 'number' ? tab.windowId : null;

  // sidePanel.open() must be called right away (it needs the key press as a "user gesture").
  if (windowId !== null) {
    chrome.sidePanel.open({ windowId }).catch((err) => console.warn('Voice Buddy: could not open side panel', err));
  }
  chrome.storage.session
    .set({ toggleRequest: { at: Date.now(), windowId } })
    .catch((err) => console.warn('Voice Buddy: could not store toggle request', err));
});

// ---------------------------------------------------------------------------
// Messages from the side panel
// ---------------------------------------------------------------------------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'RUN_COMMAND') return false;
  runCommand(msg.command, msg.windowId)
    .then(sendResponse)
    .catch((err) => sendResponse(fail('Something went wrong: ' + (err && err.message ? err.message : err))));
  return true; // tells Chrome we will answer asynchronously
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
async function getActiveTab(windowId) {
  try {
    const query = typeof windowId === 'number'
      ? { active: true, windowId }
      : { active: true, lastFocusedWindow: true };
    const [tab] = await chrome.tabs.query(query);
    return tab || null;
  } catch (err) {
    console.warn('Voice Buddy: could not find the active tab', err);
    return null;
  }
}

function tabUrl(tab) {
  return (tab && (tab.url || tab.pendingUrl)) || '';
}

/** Pages Chrome never lets extensions touch. */
function isRestrictedUrl(url) {
  return !url ||
    /^(chrome|chrome-extension|chrome-search|chrome-untrusted|devtools|edge|about|view-source|brave|opera):/i.test(url) ||
    /^https:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com)/i.test(url);
}

function restrictedReply() {
  return fail("Chrome doesn't let extensions control this page, like settings pages or the Web Store. Try it on a normal website.");
}

function shortTitle(tab) {
  const t = (tab && (tab.title || tab.url)) || 'tab';
  return t.length > 50 ? t.slice(0, 47) + '...' : t;
}

/** Opens a URL: reuses the current tab if it's an empty New Tab page, otherwise opens a new tab. */
async function openUrl(tab, windowId, url, reply) {
  if (!url) return fail("I couldn't work out which website to open.");
  const isBlank = tab && /^(chrome:\/\/newtab|chrome-search:\/\/local-ntp|about:blank|edge:\/\/newtab)/i.test(tabUrl(tab));
  if (isBlank) {
    await chrome.tabs.update(tab.id, { url });
  } else {
    const createProps = { url };
    if (typeof windowId === 'number') createProps.windowId = windowId;
    await chrome.tabs.create(createProps);
  }
  return ok(reply);
}

/** Resolves when a tab has finished loading (or after timeoutMs, whichever comes first). */
function waitForTabLoad(tabId, timeoutMs) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === 'complete') done();
    };
    const timer = setTimeout(done, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

/**
 * "play danger danger": open YouTube search results, then click the first
 * real video (ads use different elements, so they are skipped).
 */
async function playOnYouTube(tab, windowId, url) {
  const isBlank = tab && /^(chrome:\/\/newtab|chrome-search:\/\/local-ntp|about:blank)/i.test(tabUrl(tab));
  const target = isBlank
    ? await chrome.tabs.update(tab.id, { url })
    : await chrome.tabs.create(typeof windowId === 'number' ? { url, windowId } : { url });

  await waitForTabLoad(target.id, 15000);

  // YouTube draws results a moment after the page "loads", so keep looking for up to 10 s.
  const [res] = await chrome.scripting.executeScript({
    target: { tabId: target.id },
    func: async () => {
      const selectors = [
        'ytd-video-renderer a#video-title',
        'ytd-video-renderer a#thumbnail',
        'ytd-rich-item-renderer a#video-title-link',
        'a#video-title[href*="/watch"]'
      ];
      for (let i = 0; i < 40; i++) {
        for (const sel of selectors) {
          const link = document.querySelector(sel);
          if (link && link.getAttribute('href')) {
            link.click();
            return true;
          }
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      return false;
    }
  });
  return !!(res && res.result);
}

/**
 * Runs an action inside the page via content.js.
 * First we try calling window.__voiceBuddy.handle(). If content.js isn't in
 * the page yet, we inject it with chrome.scripting.executeScript and try again.
 */
async function runInPage(tab, message) {
  if (!tab) return fail("I couldn't find the current tab.");
  const url = tabUrl(tab);
  if (isRestrictedUrl(url)) return restrictedReply();

  const version = chrome.runtime.getManifest().version;
  const callHandler = async () => {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (msg, expectedVersion) => {
        const vb = window.__voiceBuddy;
        if (!vb || vb.version !== expectedVersion) return { notLoaded: true };
        return vb.handle(msg); // may return a Promise; Chrome waits for it
      },
      args: [message, version]
    });
    return results && results[0] ? results[0].result : null;
  };

  try {
    let result = await callHandler();
    if (result && result.notLoaded) {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      result = await callHandler();
    }
    if (!result || result.notLoaded) return fail("The page didn't respond. Try reloading it.");
    return result;
  } catch (err) {
    console.warn('Voice Buddy: page action failed', err);
    if (/^file:/i.test(url)) {
      return fail("To use me on local files, turn on 'Allow access to file URLs' for Voice Buddy in chrome://extensions.");
    }
    if (/cannot be scripted|cannot access|extensions gallery|error page/i.test(String(err && err.message))) {
      return restrictedReply();
    }
    return fail("I couldn't control this page. If it just loaded, wait a moment or reload it and try again.");
  }
}

async function getNotes() {
  const { notes } = await chrome.storage.local.get('notes');
  return Array.isArray(notes) ? notes : [];
}

// ---------------------------------------------------------------------------
// The main switch: one case per action name from parser.js
// ---------------------------------------------------------------------------
async function runCommand(command, windowId) {
  const action = command && command.action;
  const params = (command && command.params) || {};
  const tab = await getActiveTab(windowId);

  if (PAGE_ACTIONS.has(action)) {
    return runInPage(tab, { action, params });
  }

  try {
    switch (action) {
      // ----- Navigation -----
      case 'openSite':
        return await openUrl(tab, windowId, params.url, `Opening ${params.label || params.url}`);

      case 'search':
        return await openUrl(tab, windowId, params.url, `Searching ${params.engineLabel || 'Google'} for ${params.query}`);

      case 'playOnYouTube':
        // Reply straight away; finding and clicking the first video happens in the background.
        playOnYouTube(tab, windowId, params.url).catch((err) => console.warn('Voice Buddy: autoplay failed', err));
        return ok(`Playing ${params.query} on YouTube`);

      // ----- Tabs -----
      case 'newTab': {
        const props = typeof windowId === 'number' ? { windowId } : {};
        await chrome.tabs.create(props);
        return ok('Opened a new tab');
      }

      case 'closeTab':
        if (!tab) return fail('There is no tab to close.');
        await chrome.tabs.remove(tab.id);
        return ok('Closed the tab');

      case 'closeOtherTabs': {
        if (!tab) return fail("I couldn't find the current tab.");
        const tabs = await chrome.tabs.query({ windowId: tab.windowId });
        const ids = tabs.filter((t) => t.id !== tab.id && !t.pinned).map((t) => t.id);
        if (!ids.length) return ok('There are no other tabs to close');
        await chrome.tabs.remove(ids);
        const pinnedKept = tabs.some((t) => t.pinned && t.id !== tab.id) ? ' Pinned tabs were kept.' : '';
        return ok(`Closed ${ids.length} other tab${ids.length === 1 ? '' : 's'}.${pinnedKept}`);
      }

      case 'nextTab':
      case 'prevTab': {
        if (!tab) return fail("I couldn't find the current tab.");
        const tabs = (await chrome.tabs.query({ windowId: tab.windowId })).sort((a, b) => a.index - b.index);
        if (tabs.length < 2) return ok('This is the only tab');
        const i = tabs.findIndex((t) => t.id === tab.id);
        const delta = action === 'nextTab' ? 1 : -1;
        const target = tabs[(i + delta + tabs.length) % tabs.length];
        await chrome.tabs.update(target.id, { active: true });
        return ok(`Switched to ${shortTitle(target)}`);
      }

      case 'switchTab': {
        if (!tab) return fail("I couldn't find the current tab.");
        const tabs = (await chrome.tabs.query({ windowId: tab.windowId })).sort((a, b) => a.index - b.index);
        const n = params.index;
        const target = n === -1 ? tabs[tabs.length - 1] : tabs[n - 1];
        if (!target) return fail(`There ${tabs.length === 1 ? 'is only 1 tab' : `are only ${tabs.length} tabs`}`);
        await chrome.tabs.update(target.id, { active: true });
        return ok(`Switched to tab ${target.index + 1}: ${shortTitle(target)}`);
      }

      case 'reopenTab':
        try {
          await chrome.sessions.restore();
          return ok('Reopened the last closed tab');
        } catch (err) {
          return fail("There's no recently closed tab to reopen.");
        }

      case 'duplicateTab':
        if (!tab) return fail("I couldn't find the current tab.");
        await chrome.tabs.duplicate(tab.id);
        return ok('Duplicated the tab');

      // ----- Page -----
      case 'goBack':
        if (!tab) return fail("I couldn't find the current tab.");
        try {
          await chrome.tabs.goBack(tab.id);
          return ok('Going back');
        } catch (err) {
          return fail("There's no previous page in this tab.");
        }

      case 'goForward':
        if (!tab) return fail("I couldn't find the current tab.");
        try {
          await chrome.tabs.goForward(tab.id);
          return ok('Going forward');
        } catch (err) {
          return fail("There's no next page in this tab.");
        }

      case 'reload':
        if (!tab) return fail("I couldn't find the current tab.");
        await chrome.tabs.reload(tab.id);
        return ok('Reloading the page');

      case 'zoomIn':
      case 'zoomOut': {
        if (!tab) return fail("I couldn't find the current tab.");
        const current = await chrome.tabs.getZoom(tab.id);
        let next;
        if (action === 'zoomIn') {
          next = ZOOM_STEPS.find((z) => z > current + 0.001) || ZOOM_STEPS[ZOOM_STEPS.length - 1];
        } else {
          next = [...ZOOM_STEPS].reverse().find((z) => z < current - 0.001) || ZOOM_STEPS[0];
        }
        await chrome.tabs.setZoom(tab.id, next);
        return ok(`Zoom ${Math.round(next * 100)} percent`);
      }

      case 'resetZoom':
        if (!tab) return fail("I couldn't find the current tab.");
        await chrome.tabs.setZoom(tab.id, 0); // 0 = back to the default zoom
        return ok('Zoom reset');

      case 'pageTitle': {
        if (!tab) return fail("I couldn't find the current tab.");
        let host = '';
        try { host = new URL(tabUrl(tab)).hostname.replace(/^www\./, ''); } catch (e) { host = ''; }
        const title = tab.title || 'an untitled page';
        return ok(host ? `This page is "${title}", on ${host}` : `This page is "${title}"`);
      }

      // ----- Bookmarks & notes -----
      case 'bookmark': {
        if (!tab || !tabUrl(tab)) return fail('There is no page to bookmark.');
        const url = tabUrl(tab);
        const existing = await chrome.bookmarks.search({ url });
        if (existing.length) return ok('This page is already bookmarked');
        await chrome.bookmarks.create({ title: tab.title || url, url });
        return ok('Bookmarked this page');
      }

      case 'addNote': {
        const text = String(params.text || '').trim();
        if (!text) return fail('What should the note say? Try "take a note buy milk".');
        const notes = await getNotes();
        notes.push({ text, createdAt: Date.now() });
        await chrome.storage.local.set({ notes });
        return ok(`Noted: ${text}`);
      }

      case 'readNotes': {
        const notes = await getNotes();
        if (!notes.length) return ok("You don't have any notes yet. Say \"take a note\" and then your note.");
        const list = notes.map((n, i) => `${i + 1}: ${n.text}.`).join(' ');
        return ok(`You have ${notes.length} note${notes.length === 1 ? '' : 's'}. ${list}`);
      }

      case 'clearNotes':
        await chrome.storage.local.set({ notes: [] });
        return ok('All your notes are cleared');

      default:
        return fail(`I don't know how to do "${action}" yet.`);
    }
  } catch (err) {
    console.warn('Voice Buddy: action failed', action, err);
    if (tab && isRestrictedUrl(tabUrl(tab)) && /zoom/i.test(action)) return restrictedReply();
    return fail(`Sorry, that didn't work: ${err && err.message ? err.message : err}`);
  }
}
