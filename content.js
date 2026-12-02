/**
 * content.js — runs INSIDE the web page you're looking at.
 *
 * background.js injects this file only when it's needed (the first time you
 * say something like "scroll down" on a page). It defines
 * window.__voiceBuddy.handle(message), which background.js calls with
 * chrome.scripting.executeScript. Each action returns { ok, reply }.
 *
 * This file only uses normal web-page APIs (no chrome.* calls except reading
 * the version), so it keeps working even after the extension is reloaded.
 */
(() => {
  'use strict';

  const VERSION = (() => {
    try { return chrome.runtime.getManifest().version; } catch (e) { return 'unknown'; }
  })();

  // ---------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const ok = (reply, extra) => Object.assign({ ok: true, reply }, extra || {});
  const fail = (reply, extra) => Object.assign({ ok: false, reply }, extra || {});

  /** Lowercase, drop punctuation, squash spaces: "Sign In!" → "sign in". */
  function normalize(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Is the element actually visible on the page? */
  function isVisible(el) {
    if (!el || !el.getClientRects || !el.getClientRects().length) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    }
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && parseFloat(style.opacity) > 0.05;
  }

  function inViewport(r) {
    return r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
  }

  /** querySelectorAll that also looks inside open shadow DOMs (used by YouTube and others). */
  function deepQueryAll(selector) {
    const results = [];
    const visit = (root) => {
      results.push(...root.querySelectorAll(selector));
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      let node = walker.nextNode();
      while (node) {
        if (node.shadowRoot) visit(node.shadowRoot);
        node = walker.nextNode();
      }
    };
    visit(document);
    return results;
  }

  /** The element that has keyboard focus, even if it's inside a shadow DOM. */
  function deepActiveElement() {
    let a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    return a;
  }

  /**
   * How well does an element's label match what you said? 0–100.
   * Exact match scores highest, then "starts with", "contains", shared words.
   */
  function scoreMatch(label, target) {
    if (!label || !target) return 0;
    let score;
    if (label === target) score = 100;
    else if (label.replace(/ /g, '') === target.replace(/ /g, '')) score = 95; // "signin" vs "sign in"
    else if (label.startsWith(target + ' ')) score = 85;
    else if ((' ' + label + ' ').includes(' ' + target + ' ')) score = 75;
    else if (label.includes(target)) score = 60;
    else if (target.includes(label) && label.length >= 3) score = 50;
    else {
      const labelWords = label.split(' ');
      const targetWords = target.split(' ');
      const shared = targetWords.filter((w) => labelWords.includes(w)).length;
      score = shared ? Math.round((shared / targetWords.length) * 45) : 0;
    }
    // Long labels (like a whole paragraph) are less likely to be what you meant.
    if (score && label.length > target.length * 3 + 12) score -= 15;
    return score;
  }

  /** All the different "names" an element could be called by. */
  function getLabels(el) {
    const labels = [];
    const add = (v) => { if (v && String(v).trim()) labels.push(String(v).slice(0, 200)); };
    add(el.getAttribute('aria-label'));
    add(el.getAttribute('title'));
    add(el.getAttribute('alt'));
    add(el.innerText);
    if (el.tagName === 'INPUT') add(el.value);
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      labelledBy.split(/\s+/).forEach((id) => {
        const ref = document.getElementById(id);
        if (ref) add(ref.innerText);
      });
    }
    el.querySelectorAll('img[alt], svg[aria-label]').forEach((img) => add(img.getAttribute('alt') || img.getAttribute('aria-label')));
    if (el.labels) Array.from(el.labels).forEach((l) => add(l.innerText));
    return labels;
  }

  /** Draws a glowing box around an element for a moment, so you can see what's about to be clicked. */
  async function highlight(el) {
    let r = el.getBoundingClientRect();
    if (!inViewport(r)) {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      await sleep(150);
      r = el.getBoundingClientRect();
    }
    const box = document.createElement('div');
    box.style.cssText = [
      'position:fixed', `left:${r.left - 4}px`, `top:${r.top - 4}px`,
      `width:${r.width + 8}px`, `height:${r.height + 8}px`,
      'border:3px solid #22d3ee', 'border-radius:8px',
      'box-shadow:0 0 0 4px rgba(34,211,238,.35)', 'background:rgba(34,211,238,.12)',
      'z-index:2147483647', 'pointer-events:none', 'transition:opacity .3s'
    ].join(';');
    document.documentElement.appendChild(box);
    await sleep(450);
    setTimeout(() => {
      box.style.opacity = '0';
      setTimeout(() => box.remove(), 350);
    }, 300);
  }

  /** Clicks like a real mouse would (some sites listen for mousedown, not click). */
  function clickElement(el) {
    const opts = { bubbles: true, cancelable: true, composed: true, view: window };
    try {
      el.dispatchEvent(new PointerEvent('pointerdown', opts));
      el.dispatchEvent(new MouseEvent('mousedown', opts));
      el.dispatchEvent(new PointerEvent('pointerup', opts));
      el.dispatchEvent(new MouseEvent('mouseup', opts));
    } catch (e) { /* older pages may block synthetic events; click() below still works */ }
    if (typeof el.focus === 'function') el.focus({ preventScroll: true });
    el.click();
  }

  // ---------------------------------------------------------------------------
  // Click
  // ---------------------------------------------------------------------------
  const CLICKABLE = [
    'a[href]', 'button', 'input[type="button"]', 'input[type="submit"]', 'input[type="reset"]',
    'input[type="checkbox"]', 'input[type="radio"]', 'input[type="image"]',
    '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]', '[role="option"]',
    '[role="checkbox"]', '[role="radio"]', '[role="switch"]', '[role="treeitem"]',
    'summary', 'label', 'select', '[onclick]', '[tabindex]:not([tabindex="-1"])'
  ].join(',');

  function findClickable(target) {
    let best = null;
    let bestScore = 0;
    for (const el of deepQueryAll(CLICKABLE)) {
      if (!isVisible(el)) continue;
      let score = 0;
      for (const label of getLabels(el)) score = Math.max(score, scoreMatch(normalize(label), target));
      if (!score) continue;
      if (inViewport(el.getBoundingClientRect())) score += 8; // prefer things you can see
      if (score > bestScore) { best = el; bestScore = score; }
    }
    return bestScore >= 40 ? best : null;
  }

  async function clickByText(rawTarget) {
    const target = normalize(rawTarget).replace(/^(?:the|a|an|on)\s+/, '');
    if (!target) return fail('What should I click? Try "click sign in".');
    const el = findClickable(target);
    if (!el) return fail(`I couldn't find "${rawTarget}" on this page.`);
    await highlight(el);
    clickElement(el);
    const name = (getLabels(el)[0] || rawTarget).trim().split('\n')[0].slice(0, 40);
    return ok(`Clicked ${name}`);
  }

  // ---------------------------------------------------------------------------
  // Typing
  // ---------------------------------------------------------------------------
  const TEXT_INPUT_TYPES = ['text', 'search', 'email', 'url', 'tel', 'password', 'number'];
  let lastField = null; // the last box we typed into, used by "press enter" / "submit"

  function isEditable(el) {
    if (!el || el.disabled || el.readOnly) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName === 'INPUT') {
      return TEXT_INPUT_TYPES.includes((el.getAttribute('type') || 'text').toLowerCase());
    }
    return false;
  }

  function editableCandidates() {
    return deepQueryAll('input, textarea, [contenteditable="true"], [contenteditable=""], [role="textbox"], [role="searchbox"], [role="combobox"]')
      .filter((el) => isEditable(el) && isVisible(el));
  }

  /** Focused box → last box we used → the first visible search/text box. */
  function findDefaultField() {
    const active = deepActiveElement();
    if (isEditable(active)) return active;
    if (lastField && lastField.isConnected && isVisible(lastField)) return lastField;
    const candidates = editableCandidates();
    const rank = (el) => {
      let s = 0;
      const hint = normalize([el.type, el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('role')].join(' '));
      if (/\bsearch\b|\bq\b/.test(hint)) s += 2;
      if (inViewport(el.getBoundingClientRect())) s += 1;
      return s;
    };
    candidates.sort((a, b) => rank(b) - rank(a));
    return candidates[0] || null;
  }

  /** Names a text box could be called by: placeholder, label, name, id… */
  function fieldLabels(el) {
    const splitWords = (s) => String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-[\]]+/g, ' ');
    const labels = [
      el.getAttribute('placeholder'), el.getAttribute('aria-label'), el.getAttribute('title'),
      splitWords(el.getAttribute('name')), splitWords(el.id), el.getAttribute('type'),
      el.getAttribute('role'), splitWords(el.getAttribute('autocomplete'))
    ];
    if (el.labels) Array.from(el.labels).forEach((l) => labels.push(l.innerText));
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      labelledBy.split(/\s+/).forEach((id) => {
        const ref = document.getElementById(id);
        if (ref) labels.push(ref.innerText);
      });
    }
    return labels.filter(Boolean);
  }

  /**
   * Puts text into a box in a way that frameworks like React notice.
   * Normal inputs: replaces what's there. Text areas & rich editors: adds to the end.
   */
  function insertText(el, text) {
    el.focus({ preventScroll: false });

    if (el.isContentEditable) {
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false); // caret at the end
      sel.removeAllRanges();
      sel.addRange(range);
      const prefix = el.textContent && !/\s$/.test(el.textContent) ? ' ' : '';
      const before = el.textContent;
      let worked = false;
      try { worked = document.execCommand('insertText', false, prefix + text); } catch (e) { worked = false; }
      if (!worked || el.textContent === before) {
        el.appendChild(document.createTextNode(prefix + text));
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      }
      return;
    }

    const isTextarea = el.tagName === 'TEXTAREA';
    const newValue = isTextarea && el.value ? el.value + (/\s$/.test(el.value) ? '' : ' ') + text : text;

    // Try the "real typing" way first.
    let worked = false;
    try {
      if (isTextarea) el.setSelectionRange(el.value.length, el.value.length);
      else el.select();
      worked = document.execCommand('insertText', false, isTextarea && el.value ? newValue.slice(el.value.length) : text);
    } catch (e) { worked = false; }

    // Fallback: set the value directly using the native setter (works with React/Vue).
    if (!worked || el.value !== newValue) {
      const proto = isTextarea ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, newValue);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function typeText(text) {
    if (!text) return fail('What should I type?');
    const el = findDefaultField();
    if (!el) return fail("I couldn't find a text box on this page. Click on one first, then say type.");
    insertText(el, text);
    lastField = el;
    return ok(`Typed: ${text}`);
  }

  function typeInField(text, field, fullText) {
    const target = normalize(field)
      .replace(/^(?:the|a|an|my)\s+/, '')
      .replace(/\s+(?:field|box|input|bar|area|text box|textbox)$/, '');
    let best = null;
    let bestScore = 0;
    for (const el of editableCandidates()) {
      let score = 0;
      for (const label of fieldLabels(el)) score = Math.max(score, scoreMatch(normalize(label), target));
      if (score > bestScore) { best = el; bestScore = score; }
    }
    if (best && bestScore >= 45) {
      insertText(best, text);
      lastField = best;
      return ok(`Typed "${text}" in ${field}`);
    }
    // No box called that — maybe "in" was part of the sentence ("type I live in Delhi").
    return typeText(fullText || text);
  }

  // ---------------------------------------------------------------------------
  // Enter & submit
  // ---------------------------------------------------------------------------
  function submitForm(form) {
    try {
      if (typeof form.requestSubmit === 'function') form.requestSubmit();
      else form.submit();
    } catch (e) {
      form.submit();
    }
  }

  function keyEvent(type) {
    const e = new KeyboardEvent(type, { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, composed: true });
    Object.defineProperty(e, 'keyCode', { get: () => 13 });
    Object.defineProperty(e, 'which', { get: () => 13 });
    return e;
  }

  function findSearchButton(el) {
    const scope = (el.closest && el.closest('form, [role="search"], header')) || document;
    const btn = scope.querySelector('button[type="submit"], input[type="submit"], button[aria-label*="search" i], button[title*="search" i]');
    return btn && isVisible(btn) ? btn : null;
  }

  function pressEnter() {
    const active = deepActiveElement();
    const el = isEditable(active) ? active : (lastField && lastField.isConnected ? lastField : active);
    if (!el || el === document.body || el === document.documentElement) {
      return fail('No text box is selected. Say "type" something first.');
    }
    if (typeof el.focus === 'function') el.focus();
    const notCancelled = el.dispatchEvent(keyEvent('keydown'));
    el.dispatchEvent(keyEvent('keypress'));
    el.dispatchEvent(keyEvent('keyup'));
    // Synthetic key presses don't submit forms by themselves, so help it along.
    if (notCancelled && el.tagName !== 'TEXTAREA' && !el.isContentEditable) {
      const form = el.form || (el.closest && el.closest('form'));
      if (form) submitForm(form);
      else {
        const btn = findSearchButton(el);
        if (btn) btn.click();
      }
    }
    return ok('Pressed enter');
  }

  async function submit() {
    const active = deepActiveElement();
    const base = isEditable(active) ? active : lastField;
    let form = base && (base.form || (base.closest && base.closest('form')));
    if (!form) form = Array.from(document.forms).find((f) => isVisible(f)) || null;
    if (form) {
      const btn = Array.from(form.querySelectorAll('button[type="submit"], input[type="submit"], button:not([type])')).find(isVisible);
      if (btn) {
        await highlight(btn);
        clickElement(btn);
      } else {
        submitForm(form);
      }
      return ok('Submitted the form');
    }
    const loose = deepQueryAll('button[type="submit"], input[type="submit"]').find(isVisible);
    if (loose) {
      await highlight(loose);
      clickElement(loose);
      return ok('Clicked the submit button');
    }
    return fail("I couldn't find a form to submit on this page.");
  }

  // ---------------------------------------------------------------------------
  // Scrolling
  // ---------------------------------------------------------------------------
  /** Returns the thing to scroll: null means the whole window; otherwise an inner box (e.g. Gmail). */
  function getScrollTarget() {
    const root = document.scrollingElement || document.documentElement;
    const bodyStyle = getComputedStyle(document.body || root);
    const rootStyle = getComputedStyle(root);
    const windowCanScroll = root.scrollHeight > window.innerHeight + 5 &&
      bodyStyle.overflowY !== 'hidden' && rootStyle.overflowY !== 'hidden';
    if (windowCanScroll) return null;

    let best = null;
    let bestArea = 0;
    for (const el of document.querySelectorAll('body *')) {
      if (el.scrollHeight <= el.clientHeight + 20 || el.clientHeight < 100) continue;
      const oy = getComputedStyle(el).overflowY;
      if (oy !== 'auto' && oy !== 'scroll' && oy !== 'overlay') continue;
      const r = el.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea && inViewport(r)) { best = el; bestArea = area; }
    }
    return best;
  }

  function scrollPage(kind) {
    const target = getScrollTarget();
    const box = target || document.scrollingElement || document.documentElement;
    const viewHeight = target ? target.clientHeight : window.innerHeight;
    const scroller = target || window;
    const atTop = box.scrollTop <= 2;
    const atBottom = box.scrollTop + viewHeight >= box.scrollHeight - 2;

    switch (kind) {
      case 'scrollDown':
      case 'pageDown':
        if (atBottom) return ok("You're already at the bottom of the page");
        scroller.scrollBy({ top: viewHeight * (kind === 'pageDown' ? 0.9 : 0.6), behavior: 'smooth' });
        return ok(kind === 'pageDown' ? 'Page down' : 'Scrolled down');
      case 'scrollUp':
      case 'pageUp':
        if (atTop) return ok("You're already at the top of the page");
        scroller.scrollBy({ top: -viewHeight * (kind === 'pageUp' ? 0.9 : 0.6), behavior: 'smooth' });
        return ok(kind === 'pageUp' ? 'Page up' : 'Scrolled up');
      case 'scrollTop':
        scroller.scrollTo({ top: 0, behavior: 'smooth' });
        return ok('Scrolled to the top');
      case 'scrollBottom':
        scroller.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
        return ok('Scrolled to the bottom');
      default:
        return fail('Unknown scroll command');
    }
  }

  // ---------------------------------------------------------------------------
  // Reading the page
  // ---------------------------------------------------------------------------
  function extractReadableText() {
    // If you highlighted some text, read just that.
    const selection = String(window.getSelection ? window.getSelection() : '').trim();
    if (selection.length > 20) return { text: selection, fromSelection: true };

    const root = document.querySelector('article') ||
      document.querySelector('main, [role="main"]') ||
      document.body;
    if (!root) return { text: '' };

    const SKIP = 'nav, header, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"], [aria-hidden="true"], script, style, noscript, form, button';
    const BLOCKS = 'h1, h2, h3, h4, p, li, blockquote, pre, figcaption, dd';
    const parts = [];
    for (const node of root.querySelectorAll(BLOCKS)) {
      if (node.closest(SKIP) && node.closest(SKIP) !== root) continue;
      if (node.querySelector(BLOCKS)) continue; // a child block will be read instead (avoids repeats)
      if (!isVisible(node)) continue;
      const text = node.innerText.replace(/\s+/g, ' ').trim();
      const isHeading = /^H\d$/.test(node.tagName);
      if (!text || (!isHeading && text.length < 25)) continue;
      parts.push(isHeading ? text + '.' : text);
    }
    let text = parts.join('\n');
    if (text.length < 200) text = (root.innerText || '').replace(/\n{2,}/g, '\n').trim();
    const LIMIT = 20000;
    return { text: text.length > LIMIT ? text.slice(0, LIMIT) : text, truncated: text.length > LIMIT };
  }

  function readPage() {
    const { text, fromSelection, truncated } = extractReadableText();
    if (!text) return fail("I couldn't find any text to read on this page.");
    const reply = fromSelection ? 'Reading the selected text' : `Reading this page${truncated ? ' (the first part)' : ''}`;
    return ok(reply, { readText: text });
  }

  // ---------------------------------------------------------------------------
  // Video & audio
  // ---------------------------------------------------------------------------
  function area(el) {
    const r = el.getBoundingClientRect();
    return r.width * r.height;
  }

  /** The video/audio you most likely mean: the one playing, else the biggest visible video. */
  function getMedia() {
    const all = deepQueryAll('video, audio');
    if (!all.length) return null;
    const playing = all.find((m) => !m.paused && !m.ended && m.readyState > 2);
    if (playing) return playing;
    const videos = all.filter((m) => m.tagName === 'VIDEO' && isVisible(m)).sort((a, b) => area(b) - area(a));
    return videos[0] || all[0];
  }

  const isYouTube = () => /(^|\.)youtube\.com$/.test(location.hostname);

  async function mediaAction(action, params) {
    if (action === 'nextVideo') {
      if (isYouTube()) {
        const btn = document.querySelector('.ytp-next-button');
        if (btn) { btn.click(); return ok('Playing the next video'); }
      }
      const next = deepQueryAll('button, a, [role="button"]').find((el) => {
        const label = normalize(el.getAttribute('aria-label') || el.getAttribute('title') || '');
        return isVisible(el) && /^(next|skip|next video|next track|next song)\b/.test(label);
      });
      if (next) { clickElement(next); return ok('Skipped to the next one'); }
      return fail("I couldn't find a next button on this page.");
    }

    const media = getMedia();
    if (!media) return fail('There is no video or audio on this page.');

    switch (action) {
      case 'play':
        try {
          await media.play();
          return ok('Playing');
        } catch (err) {
          const ytButton = isYouTube() && document.querySelector('.ytp-play-button');
          if (ytButton) { ytButton.click(); return ok('Playing'); }
          return fail('The page blocked playback. Click the video once, then try again.');
        }
      case 'pause':
        media.pause();
        return ok('Paused');
      case 'mute':
        media.muted = true;
        return ok('Muted');
      case 'unmute':
        media.muted = false;
        if (media.volume === 0) media.volume = 0.5;
        return ok('Unmuted');
      case 'volumeUp':
      case 'volumeDown': {
        media.muted = false;
        const step = action === 'volumeUp' ? 0.1 : -0.1;
        media.volume = Math.min(1, Math.max(0, Math.round((media.volume + step) * 10) / 10));
        return ok(`Volume ${Math.round(media.volume * 100)} percent`);
      }
      case 'seek': {
        const seconds = Number(params.seconds) || 10;
        const end = Number.isFinite(media.duration) ? media.duration : Infinity;
        media.currentTime = Math.min(end, Math.max(0, media.currentTime + seconds));
        const amount = Math.abs(seconds);
        const unit = amount >= 60 && amount % 60 === 0 ? `${amount / 60} minute${amount === 60 ? '' : 's'}` : `${amount} seconds`;
        return ok(seconds > 0 ? `Skipped forward ${unit}` : `Rewound ${unit}`);
      }
      default:
        return fail('Unknown media command');
    }
  }

  // ---------------------------------------------------------------------------
  // The entry point background.js calls
  // ---------------------------------------------------------------------------
  async function handle(msg) {
    const action = msg && msg.action;
    const p = (msg && msg.params) || {};
    try {
      switch (action) {
        case 'scrollDown': case 'scrollUp': case 'scrollTop':
        case 'scrollBottom': case 'pageDown': case 'pageUp':
          return scrollPage(action);
        case 'readPage':
          return readPage();
        case 'click':
          return await clickByText(p.target);
        case 'type':
          return typeText(p.text);
        case 'typeIn':
          return typeInField(p.text, p.field, p.fullText);
        case 'pressEnter':
          return pressEnter();
        case 'submit':
          return await submit();
        case 'play': case 'pause': case 'mute': case 'unmute':
        case 'nextVideo': case 'seek': case 'volumeUp': case 'volumeDown':
          return await mediaAction(action, p);
        default:
          return fail(`This page doesn't know the command "${action}".`);
      }
    } catch (err) {
      return fail('Something went wrong on this page: ' + (err && err.message ? err.message : err));
    }
  }

  window.__voiceBuddy = { version: VERSION, handle };
})();
