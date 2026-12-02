/**
 * parser.js — Voice Buddy's "understanding" step.
 *
 * It turns what you said (a plain text transcript) into a command object:
 *     "open youtube"  →  { action: 'openSite', params: { url: 'https://www.youtube.com', label: 'YouTube' } }
 *
 * HOW TO ADD A NEW COMMAND
 *   1. Add an entry to COMMAND_RULES below (order matters: the first rule that matches wins).
 *   2. Handle the new `action` name in background.js (browser actions), content.js (page actions)
 *      or sidepanel.js (local actions like "what time is it").
 *
 * This file is loaded by sidepanel.html with a normal <script> tag and exposes
 * everything on one global object: window.VoiceParser.
 */
(function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // 1. Known websites. "open <name>" looks the name up here first.
  //    Keys are lowercase with NO spaces ("chat gpt" is looked up as "chatgpt").
  // ---------------------------------------------------------------------------
  const SITE_MAP = {
    youtube:       { url: 'https://www.youtube.com', label: 'YouTube' },
    gmail:         { url: 'https://mail.google.com', label: 'Gmail' },
    google:        { url: 'https://www.google.com', label: 'Google' },
    facebook:      { url: 'https://www.facebook.com', label: 'Facebook' },
    instagram:     { url: 'https://www.instagram.com', label: 'Instagram' },
    twitter:       { url: 'https://x.com', label: 'X (Twitter)' },
    x:             { url: 'https://x.com', label: 'X' },
    linkedin:      { url: 'https://www.linkedin.com', label: 'LinkedIn' },
    github:        { url: 'https://github.com', label: 'GitHub' },
    amazon:        { url: 'https://www.amazon.in', label: 'Amazon' }, // change to amazon.com if you prefer
    flipkart:      { url: 'https://www.flipkart.com', label: 'Flipkart' },
    netflix:       { url: 'https://www.netflix.com', label: 'Netflix' },
    whatsapp:      { url: 'https://web.whatsapp.com', label: 'WhatsApp' },
    chatgpt:       { url: 'https://chatgpt.com', label: 'ChatGPT' },
    claude:        { url: 'https://claude.ai', label: 'Claude' },
    wikipedia:     { url: 'https://www.wikipedia.org', label: 'Wikipedia' },
    reddit:        { url: 'https://www.reddit.com', label: 'Reddit' },
    maps:          { url: 'https://maps.google.com', label: 'Google Maps' },
    drive:         { url: 'https://drive.google.com', label: 'Google Drive' },
    calendar:      { url: 'https://calendar.google.com', label: 'Google Calendar' },
    outlook:       { url: 'https://outlook.live.com', label: 'Outlook' },
    spotify:       { url: 'https://open.spotify.com', label: 'Spotify' },
    stackoverflow: { url: 'https://stackoverflow.com', label: 'Stack Overflow' },
    // Chrome's own pages (Voice Buddy can open these, but can't click/scroll inside them)
    settings:      { url: 'chrome://settings', label: 'Chrome settings' },
    history:       { url: 'chrome://history', label: 'your history' },
    downloads:     { url: 'chrome://downloads', label: 'your downloads' },
    extensions:    { url: 'chrome://extensions', label: 'the extensions page' },
    bookmarks:     { url: 'chrome://bookmarks', label: 'your bookmarks' }
  };

  // Other ways people (or the speech engine) say the same site name.
  // Hindi entries are written WITHOUT the nukta dot (see normalizeHindi below).
  const SITE_ALIASES = {
    utube: 'youtube', yt: 'youtube', mail: 'gmail', googlemail: 'gmail',
    whatsappweb: 'whatsapp', insta: 'instagram', fb: 'facebook',
    googlemaps: 'maps', googledrive: 'drive', googlecalendar: 'calendar',
    openai: 'chatgpt', chatgbt: 'chatgpt', cloud: 'claude', claudeai: 'claude',
    'यूट्यूब': 'youtube', 'यूटयूब': 'youtube', 'गूगल': 'google', 'जीमेल': 'gmail',
    'फेसबुक': 'facebook', 'इंस्टाग्राम': 'instagram', 'व्हाट्सएप': 'whatsapp',
    'व्हाट्सऐप': 'whatsapp', 'वॉट्सऐप': 'whatsapp', 'अमेजन': 'amazon', 'अमेजॉन': 'amazon',
    'फ्लिपकार्ट': 'flipkart', 'नेटफ्लिक्स': 'netflix', 'विकिपीडिया': 'wikipedia',
    'ट्विटर': 'twitter', 'लिंक्डइन': 'linkedin', 'गिटहब': 'github'
  };

  // Sites you can search inside: "search <engine> for <query>".
  const SEARCH_ENGINES = {
    google:     { label: 'Google',     url: 'https://www.google.com/search?q=' },
    youtube:    { label: 'YouTube',    url: 'https://www.youtube.com/results?search_query=' },
    amazon:     { label: 'Amazon',     url: 'https://www.amazon.in/s?k=' },
    flipkart:   { label: 'Flipkart',   url: 'https://www.flipkart.com/search?q=' },
    wikipedia:  { label: 'Wikipedia',  url: 'https://en.wikipedia.org/w/index.php?search=' },
    github:     { label: 'GitHub',     url: 'https://github.com/search?q=' },
    bing:       { label: 'Bing',       url: 'https://www.bing.com/search?q=' },
    duckduckgo: { label: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
    maps:       { label: 'Google Maps', url: 'https://www.google.com/maps/search/' },
    reddit:     { label: 'Reddit',     url: 'https://www.reddit.com/search/?q=' }
  };

  // ---------------------------------------------------------------------------
  // 2. Small helpers
  // ---------------------------------------------------------------------------
  const NUMBER_WORDS = {
    zero: 0, one: 1, won: 1, a: 1, an: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4,
    five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
    thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
    nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90
  };
  const ORDINALS = {
    first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7,
    eighth: 8, ninth: 9, tenth: 10, last: -1
  };

  /** "3", "three", "third", "3rd" → 3.  "last" → -1.  Unknown → NaN. */
  function toNumber(word) {
    if (word === undefined || word === null) return NaN;
    const w = String(word).toLowerCase().trim();
    if (/^-?\d+$/.test(w)) return parseInt(w, 10);
    const ord = w.match(/^(\d+)(st|nd|rd|th)$/);
    if (ord) return parseInt(ord[1], 10);
    if (Object.prototype.hasOwnProperty.call(ORDINALS, w)) return ORDINALS[w];
    if (Object.prototype.hasOwnProperty.call(NUMBER_WORDS, w)) return NUMBER_WORDS[w];
    return NaN;
  }

  function capitalize(s) {
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  }

  /** Lowercase, remove punctuation, squash spaces. Used for loose comparisons. */
  function simplify(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Builds a search URL. Returns null if the engine isn't one we know. */
  function buildSearch(query, engineName) {
    const q = String(query || '').trim();
    if (!q) return null;
    let key = String(engineName || 'google').toLowerCase().replace(/[\s.]+/g, '');
    key = key.replace(/(com|in|org)$/, (m) => (SEARCH_ENGINES[key] ? m : ''));
    key = SITE_ALIASES[key] || key;
    const engine = SEARCH_ENGINES[key];
    if (!engine) return null;
    return { url: engine.url + encodeURIComponent(q), query: q, engineLabel: engine.label };
  }

  /**
   * Turns a spoken site name into a URL.
   *   "youtube"          → https://www.youtube.com
   *   "gmail dot com"    → https://gmail.com
   *   "bbc"              → https://bbc.com
   *   "best pizza near me" → Google search (it doesn't look like a website)
   */
  function resolveSite(raw) {
    let s = String(raw || '').toLowerCase().trim().replace(/[!?,।]+$/, '').replace(/\.$/, '');
    s = s.replace(/\s+dot\s+/g, '.').replace(/\s*\.\s*/g, '.');
    s = s.replace(/^(?:the|my)\s+/, '');
    if (!s) return null;

    if (/^https?:\/\//.test(s)) return { url: s, label: s };

    const key = s.replace(/\s+/g, '');
    const lookup = SITE_ALIASES[key] || SITE_ALIASES[s] || key;
    if (SITE_MAP[lookup]) return Object.assign({}, SITE_MAP[lookup]);

    // Looks like a domain already, e.g. "gmail.com", "bbc.co.uk", "example.com/news"
    if (/^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+(\/\S*)?$/u.test(key)) {
      return { url: 'https://' + key, label: key };
    }

    // One to three plain words → guess "<words>.com"
    const words = s.split(/\s+/);
    if (words.length <= 3 && /^[a-z0-9-]+$/.test(key)) {
      return { url: `https://${key}.com`, label: capitalize(s) };
    }

    // Otherwise just search for it.
    const search = buildSearch(raw, 'google');
    return search ? { url: search.url, label: `Google results for ${search.query}` } : null;
  }

  // ---------------------------------------------------------------------------
  // 3. Wake word ("hey buddy") — the speech engine often mishears it, so we
  //    accept a few common variations.
  // ---------------------------------------------------------------------------
  // Ways the speech engine commonly mishears "buddy".
  const BUDDY_VARIANTS = 'buddy|buddie|budy|body|bady|baddy|birdie|bodie|buddhi';
  const WAKE_RE_HI = /^(?:हे|है|हाय|हेलो)\s*(?:बडी|बड्डी|बॉडी|बडडी)[\s,।]*/;

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Removes the wake word from the start of a phrase.
   * With the assistant named "Jarvis", these all count: "hey jarvis …", "ok jarvis …", "jarvis …".
   * Returns { hadWake: true/false, rest: "the command after the wake word" }.
   */
  function stripWakeWord(text, assistantName) {
    const t = String(text || '').trim();
    const name = String(assistantName || 'Buddy').trim().toLowerCase();
    const namePattern = name === 'buddy' ? BUDDY_VARIANTS : escapeRegExp(name).replace(/\s+/g, '\\s*');
    const wakeRe = new RegExp(`^(?:(?:hey|hi|hay|hai|he|a|ok|okay|yo|hello)[\\s,]+)?(?:${namePattern})(?![\\p{L}\\p{N}])[\\s,.!?]*`, 'iu');
    const m = t.match(wakeRe) || (name === 'buddy' ? t.match(WAKE_RE_HI) : null);
    if (m) return { hadWake: true, rest: t.slice(m[0].length).trim() };
    return { hadWake: false, rest: t };
  }

  // ---------------------------------------------------------------------------
  // 4. Hindi support. Common Hindi phrases are rewritten into the English
  //    command they mean, then the normal English rules handle them.
  //    "यूट्यूब खोलो" → "open यूट्यूब" → opens YouTube.
  //    (The nukta dot is stripped first so "पढ़ो" and "पढो" both match.)
  // ---------------------------------------------------------------------------
  const HINDI_RULES = [
    [/^(?:मेरे\s*)?नोट्स?\s*(?:पढो|सुनाओ|दिखाओ)$/, 'read my notes'],
    [/^(?:नोट्स?|नोट्स?\s*साफ|नोट्स?\s*मिटाओ)\s*(?:साफ करो|मिटाओ|डिलीट करो)$/, 'clear notes'],
    [/^(?:नोट|नोट करो|लिखो)[:\s]+(.+)$/, 'take a note $1'],
    [/^(.+?)\s*(?:पर|में)\s*(.+?)\s*(?:सर्च करो|सर्च कीजिए|खोजो|ढूंढो)$/, 'search $1 for $2'],
    [/^(.+?)\s*(?:सर्च करो|सर्च कीजिए|खोजो|ढूंढो)$/, 'search for $1'],
    [/^(.+?)\s*(?:को\s*)?(?:खोलो|खोलें|खोल दो|खोलिए|ओपन करो|ओपन कीजिए)$/, 'open $1'],
    [/(?:सुनना|माइक)\s*बंद/, 'stop listening'],
    [/(?:पढना|बोलना)\s*बंद|^(?:रुको|चुप|बस)$/, 'stop reading'],
    [/नीचे\s*(?:स्क्रॉल|स्क्रोल|जाओ|करो)/, 'scroll down'],
    [/ऊपर\s*(?:स्क्रॉल|स्क्रोल|जाओ|करो)/, 'scroll up'],
    [/^(?:पीछे|वापस)\s*(?:जाओ|चलो)$/, 'go back'],
    [/^आगे\s*(?:जाओ|चलो)$/, 'go forward'],
    [/(?:रिफ्रेश|रीलोड)/, 'reload'],
    [/नया\s*टैब/, 'new tab'],
    [/टैब\s*बंद/, 'close tab'],
    [/अगला\s*टैब/, 'next tab'],
    [/पिछला\s*टैब/, 'previous tab'],
    [/(?:पेज|पन्ना|यह पेज)\s*पढो|^पढो$/, 'read this page'],
    [/^(?:वीडियो |गाना )?(?:चलाओ|प्ले करो)$/, 'play'],
    [/^(.+?)\s*(?:चलाओ|बजाओ|प्ले करो|लगाओ)$/, 'play $1'],   // "डेंजर डेंजर चलाओ" → play on YouTube
    [/^(?:वीडियो |गाना )?(?:रोको|पॉज करो)$/, 'pause'],
    [/आवाज\s*(?:बढाओ|तेज करो)/, 'volume up'],
    [/आवाज\s*(?:कम|धीमी)/, 'volume down'],
    [/^(?:म्यूट|आवाज बंद)/, 'mute'],
    [/(?:समय|टाइम)/, 'what time is it'],
    [/(?:तारीख|डेट)/, 'what is the date'],
    [/(?:मदद|हेल्प)/, 'help'],
    [/^(?:नमस्ते|नमस्कार|हेलो|हैलो)$/, 'hello'],
    [/(?:कैसे हो|कैसी हो|क्या हाल)/, 'how are you'],
    [/(?:धन्यवाद|शुक्रिया|थैंक)/, 'thank you'],
    [/(?:जोक|चुटकुला)/, 'tell me a joke'],
    [/(?:तुम कौन हो|आप कौन हो|तुम्हारा नाम)/, 'who are you'],
    [/(?:बैटरी|स्टेटस)/, 'status report'],
    [/बुकमार्क/, 'bookmark this page']
  ];

  function normalizeHindi(text) {
    if (!/[ऀ-ॿ]/.test(text)) return text; // no Devanagari → nothing to do
    const t = text.normalize('NFD').replace(/़/g, ''); // remove nukta
    for (const [re, replacement] of HINDI_RULES) {
      const m = t.match(re);
      // Build the English command, filling $1, $2 with the matched words.
      if (m) return replacement.replace(/\$(\d)/g, (_, i) => (m[i] || '').trim()).trim();
    }
    return t;
  }

  // ---------------------------------------------------------------------------
  // 5. THE COMMAND TABLE.
  //    Each rule has:
  //      action    – name of the action to run
  //      category  – group shown in the Help section
  //      examples  – phrases shown in Help (and used for "Did you mean…?")
  //      patterns  – regular expressions tested against what you said
  //      params    – optional function turning regex groups into parameters.
  //                  Returning null means "not really a match, keep looking".
  //    Rules are checked from top to bottom, so specific rules go first.
  // ---------------------------------------------------------------------------
  const COMMAND_RULES = [
    // ===== Assistant =====
    {
      action: 'stopListening', category: 'Assistant',
      examples: ['stop listening'],
      patterns: [
        /^(?:stop|turn off|switch off|disable|pause) (?:listening|the mic(?:rophone)?|mic(?:rophone)?)$/i,
        /^(?:go to sleep|goodbye|good bye|bye)(?: buddy)?$/i
      ]
    },
    {
      action: 'stopReading', category: 'Assistant',
      examples: ['stop reading', 'stop'],
      patterns: [/^(?:stop|stop (?:reading|talking|speaking)|be quiet|quiet|silence|shut up|enough|cancel)$/i]
    },
    {
      action: 'help', category: 'Assistant',
      examples: ['help', 'what can you do'],
      patterns: [/^(?:help|help me|what can (?:you|i) (?:do|say)|(?:show|list)(?: me)?(?: all)?(?: the)? commands|commands)$/i]
    },

    // ===== Chat (answered by brain.js) =====
    {
      action: 'greet', category: 'Chat',
      examples: ['hello', 'good morning'],
      patterns: [/^(?:hello|hi|hey|hey there|hello there|yo|namaste|good (?:morning|afternoon|evening|night)|wake up|are you there)$/i]
    },
    {
      action: 'howAreYou', category: 'Chat',
      examples: ['how are you'],
      patterns: [/^(?:how are you(?: doing)?(?: today)?|how's it going|how do you do|what's up|wassup|sup)$/i]
    },
    {
      action: 'whoAreYou', category: 'Chat',
      examples: ['who are you'],
      patterns: [/^(?:who are you|what(?:'s| is) your name|introduce yourself|what are you)$/i]
    },
    {
      action: 'thanks', category: 'Chat',
      examples: ['thank you'],
      patterns: [/^(?:thank you|thanks|thank you so much|thanks a lot|great job|good job|well done|nice work|awesome|perfect)$/i]
    },
    {
      action: 'joke', category: 'Chat',
      examples: ['tell me a joke'],
      patterns: [/^(?:tell me |say |tell )?(?:a |another |one more )?joke$/i, /^make me laugh$/i]
    },
    {
      action: 'status', category: 'Chat',
      examples: ['status report', 'how much battery is left'],
      patterns: [
        /^(?:give me (?:a )?)?(?:system |systems )?status(?: report| check)?$/i,
        /^(?:system|systems) (?:check|report)$/i,
        /^(?:how much )?battery(?: level| status| left| percentage)?(?: is left)?$/i,
        /^how much battery (?:do i have|is left)$/i,
        /^what(?:'s| is) (?:my |the )?battery(?: level)?$/i
      ]
    },

    // ===== Other: time & date =====
    {
      action: 'time', category: 'Other',
      examples: ['what time is it'],
      patterns: [/^(?:what(?:'s| is) the time|what time is it|tell me the time|(?:current )?time)(?: now| right now)?$/i]
    },
    {
      action: 'date', category: 'Other',
      examples: ["what's the date", 'what day is it'],
      patterns: [/^(?:what(?:'s| is) (?:the |today's )?date|what(?:'s| is) today|what day is (?:it|today)|(?:today's )?date|tell me the date)(?: today)?$/i]
    },

    // ===== Notes =====
    {
      action: 'readNotes', category: 'Notes',
      examples: ['read my notes'],
      patterns: [
        /^(?:read|show|list|tell me|open)(?: me)?(?: all)?(?: of)?(?: my| the)? notes$/i,
        /^what are my notes$/i
      ]
    },
    {
      action: 'clearNotes', category: 'Notes',
      examples: ['clear notes'],
      patterns: [/^(?:clear|delete|remove|erase)(?: all)?(?: of)?(?: my| the)? notes$/i]
    },
    {
      action: 'addNote', category: 'Notes',
      examples: ['take a note buy milk', 'remember call mom at 6'],
      patterns: [
        /^(?:take|make|add|save|create|write)(?: a)?(?: new)? note(?: that| saying| to)?[:\s]+(?<text>.+)$/i,
        /^note(?: down)?[:\s]+(?<text>.+)$/i,
        /^remember(?: that)? (?<text>.+)$/i
      ],
      params: (g) => ({ text: g.text.trim() })
    },

    // ===== Other: bookmark =====
    {
      action: 'bookmark', category: 'Other',
      examples: ['bookmark this page'],
      patterns: [
        /^bookmark(?: this| the| current)?(?: page| tab| site| website)?$/i,
        /^(?:add|save)(?: this| the)?(?: page| site)? (?:to|as a|in)(?: my)? bookmarks?$/i
      ]
    },

    // ===== Tabs =====
    {
      action: 'reopenTab', category: 'Tabs',
      examples: ['reopen closed tab'],
      patterns: [/^(?:re-?\s?open|restore|undo close|bring back)(?: the)?(?: last)?(?: closed)? tab$/i]
    },
    {
      action: 'closeOtherTabs', category: 'Tabs',
      examples: ['close other tabs'],
      patterns: [
        /^close (?:all )?(?:the )?other tabs$/i,
        /^close all(?: the)? tabs except (?:this|the current)(?: one| tab)?$/i
      ]
    },
    {
      action: 'closeTab', category: 'Tabs',
      examples: ['close tab'],
      patterns: [/^close(?: this| the| current| this current)?(?: tab| page)?$/i]
    },
    {
      action: 'newTab', category: 'Tabs',
      examples: ['new tab'],
      patterns: [/^(?:open )?(?:a )?(?:new|blank) tab$/i]
    },
    {
      action: 'duplicateTab', category: 'Tabs',
      examples: ['duplicate tab'],
      patterns: [/^(?:duplicate|clone)(?: this| the| current)?(?: tab| page)?$/i]
    },
    {
      action: 'nextTab', category: 'Tabs',
      examples: ['next tab'],
      patterns: [/^(?:(?:go|switch|move) to )?(?:the )?next tab$/i]
    },
    {
      action: 'prevTab', category: 'Tabs',
      examples: ['previous tab'],
      patterns: [/^(?:(?:go|switch|move) to )?(?:the )?previous tab$/i]
    },
    {
      action: 'switchTab', category: 'Tabs',
      examples: ['switch to tab 3', 'go to the first tab', 'last tab'],
      patterns: [
        /^(?:switch|go|change|move|jump) to (?:the )?tab (?:number )?(?<n>\w+)$/i,
        /^(?:switch|go|change|move|jump) to (?:the )?(?<n>\w+) tab$/i,
        /^tab (?:number )?(?<n>\w+)$/i,
        /^(?:the )?(?<n>first|last) tab$/i
      ],
      params: (g) => {
        const n = toNumber(g.n);
        return Number.isNaN(n) || n === 0 ? null : { index: n };
      }
    },

    // ===== Media: seeking (must come before "go back") =====
    {
      action: 'seek', category: 'Media',
      examples: ['skip 10 seconds', 'rewind 30 seconds'],
      patterns: [
        /^(?:skip|fast forward|forward|jump|move)(?: ahead| forward)?(?: by)? (?<n>\w+) (?<unit>seconds?|secs?|minutes?|mins?)(?: ahead| forward)?$/i,
        /^(?<back>rewind|go back|back|skip back(?:wards?)?|jump back)(?: by)? (?<n>\w+) (?<unit>seconds?|secs?|minutes?|mins?)$/i,
        /^(?:skip|fast forward)$/i,
        /^(?<back>rewind)$/i
      ],
      params: (g) => {
        const n = g.n ? toNumber(g.n) : 10;
        if (Number.isNaN(n) || n <= 0) return null;
        const seconds = /^min/i.test(g.unit || '') ? n * 60 : n;
        return { seconds: g.back ? -seconds : seconds };
      }
    },

    // ===== Page =====
    {
      action: 'goBack', category: 'Page',
      examples: ['go back'],
      patterns: [
        /^(?:go |navigate )?back(?: a page| one page| to (?:the )?previous page)?$/i,
        /^previous page$/i
      ]
    },
    {
      action: 'goForward', category: 'Page',
      examples: ['go forward'],
      patterns: [/^(?:go |navigate )?forward(?: a page| one page)?$/i]
    },
    {
      action: 'reload', category: 'Page',
      examples: ['reload', 'refresh'],
      patterns: [/^(?:reload|refresh)(?: the| this)?(?: page| tab| site)?$/i]
    },
    {
      action: 'scrollTop', category: 'Page',
      examples: ['scroll to top'],
      patterns: [
        /^(?:scroll|go|jump|move)(?: up)? to (?:the )?(?:very )?top(?: of (?:the |this )?page)?$/i,
        /^(?:back to )?(?:the )?top of (?:the )?page$/i,
        /^(?:scroll|go) all the way up$/i
      ]
    },
    {
      action: 'scrollBottom', category: 'Page',
      examples: ['scroll to bottom'],
      patterns: [
        /^(?:scroll|go|jump|move)(?: down)? to (?:the )?(?:very )?(?:bottom|end)(?: of (?:the |this )?page)?$/i,
        /^(?:the )?(?:bottom|end) of (?:the )?page$/i,
        /^(?:scroll|go) all the way down$/i
      ]
    },
    {
      action: 'pageDown', category: 'Page',
      examples: ['page down'],
      patterns: [/^page down$/i, /^next screen$/i]
    },
    {
      action: 'pageUp', category: 'Page',
      examples: ['page up'],
      patterns: [/^page up$/i]
    },
    {
      action: 'scrollDown', category: 'Page',
      examples: ['scroll down'],
      patterns: [/^(?:scroll|move|go)(?: the page)? down(?: a bit| a little| more)?$/i, /^down$/i]
    },
    {
      action: 'scrollUp', category: 'Page',
      examples: ['scroll up'],
      patterns: [/^(?:scroll|move|go)(?: the page)? up(?: a bit| a little| more)?$/i, /^up$/i]
    },
    {
      action: 'zoomIn', category: 'Page',
      examples: ['zoom in'],
      patterns: [/^zoom in(?: more)?$/i, /^(?:make (?:it|the page|text|the text) )?(?:bigger|larger)$/i, /^increase(?: the)? zoom$/i]
    },
    {
      action: 'zoomOut', category: 'Page',
      examples: ['zoom out'],
      patterns: [/^zoom out(?: more)?$/i, /^(?:make (?:it|the page|text|the text) )?smaller$/i, /^decrease(?: the)? zoom$/i]
    },
    {
      action: 'resetZoom', category: 'Page',
      examples: ['reset zoom'],
      patterns: [/^(?:reset|normal|default|clear) zoom$/i, /^zoom (?:reset|normal|to 100(?: percent|%)?)$/i, /^actual size$/i]
    },
    {
      action: 'readPage', category: 'Page',
      examples: ['read this page'],
      patterns: [
        /^read(?: this| the| me the| out the| me this)?(?: page| article| text| selection| selected text)?(?: for me| aloud| out loud| to me)?$/i,
        /^read (?:it|this)(?: out| aloud)?(?: for me)?$/i
      ]
    },
    {
      action: 'pageTitle', category: 'Page',
      examples: ['what is this page'],
      patterns: [
        /^what(?:'s| is) (?:this|the|current) (?:page|site|website|tab)(?: about| called)?$/i,
        /^(?:what|which) (?:page|site|website|tab) is this$/i,
        /^(?:page|tab) (?:title|name)$/i,
        /^where am i$/i
      ]
    },

    // ===== Media =====
    {
      action: 'nextVideo', category: 'Media',
      examples: ['next video'],
      patterns: [/^(?:play )?(?:the )?next (?:video|song|track|one)$/i, /^skip (?:this )?(?:video|song|track)$/i]
    },
    {
      action: 'play', category: 'Media',
      examples: ['play', 'resume'],
      patterns: [/^(?:play|resume|continue|unpause|start)(?: the| this)?(?: video| music| audio| song| playback)?(?: again)?$/i]
    },
    {
      action: 'pause', category: 'Media',
      examples: ['pause'],
      patterns: [/^(?:pause|stop|hold)(?: the| this)? (?:video|music|audio|song|playback)$/i, /^pause(?: it)?$/i]
    },
    {
      action: 'unmute', category: 'Media',
      examples: ['unmute'],
      patterns: [/^(?:un-?\s?mute|turn (?:the )?sound (?:back )?on|sound on)(?: the)?(?: video| audio| sound| tab)?$/i]
    },
    {
      action: 'mute', category: 'Media',
      examples: ['mute'],
      patterns: [/^(?:mute|turn (?:the )?sound off|sound off)(?: the)?(?: video| audio| sound| tab)?$/i]
    },
    {
      action: 'volumeUp', category: 'Media',
      examples: ['volume up'],
      patterns: [/^(?:volume up|turn (?:it |the volume )?up|louder|increase(?: the)? volume|raise(?: the)? volume)$/i]
    },
    {
      action: 'volumeDown', category: 'Media',
      examples: ['volume down'],
      patterns: [/^(?:volume down|turn (?:it |the volume )?down|quieter|softer|decrease(?: the)? volume|lower(?: the)? volume)$/i]
    },
    {
      // "play danger danger" → search YouTube and start the first video.
      // (Plain "play" / "play the video" are caught by the 'play' rule above.)
      action: 'playOnYouTube', category: 'Media',
      examples: ['play danger danger', 'play arijit songs on youtube', 'listen to lofi music'],
      patterns: [
        /^play (?<query>.+?)(?: on (?:youtube|you tube))?$/i,
        /^(?:listen to|put on) (?<query>.+?)(?: on (?:youtube|you tube))?$/i
      ],
      params: (g) => {
        const query = g.query.replace(/^(?:the |a )?(?:song|video|music|track)s?\s+/i, '').trim();
        if (!query) return null;
        return { query, url: SEARCH_ENGINES.youtube.url + encodeURIComponent(query) };
      }
    },

    // ===== Interaction (runs inside the web page) =====
    {
      action: 'pressEnter', category: 'Interaction',
      examples: ['press enter'],
      patterns: [/^(?:press|hit|push) (?:the )?(?:enter|return)(?: key)?$/i, /^enter$/i]
    },
    {
      action: 'submit', category: 'Interaction',
      examples: ['submit'],
      patterns: [/^submit(?: (?:the|this) form| it)?$/i, /^send (?:it|the form)$/i]
    },
    {
      action: 'typeIn', category: 'Interaction',
      examples: ['type hello in the search box', 'type rahul in name'],
      patterns: [/^(?:type|write|enter|input|fill in|fill) (?<text>.+) (?:in|into|inside|in to) (?:the )?(?<field>.+?)(?: field| box| input| bar| area)?$/i],
      params: (g, m) => ({
        text: g.text.trim(),
        field: g.field.trim(),
        // The whole phrase after "type", in case no field matches and the
        // word "in" was actually part of what you wanted typed.
        fullText: m.input.replace(/^(?:type|write|enter|input|fill in|fill)\s+/i, '').trim()
      })
    },
    {
      action: 'type', category: 'Interaction',
      examples: ['type hello world'],
      patterns: [/^(?:type|write|enter|input|dictate) (?<text>.+)$/i],
      params: (g) => ({ text: g.text.trim() })
    },
    {
      action: 'click', category: 'Interaction',
      examples: ['click sign in', 'click on images', 'press the subscribe button'],
      patterns: [
        /^(?:click|tap|press|hit|select|choose|push)(?: on)?(?: the)? (?<target>.+?)(?: button| link| tab| icon| option| menu| checkbox)?$/i,
        /^open (?:the )?(?<target>.+?) (?:link|button|menu)$/i
      ],
      params: (g) => ({ target: g.target.trim() })
    },

    // ===== Navigation =====
    {
      action: 'search', category: 'Navigation',
      examples: ['search youtube for lo-fi music', 'search amazon for headphones'],
      patterns: [
        /^search (?:on )?(?<engine>[\p{L}\p{M}\s.]+?) for (?<query>.+)$/iu,
        /^search(?: for)? (?<query>.+) on (?<engine>[\p{L}\p{M}\s.]+)$/iu,
        /^(?<engine>youtube|you tube|amazon|flipkart|wikipedia|github) search(?: for)? (?<query>.+)$/i,
        /^find (?<query>.+) on (?<engine>[\p{L}\p{M}\s.]+)$/iu
      ],
      params: (g) => buildSearch(g.query, g.engine)
    },
    {
      action: 'search', category: 'Navigation',
      examples: ['search for weather today', 'google best laptops'],
      patterns: [/^(?:search for|search google for|google for|search|google|look up|lookup|find)(?: about)? (?<query>.+)$/i],
      params: (g) => buildSearch(g.query, 'google')
    },
    {
      action: 'openSite', category: 'Navigation',
      examples: ['open youtube', 'go to wikipedia', 'open gmail.com'],
      patterns: [/^(?:open|go to|goto|launch|visit|navigate to|take me to|load|start)(?: up)?(?: the)? (?<site>.+?)(?: website| site| web site| page| app| dot com)?$/i],
      params: (g) => resolveSite(g.site)
    },
    {
      // Questions about live things (weather, news, prices…) go straight to Google,
      // because the AI and Wikipedia can't know today's answers.
      action: 'search', category: 'Navigation',
      examples: ['weather in Delhi'],
      patterns: [
        /^(?<query>weather(?: (?:in|at|for|today|tomorrow).*)?)$/i,
        /^(?<query>(?:what|who|where|when|how|which|is|are|will)\b.*\b(?:weather|temperature|rain|news|score|scores|price|prices|rate|stock|today|tonight|tomorrow|latest|live|near me|open now|traffic|showtimes)\b.*)$/i
      ],
      params: (g) => buildSearch(g.query, 'google')
    },
    {
      // Other questions are answered by the brain (on-device AI → Wikipedia → Google).
      action: 'ask', category: 'Chat',
      examples: ['who is APJ Abdul Kalam', 'what is photosynthesis', 'tell me about black holes'],
      patterns: [
        /^(?<q>(?:what|who|where|when|why|how|which|whose)(?:'s|'re| is| are| was| were| do| does| did| to| many| much| can| should| old| far| long| big| tall| would| could)\b.*)$/i,
        /^(?<q>(?:tell me (?:something )?about|explain|define|describe|what do you know about|do you know about|give me (?:some )?(?:info|information) (?:about|on)) .+)$/i
      ],
      params: (g) => ({ question: g.q.trim() })
    }
  ];

  const CATEGORY_ORDER = ['Chat', 'Navigation', 'Tabs', 'Page', 'Interaction', 'Media', 'Notes', 'Other', 'Assistant'];

  // ---------------------------------------------------------------------------
  // 6. Cleaning up the transcript before matching
  // ---------------------------------------------------------------------------
  function cleanTranscript(text) {
    let t = String(text || '').replace(/\s+/g, ' ').trim();
    t = t.replace(/^[\s,.!?।]+|[\s,.!?।]+$/g, ''); // punctuation at the edges
    // Polite / filler words at the start: "please", "can you", "okay now"...
    t = t.replace(/^(?:(?:please|kindly|can you|could you|would you|will you|i want to|i want you to|i'd like to|let's|now|ok|okay|so|and|then)\s+)+/i, '');
    t = t.replace(/\s+please$/i, '');
    return t.trim();
  }

  // ---------------------------------------------------------------------------
  // 7. "Did you mean…?" — finds the example phrase most similar to what you said
  //    using a simple letter-pair similarity score (0 = different, 1 = same).
  // ---------------------------------------------------------------------------
  function letterPairs(s) {
    const t = simplify(s);
    const pairs = new Map();
    for (let i = 0; i < t.length - 1; i++) {
      const p = t.slice(i, i + 2);
      pairs.set(p, (pairs.get(p) || 0) + 1);
    }
    return pairs;
  }

  function similarity(a, b) {
    const pa = letterPairs(a);
    const pb = letterPairs(b);
    let total = 0;
    let shared = 0;
    pa.forEach((count) => { total += count; });
    pb.forEach((count) => { total += count; });
    pa.forEach((count, pair) => { shared += Math.min(count, pb.get(pair) || 0); });
    return total ? (2 * shared) / total : 0;
  }

  function closestSuggestion(text, settings) {
    const candidates = [];
    COMMAND_RULES.forEach((rule) => candidates.push(...rule.examples));
    ((settings && settings.customCommands) || []).forEach((c) => candidates.push(c.phrase));
    let best = null;
    let bestScore = 0;
    for (const c of candidates) {
      const score = similarity(text, c);
      if (score > bestScore) { best = c; bestScore = score; }
    }
    return bestScore >= 0.35 ? best : null;
  }

  // ---------------------------------------------------------------------------
  // 8. The main function
  // ---------------------------------------------------------------------------
  /**
   * parse("Open YouTube please", settings)
   *   → { action: 'openSite', params: {...}, text: 'Open YouTube' }
   * If nothing matches → { action: 'unknown', params: { suggestion }, text }
   */
  function parse(transcript, settings) {
    let text = stripWakeWord(transcript, settings && settings.assistantName).rest;
    text = cleanTranscript(normalizeHindi(cleanTranscript(text)));
    if (!text) return { action: 'none', params: {}, text: '' };

    // 1) Your own custom shortcuts from the Options page ("my mail" → URL)
    const simple = simplify(text);
    for (const custom of (settings && settings.customCommands) || []) {
      const phrase = simplify(custom.phrase);
      if (!phrase) continue;
      const variants = [phrase, `open ${phrase}`, `go to ${phrase}`, `launch ${phrase}`, `take me to ${phrase}`];
      if (variants.includes(simple)) {
        return { action: 'openSite', params: { url: custom.url, label: custom.phrase }, text };
      }
    }

    // 2) The rule table, top to bottom
    for (const rule of COMMAND_RULES) {
      for (const re of rule.patterns) {
        const m = text.match(re);
        if (!m) continue;
        const params = rule.params ? rule.params(m.groups || {}, m) : {};
        if (params === null) continue; // the rule said "not really me"
        return { action: rule.action, params, text };
      }
    }

    // 3) Nothing matched
    return { action: 'unknown', params: { suggestion: closestSuggestion(text, settings) }, text };
  }

  /** Example phrases grouped by category, for the Help section. */
  function getHelpGroups() {
    const groups = new Map(CATEGORY_ORDER.map((c) => [c, []]));
    for (const rule of COMMAND_RULES) {
      if (!groups.has(rule.category)) groups.set(rule.category, []);
      groups.get(rule.category).push(...rule.examples);
    }
    return Array.from(groups, ([category, examples]) => ({ category, examples }))
      .filter((g) => g.examples.length);
  }

  globalThis.VoiceParser = {
    parse,
    stripWakeWord,
    resolveSite,
    buildSearch,
    closestSuggestion,
    getHelpGroups,
    COMMAND_RULES,
    SITE_MAP,
    SEARCH_ENGINES
  };
})();
