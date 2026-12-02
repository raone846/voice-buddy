/**
 * brain.js — the assistant's personality and question-answering.
 *
 *  • Personality: greetings by time of day, varied confirmations, small talk,
 *    jokes and a "status report".
 *  • Answers: questions like "who is APJ Abdul Kalam" are answered by
 *      1. Chrome's built-in on-device AI (Gemini Nano, via the Prompt API),
 *         free, no API key, runs on your computer, if your Chrome/PC supports it;
 *      2. otherwise a short Wikipedia summary (free public API, no key);
 *      3. otherwise the side panel falls back to a Google search.
 *
 * Loaded by sidepanel.html and options.html. Exposes window.Brain.
 */
(function () {
  'use strict';

  const pick = (list) => list[Math.floor(Math.random() * list.length)];

  /** ", sir" / ", Rohan" / "" depending on what the user chose in Settings. */
  function addr(settings) {
    const t = settings && settings.userTitle ? String(settings.userTitle).trim() : '';
    return t ? `, ${t}` : '';
  }

  function partOfDay(date) {
    const h = (date || new Date()).getHours();
    if (h < 5) return 'night';
    if (h < 12) return 'morning';
    if (h < 17) return 'afternoon';
    return 'evening';
  }

  // -------------------------------------------------------------------------
  // Personality lines
  // -------------------------------------------------------------------------
  function greeting(settings) {
    const part = partOfDay();
    const hello = part === 'night' ? `Working late${addr(settings)}?` : `Good ${part}${addr(settings)}.`;
    if (!settings.personality) return `${hello} I'm listening.`;
    return `${hello} ${pick(['All systems are online.', 'Ready when you are.', 'How can I help?', 'At your service.'])}`;
  }

  /** A short "on it" before an action's reply. Sometimes empty, so it doesn't get repetitive. */
  function acknowledge(settings) {
    if (!settings.personality) return '';
    return pick(['', '', '', 'Right away.', 'On it.', 'Certainly.', `Sure${addr(settings)}.`]);
  }

  function notUnderstood(settings) {
    if (!settings.personality) return "Sorry, I didn't get that.";
    return pick([
      `Sorry${addr(settings)}, I didn't get that.`,
      "I didn't quite catch that.",
      "Hmm, I'm not sure what you mean."
    ]);
  }

  const JOKES = [
    "Why do programmers prefer dark mode? Because light attracts bugs.",
    "I told my computer I needed a break. It said: no problem, I'll go to sleep.",
    "Why was the computer cold? It left its Windows open.",
    "There are 10 kinds of people in the world: those who understand binary, and those who don't.",
    "Why did the smartphone need glasses? It lost all its contacts.",
    "I would tell you a UDP joke, but you might not get it.",
    "Why don't robots ever panic? They have nerves of steel.",
    "My browser and I have a lot in common. We both have too many tabs open.",
    "Why did the developer go broke? Because he used up all his cache.",
    "What do you call a fake noodle? An impasta."
  ];

  function smallTalk(action, settings) {
    const name = settings.assistantName || 'Buddy';
    const a = addr(settings);
    switch (action) {
      case 'greet':
        return greeting(settings);
      case 'howAreYou':
        return pick([
          `Running at full power${a}. Thanks for asking.`,
          'All systems are normal, and I am in a great mood.',
          `Never better${a}. What can I do for you?`
        ]);
      case 'whoAreYou':
        return `I'm ${name}, your voice assistant. I can open websites, manage tabs, click and type on pages, play videos, take notes and answer questions. Say "help" to see everything.`;
      case 'thanks':
        return pick([`You're welcome${a}.`, 'Happy to help.', 'Any time.', 'My pleasure.']);
      case 'joke':
        return pick(JOKES);
      default:
        return '';
    }
  }

  async function statusReport(settings) {
    const parts = [];
    try {
      const battery = await navigator.getBattery();
      parts.push(`Battery at ${Math.round(battery.level * 100)} percent${battery.charging ? ', charging' : ''}.`);
    } catch (e) { /* battery info not available */ }
    try {
      const tabs = await chrome.tabs.query({});
      const windows = new Set(tabs.map((t) => t.windowId)).size;
      parts.push(`You have ${tabs.length} tab${tabs.length === 1 ? '' : 's'} open${windows > 1 ? ` across ${windows} windows` : ''}.`);
    } catch (e) { /* tabs not available */ }
    parts.push(navigator.onLine ? 'Network is online.' : 'Network is offline.');
    const time = new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
    parts.push(`The time is ${time}.`);
    const opener = settings.personality ? pick(['All systems normal', 'Systems check complete', 'Everything looks good']) : 'Status';
    return `${opener}${addr(settings)}. ${parts.join(' ')}`;
  }

  // -------------------------------------------------------------------------
  // On-device AI (Chrome's built-in Prompt API / Gemini Nano)
  // -------------------------------------------------------------------------
  const AI_OPTIONS = {
    expectedInputs: [{ type: 'text', languages: ['en'] }],
    expectedOutputs: [{ type: 'text', languages: ['en'] }]
  };
  let aiSession = null;

  function getLanguageModel() {
    return typeof globalThis.LanguageModel !== 'undefined' ? globalThis.LanguageModel : null;
  }

  /**
   * 'available'    → ready to use
   * 'downloadable' / 'downloading' → supported, but the model must be downloaded first
   * 'unavailable'  → this computer can't run it
   * 'unsupported'  → this Chrome version has no built-in AI
   */
  async function aiAvailability() {
    const LM = getLanguageModel();
    if (!LM) return 'unsupported';
    try {
      return await LM.availability(AI_OPTIONS);
    } catch (e) {
      return 'unavailable';
    }
  }

  function systemPrompt(settings) {
    const name = settings.assistantName || 'Buddy';
    const title = settings.userTitle ? `Address the user as "${settings.userTitle}" now and then. ` : '';
    const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    const style = settings.personality ? 'Be warm, confident and a little witty. ' : 'Be neutral and factual. ';
    return `You are ${name}, a voice assistant that lives in the user's Chrome browser. ${title}${style}` +
      'Your answers are spoken aloud, so keep them to one to three short sentences. ' +
      'Never use markdown, bullet points, emojis, code or URLs. ' +
      'If a question needs live information (news, weather, prices, scores), say briefly that you cannot check live data and suggest searching the web. ' +
      `Today is ${today}.`;
  }

  /**
   * Creates (or reuses) a chat session. The session remembers the conversation,
   * so follow-up questions like "how old is he?" work.
   * The first call may download the model, which needs a click (user gesture).
   */
  async function getSession(settings, onProgress) {
    if (aiSession) return aiSession;
    const LM = getLanguageModel();
    if (!LM) throw new Error('Built-in AI is not supported in this Chrome version.');
    aiSession = await LM.create(Object.assign({}, AI_OPTIONS, {
      initialPrompts: [{ role: 'system', content: systemPrompt(settings) }],
      monitor(m) {
        m.addEventListener('downloadprogress', (e) => {
          if (onProgress) onProgress(e.loaded);
        });
      }
    }));
    return aiSession;
  }

  function resetSession() {
    try { if (aiSession && aiSession.destroy) aiSession.destroy(); } catch (e) { /* ignore */ }
    aiSession = null;
  }

  /** Call from a button click: starts the model download if needed. */
  async function prepareAI(settings, onProgress) {
    await getSession(settings, onProgress);
    return aiAvailability();
  }

  function withTimeout(promise, ms) {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))
    ]);
  }

  /** Makes AI text nice to listen to: removes markdown symbols and links. */
  function cleanForSpeech(text) {
    return String(text || '')
      .replace(/```[\s\S]*?```/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[*_#`>]+/g, '')
      .replace(/^\s*[-•]\s+/gm, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  async function askAI(question, settings) {
    let session = await getSession(settings);
    try {
      return cleanForSpeech(await withTimeout(session.prompt(question), 30000));
    } catch (err) {
      // The conversation may be too long for the model's memory: start fresh once.
      resetSession();
      session = await getSession(settings);
      return cleanForSpeech(await withTimeout(session.prompt(question), 30000));
    }
  }

  // -------------------------------------------------------------------------
  // Wikipedia (free, no key)
  // -------------------------------------------------------------------------
  /** "who is apj abdul kalam" → "apj abdul kalam". Returns null if it isn't a simple lookup. */
  function extractTopic(question) {
    const q = String(question || '').trim().replace(/[?.!]+$/, '');
    const meaning = q.match(/^what does (.+?) mean$/i);
    let t = meaning ? meaning[1] : q;
    t = t
      .replace(/^(?:who|what|where)(?:'s| is| are| was| were)\s+/i, '')
      .replace(/^(?:tell me (?:something )?about|explain|define|describe|what do you know about|do you know about|give me (?:some )?(?:info|information) (?:about|on))\s+/i, '')
      .replace(/^(?:the|a|an)\s+/i, '')
      .trim();
    if (!t || /^(?:how|why|when|which|whose|is|are|do|does|can)\b/i.test(t)) return null;
    if (t.split(/\s+/).length > 6) return null;
    return t;
  }

  function firstSentences(text, count) {
    const sentences = String(text || '').match(/[^.!?।]+[.!?।]+(\s|$)/g) || [String(text || '')];
    return sentences.slice(0, count).join(' ').replace(/\s+/g, ' ').trim();
  }

  async function askWikipedia(topic) {
    const lang = /[ऀ-ॿ]/.test(topic) ? 'hi' : 'en';
    const base = `https://${lang}.wikipedia.org`;

    // 1) Find the best-matching article title.
    const searchUrl = `${base}/w/api.php?action=opensearch&limit=1&namespace=0&format=json&origin=*&search=${encodeURIComponent(topic)}`;
    const searchRes = await withTimeout(fetch(searchUrl), 8000);
    if (!searchRes.ok) return null;
    const [, titles] = await searchRes.json();
    if (!titles || !titles.length) return null;

    // 2) Get that article's summary.
    const summaryUrl = `${base}/api/rest_v1/page/summary/${encodeURIComponent(titles[0].replace(/ /g, '_'))}`;
    const res = await withTimeout(fetch(summaryUrl), 8000);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data.extract || data.type === 'disambiguation') return null;
    return {
      text: firstSentences(data.extract, 2),
      url: data.content_urls && data.content_urls.desktop ? data.content_urls.desktop.page : `${base}/wiki/${encodeURIComponent(titles[0])}`,
      title: data.title
    };
  }

  /**
   * Answers a question. Returns { ok, reply, source, url? } or null if no
   * answer was found (the caller then searches the web).
   */
  async function answer(question, settings) {
    if (settings.aiBrain && (await aiAvailability()) === 'available') {
      try {
        const text = await askAI(question, settings);
        if (text) return { ok: true, reply: text, source: 'On-device AI' };
      } catch (err) {
        console.warn('Voice Buddy: on-device AI failed', err);
        resetSession();
      }
    }
    if (settings.wikiAnswers) {
      const topic = extractTopic(question);
      if (topic) {
        try {
          const wiki = await askWikipedia(topic);
          if (wiki) return { ok: true, reply: wiki.text, source: 'Wikipedia', url: wiki.url };
        } catch (err) {
          console.warn('Voice Buddy: Wikipedia lookup failed', err);
        }
      }
    }
    return null;
  }

  globalThis.Brain = {
    greeting,
    acknowledge,
    notUnderstood,
    smallTalk,
    statusReport,
    aiAvailability,
    prepareAI,
    resetSession,
    answer,
    extractTopic,
    addr
  };
})();
