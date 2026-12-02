/**
 * sidepanel.js — the main assistant screen.
 *
 * What happens when you speak:
 *   1. webkitSpeechRecognition turns your voice into text (shown live).
 *   2. When a phrase is finished, VoiceParser.parse() (parser.js) turns it into
 *      a command like { action: 'scrollDown' }.
 *   3. Chat and questions are answered by Brain (brain.js). Time, date, help and
 *      stop are handled right here. Everything else is sent to background.js.
 *   4. The reply is shown, spoken out loud (speechSynthesis) and saved to history.
 */
'use strict';

// Must match DEFAULT_SETTINGS in options.js
const DEFAULT_SETTINGS = {
  lang: 'en-IN',          // speech recognition language
  wakeWord: false,        // only act on phrases that start with the assistant's name
  assistantName: 'Buddy', // what you call the assistant ("hey Buddy", "hey Jarvis"…)
  userTitle: '',          // what it calls you ("sir", "boss", your name…)
  personality: true,      // witty greetings and confirmations
  sounds: true,           // little beeps when the mic turns on/off
  aiBrain: true,          // answer questions with Chrome's built-in AI if available
  wikiAnswers: true,      // otherwise answer from Wikipedia
  voiceName: '',          // reply voice ('' = pick one automatically)
  rate: 1,                // reply speaking speed
  pitch: 1,               // reply voice pitch (lower = deeper)
  speakReplies: true,     // speak replies out loud
  customCommands: []      // [{ phrase: 'my mail', url: 'https://mail.google.com' }]
};
const MAX_HISTORY = 20;
const FOLLOW_UP_MS = 10000;   // after an answer, keep listening without the wake word for this long
const ECHO_GUARD_MS = 700;    // ignore what the mic hears right after the assistant stops talking
const STOP_WORDS_RE = /\b(stop|quiet|enough|cancel|shut up)\b|रुको|रोको|बंद|चुप|बस/i;

// Actions answered by the brain's personality (no browser action needed)
const CHAT_ACTIONS = new Set(['greet', 'howAreYou', 'whoAreYou', 'thanks', 'joke']);

const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;

// Everything the panel needs to remember while it's open.
const state = {
  settings: Object.assign({}, DEFAULT_SETTINGS),
  micOn: false,
  recognition: null,
  restartTimes: [],
  isSpeaking: false,
  isThinking: false,
  speechEndedAt: 0,
  speechGen: 0,
  pendingUtterances: 0,
  wakeUntil: 0,
  windowId: null,
  history: [],
  handledToggleAt: 0,
  micPermission: 'unknown',
  greeted: false,
  aiStatus: 'unknown',
  audioCtx: null,
  meter: null              // { stream, analyser, raf, level }
};

const $ = (id) => document.getElementById(id);
const els = {
  body: document.body,
  orbWrap: $('orbWrap'),
  micBtn: $('micBtn'),
  status: $('status'),
  transcript: $('transcript'),
  reply: $('reply'),
  replyHeading: $('replyHeading'),
  sourceLink: $('sourceLink'),
  suggestion: $('suggestion'),
  stopSpeakingBtn: $('stopSpeakingBtn'),
  typedForm: $('typedForm'),
  typedInput: $('typedInput'),
  history: $('history'),
  clearHistoryBtn: $('clearHistoryBtn'),
  helpBox: $('helpBox'),
  helpContent: $('helpContent'),
  micBanner: $('micBanner'),
  micBannerText: $('micBannerText'),
  grantMicBtn: $('grantMicBtn'),
  settingsBtn: $('settingsBtn'),
  shortcutText: $('shortcutText'),
  wakeHint: $('wakeHint'),
  assistantTitle: $('assistantTitle'),
  hudClock: $('hudClock'),
  hudBattery: $('hudBattery'),
  hudNet: $('hudNet'),
  hudAI: $('hudAI')
};

// ===========================================================================
// Start-up
// ===========================================================================
init();

async function init() {
  await loadSettings();
  await loadHistory();
  try {
    const win = await chrome.windows.getCurrent();
    state.windowId = win.id;
  } catch (err) {
    console.warn('Voice Buddy: could not get window id', err);
  }

  applyNames();
  renderHelp();
  renderHistory();
  updateShortcutHint();
  checkMicPermission();
  bindEvents();
  startHud();
  refreshAiStatus();

  if (!SpeechRecognitionCtor) {
    els.micBtn.disabled = true;
    setStatus('Speech recognition unavailable', 'error');
  }

  if ('speechSynthesis' in window) speechSynthesis.getVoices(); // Chrome loads voices lazily

  // Safety net: if Chrome forgets to tell us speech ended, fix our state.
  setInterval(() => {
    if (state.isSpeaking && !speechSynthesis.speaking && !speechSynthesis.pending) setSpeaking(false);
  }, 1000);

  // Was the panel just opened by the keyboard shortcut? Then start listening.
  try {
    const { toggleRequest } = await chrome.storage.session.get('toggleRequest');
    if (isToggleForMe(toggleRequest) && Date.now() - toggleRequest.at < 5000) {
      state.handledToggleAt = toggleRequest.at;
      startListening();
    }
  } catch (err) {
    console.warn('Voice Buddy: could not read session storage', err);
  }
}

function bindEvents() {
  els.micBtn.addEventListener('click', toggleMic);
  els.settingsBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());
  els.grantMicBtn.addEventListener('click', openPermissionPage);
  els.stopSpeakingBtn.addEventListener('click', () => stopSpeaking());
  els.clearHistoryBtn.addEventListener('click', clearHistory);

  // Typed commands go through exactly the same path as spoken ones (no wake word needed).
  els.typedForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = els.typedInput.value.trim();
    if (!text) return;
    els.typedInput.value = '';
    showFinalTranscript(text);
    runText(text, text);
  });

  chrome.storage.onChanged.addListener(onStorageChanged);
  window.addEventListener('online', updateHud);
  window.addEventListener('offline', updateHud);
}

function isToggleForMe(request) {
  return !!request && (request.windowId === null || request.windowId === undefined || request.windowId === state.windowId);
}

function onStorageChanged(changes, area) {
  if (area === 'sync') {
    const old = state.settings;
    loadSettings().then(() => {
      const s = state.settings;
      applyNames();
      renderHelp();
      if (old.assistantName !== s.assistantName || old.userTitle !== s.userTitle || old.personality !== s.personality) {
        Brain.resetSession(); // the AI should use the new name / style
      }
      if (old.aiBrain !== s.aiBrain) refreshAiStatus();
      if (state.micOn && old.lang !== s.lang) restartRecognition();
    });
  }
  if (area === 'session' && changes.toggleRequest) {
    const req = changes.toggleRequest.newValue;
    if (isToggleForMe(req) && req.at > state.handledToggleAt) {
      state.handledToggleAt = req.at;
      toggleMic();
    }
  }
}

// ===========================================================================
// Settings & history storage
// ===========================================================================
async function loadSettings() {
  try {
    const stored = await chrome.storage.sync.get(DEFAULT_SETTINGS);
    state.settings = Object.assign({}, DEFAULT_SETTINGS, stored);
    if (!Array.isArray(state.settings.customCommands)) state.settings.customCommands = [];
    if (!String(state.settings.assistantName || '').trim()) state.settings.assistantName = 'Buddy';
  } catch (err) {
    console.warn('Voice Buddy: could not load settings', err);
  }
}

async function loadHistory() {
  try {
    const { history } = await chrome.storage.local.get('history');
    state.history = Array.isArray(history) ? history.slice(0, MAX_HISTORY) : [];
  } catch (err) {
    state.history = [];
  }
}

function addHistory(entry) {
  state.history.unshift(entry);
  state.history = state.history.slice(0, MAX_HISTORY);
  renderHistory();
  chrome.storage.local.set({ history: state.history }).catch((err) => console.warn('Voice Buddy: could not save history', err));
}

function clearHistory() {
  state.history = [];
  renderHistory();
  chrome.storage.local.set({ history: [] }).catch(() => {});
}

// ===========================================================================
// Microphone permission
// ===========================================================================
async function checkMicPermission() {
  try {
    const status = await navigator.permissions.query({ name: 'microphone' });
    const apply = () => {
      state.micPermission = status.state;
      els.micBanner.classList.toggle('hidden', status.state === 'granted');
      els.micBannerText.textContent = status.state === 'denied'
        ? 'The microphone is blocked. Open the setup page to see how to allow it.'
        : 'I need microphone access to hear you. This only takes a moment.';
    };
    apply();
    status.onchange = apply;
  } catch (err) {
    state.micPermission = 'unknown';
  }
}

function openPermissionPage() {
  chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') }).catch((err) => console.warn(err));
}

// ===========================================================================
// Sounds & voice-level meter (Web Audio API, all local)
// ===========================================================================
function getAudioCtx() {
  if (!state.audioCtx) state.audioCtx = new AudioContext();
  if (state.audioCtx.state === 'suspended') state.audioCtx.resume().catch(() => {});
  return state.audioCtx;
}

/** Short futuristic beeps: 'on' rises, 'off' falls, 'wake' is a single ping. */
function chime(kind) {
  if (!state.settings.sounds) return;
  try {
    const ctx = getAudioCtx();
    const notes = kind === 'on' ? [660, 990] : kind === 'off' ? [990, 560] : [1180];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime + i * 0.09;
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.18);
    });
  } catch (err) { /* sound is optional */ }
}

/** Makes the orb glow with your voice volume while listening. */
async function startLevelMeter() {
  if (state.meter) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    if (!state.micOn) { stream.getTracks().forEach((t) => t.stop()); return; }
    const ctx = getAudioCtx();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    const meter = { stream, analyser, raf: 0, level: 0 };
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / data.length);
      meter.level = meter.level * 0.7 + Math.min(1, rms * 5) * 0.3; // smooth it
      els.orbWrap.style.setProperty('--level', meter.level.toFixed(3));
      meter.raf = requestAnimationFrame(tick);
    };
    state.meter = meter;
    tick();
  } catch (err) {
    // The meter is only decoration; listening still works without it.
  }
}

function stopLevelMeter() {
  const m = state.meter;
  state.meter = null;
  if (m) {
    cancelAnimationFrame(m.raf);
    m.stream.getTracks().forEach((t) => t.stop());
  }
  els.orbWrap.style.setProperty('--level', '0');
}

// ===========================================================================
// HUD strip (clock, battery, network, AI)
// ===========================================================================
let battery = null;

async function startHud() {
  try {
    battery = await navigator.getBattery();
    battery.addEventListener('levelchange', updateHud);
    battery.addEventListener('chargingchange', updateHud);
  } catch (err) {
    battery = null;
  }
  updateHud();
  setInterval(updateHud, 15000);
}

function updateHud() {
  els.hudClock.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (battery) {
    els.hudBattery.textContent = `PWR ${Math.round(battery.level * 100)}%${battery.charging ? '+' : ''}`;
    els.hudBattery.className = battery.level < 0.2 && !battery.charging ? 'warn' : '';
  } else {
    els.hudBattery.textContent = 'PWR --';
  }
  els.hudNet.textContent = navigator.onLine ? 'NET OK' : 'NET OFF';
  els.hudNet.className = navigator.onLine ? '' : 'warn';
  const ai = state.settings.aiBrain ? state.aiStatus : 'off';
  const aiLabel = { available: 'AI ON', downloadable: 'AI SETUP', downloading: 'AI DL', off: 'AI OFF' }[ai] || 'AI WIKI';
  els.hudAI.textContent = aiLabel;
  els.hudAI.className = ai === 'available' ? '' : 'off';
  els.hudAI.title = ai === 'available'
    ? 'Questions are answered by Chrome\'s on-device AI'
    : 'Questions are answered from Wikipedia. See Settings → Brain to enable on-device AI.';
}

async function refreshAiStatus() {
  state.aiStatus = await Brain.aiAvailability();
  updateHud();
}

// ===========================================================================
// Speech recognition (listening)
// ===========================================================================
function toggleMic() {
  if (state.micOn) {
    stopListening();
    chime('off');
    showReply({ ok: true, reply: state.settings.personality ? 'Going quiet. Click me when you need me.' : 'Mic off.' }, { speak: false });
  } else {
    startListening();
  }
}

function startListening() {
  if (state.micOn) return;
  if (!SpeechRecognitionCtor) {
    showReply({ ok: false, reply: 'Sorry, speech recognition is not available in this browser.' });
    return;
  }
  if (state.micPermission === 'prompt' || state.micPermission === 'denied') {
    showReply({ ok: false, reply: "I need microphone access first. I've opened the setup page for you." }, { speak: false });
    openPermissionPage();
    return;
  }
  state.micOn = true;
  state.restartTimes = [];
  updateMicUI();
  startRecognition();
  startLevelMeter();
  chime('on');

  // First activation in this panel: greet the user.
  if (!state.greeted) {
    state.greeted = true;
    const hello = Brain.greeting(state.settings);
    showReply({ ok: true, reply: hello }, { speak: false });
    speak(hello);
  }
}

function stopListening() {
  state.micOn = false;
  const rec = state.recognition;
  state.recognition = null;
  if (rec) {
    try { rec.abort(); } catch (err) { /* already stopped */ }
  }
  stopLevelMeter();
  setInterim('');
  updateMicUI();
}

function startRecognition() {
  const rec = new SpeechRecognitionCtor();
  rec.lang = state.settings.lang;
  rec.continuous = true;      // keep listening after each phrase
  rec.interimResults = true;  // show words while you're still talking
  rec.maxAlternatives = 1;

  rec.onresult = onRecognitionResult;
  rec.onerror = onRecognitionError;
  rec.onend = () => {
    if (state.recognition !== rec) return; // an old instance; ignore
    state.recognition = null;
    if (state.micOn) scheduleRestart();    // Chrome stops after silence: start again
  };

  state.recognition = rec;
  try {
    rec.start();
  } catch (err) {
    console.warn('Voice Buddy: recognition.start failed', err);
    state.recognition = null;
    scheduleRestart();
  }
}

function restartRecognition() {
  const rec = state.recognition;
  state.recognition = null;
  if (rec) {
    try { rec.abort(); } catch (err) { /* ignore */ }
  }
  if (state.micOn) startRecognition();
}

function scheduleRestart() {
  const now = Date.now();
  state.restartTimes = state.restartTimes.filter((t) => now - t < 10000);
  state.restartTimes.push(now);
  if (state.restartTimes.length > 8) {
    stopListening();
    showReply({ ok: false, reply: 'The microphone keeps stopping, so I turned it off. Click the orb to try again.' });
    return;
  }
  setTimeout(() => {
    if (state.micOn && !state.recognition) startRecognition();
  }, 300);
}

function onRecognitionError(event) {
  const error = event.error;
  if (error === 'no-speech' || error === 'aborted') return; // normal; onend restarts us

  if (error === 'not-allowed' || error === 'service-not-allowed') {
    stopListening();
    state.micPermission = 'denied';
    els.micBanner.classList.remove('hidden');
    showReply({ ok: false, reply: "I can't use the microphone yet. I've opened the setup page so you can allow it." }, { speak: false });
    openPermissionPage();
  } else if (error === 'audio-capture') {
    stopListening();
    showReply({ ok: false, reply: 'No microphone was found. Plug one in or check your sound settings, then try again.' }, { speak: false });
  } else if (error === 'network') {
    stopListening();
    showReply({ ok: false, reply: "Speech recognition needs an internet connection (Chrome's built-in speech service runs online). Check your connection and try again." }, { speak: false });
  } else if (error === 'language-not-supported') {
    stopListening();
    showReply({ ok: false, reply: 'That language is not supported for speech recognition. Pick another one in Settings.' }, { speak: false });
  } else {
    console.warn('Voice Buddy: recognition error', error);
  }
}

function onRecognitionResult(event) {
  let interim = '';
  for (let i = event.resultIndex; i < event.results.length; i++) {
    const result = event.results[i];
    const text = result[0].transcript;
    if (result.isFinal) handleFinalTranscript(text);
    else interim += text;
  }
  setInterim(interim);
}

/** Called once for every finished phrase you say. */
function handleFinalTranscript(raw) {
  const text = String(raw || '').trim();
  if (!text) return;
  const now = Date.now();

  // While the assistant is talking, the mic can hear its own voice.
  // So we ignore everything except "stop"-type words.
  if (state.isSpeaking || now - state.speechEndedAt < ECHO_GUARD_MS) {
    if (STOP_WORDS_RE.test(text)) {
      const cmd = VoiceParser.parse(text, state.settings);
      showFinalTranscript(text);
      if (cmd.action === 'stopListening') {
        executeCommand(cmd, text);
      } else {
        stopSpeaking();
        showReply({ ok: true, reply: 'Okay, stopped.' }, { speak: false });
      }
    }
    return;
  }

  // Ignore phrases while a question is still being answered.
  if (state.isThinking) return;

  let commandText = text;
  if (state.settings.wakeWord) {
    const { hadWake, rest } = VoiceParser.stripWakeWord(text, state.settings.assistantName);
    if (!hadWake && now > state.wakeUntil) {
      showFinalTranscript(text, true); // shown crossed out: no wake word
      return;
    }
    state.wakeUntil = 0;
    if (hadWake && !rest) {
      // Just the name: "Jarvis?" → "Yes?" and listen for the next phrase.
      state.wakeUntil = now + FOLLOW_UP_MS;
      chime('wake');
      showFinalTranscript(text);
      showReply({ ok: true, reply: state.settings.personality ? `Yes${Brain.addr(state.settings)}?` : 'Yes?' });
      return;
    }
    commandText = hadWake ? rest : text;
  }

  showFinalTranscript(text);
  runText(commandText, text);
}

// ===========================================================================
// Running commands
// ===========================================================================
function runText(commandText, spokenText) {
  const cmd = VoiceParser.parse(commandText, state.settings);
  executeCommand(cmd, spokenText);
}

async function executeCommand(cmd, spokenText) {
  if (!cmd || cmd.action === 'none') return;
  const s = state.settings;
  const locale = s.lang.startsWith('hi') ? 'en-IN' : s.lang;
  let result;

  if (CHAT_ACTIONS.has(cmd.action)) {
    result = { ok: true, reply: Brain.smallTalk(cmd.action, s), chat: true };
  } else {
    switch (cmd.action) {
      case 'unknown': {
        // A sentence we don't have a rule for: let the brain try, if the on-device AI is ready.
        const words = cmd.text.split(/\s+/).length;
        if (words >= 2 && s.aiBrain && state.aiStatus === 'available') {
          result = await askQuestion(cmd.text, false);
        }
        if (!result) result = { ok: false, reply: Brain.notUnderstood(s), suggestion: cmd.params.suggestion };
        break;
      }

      case 'ask':
        result = await askQuestion(cmd.params.question, true);
        break;

      case 'status':
        result = { ok: true, reply: await Brain.statusReport(s), chat: true };
        break;

      case 'stopListening':
        stopListening();
        chime('off');
        result = { ok: true, reply: s.personality ? `Signing off${Brain.addr(s)}. Call me when you need me.` : 'Okay, I stopped listening.' };
        break;

      case 'stopReading':
        stopSpeaking();
        result = { ok: true, reply: 'Okay, stopped.', silent: true };
        break;

      case 'help':
        els.helpBox.open = true;
        els.helpBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
        result = {
          ok: true,
          reply: 'You can say things like: open YouTube, play a song, scroll down, click sign in, read this page, take a note, or ask me any question. The full list is in the Help section.'
        };
        break;

      case 'time':
        result = { ok: true, reply: `It's ${new Date().toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}` };
        break;

      case 'date':
        result = {
          ok: true,
          reply: `Today is ${new Date().toLocaleDateString(locale, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}`
        };
        break;

      default:
        setStatus('Working…', 'think');
        result = await sendToBackground(cmd);
        updateMicUI();
    }
  }

  respond(result, spokenText || cmd.text);
}

/**
 * Answers a question with the brain. If it can't, and searchFallback is true,
 * opens a Google search instead. Returns null if nothing worked and no fallback.
 */
async function askQuestion(question, searchFallback) {
  setThinking(true);
  let answer = null;
  try {
    answer = await Brain.answer(question, state.settings);
  } catch (err) {
    console.warn('Voice Buddy: brain error', err);
  } finally {
    setThinking(false);
  }
  if (answer) return Object.assign({ chat: true }, answer);
  if (!searchFallback) return null;

  const search = VoiceParser.buildSearch(question, 'google');
  const res = await sendToBackground({ action: 'search', params: search });
  if (!res.ok) return res;
  return { ok: true, reply: `I don't know that one${Brain.addr(state.settings)}, so I searched the web for it.` };
}

async function sendToBackground(cmd) {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'RUN_COMMAND', command: cmd, windowId: state.windowId });
    return res || { ok: false, reply: 'No response from the background service. Try again.' };
  } catch (err) {
    return { ok: false, reply: 'Could not reach the background service: ' + (err && err.message ? err.message : err) };
  }
}

/** Shows, speaks and records the result of a command. */
function respond(result, spokenText) {
  showReply(result, { speak: false });
  addHistory({ text: spokenText, reply: result.reply, ok: !!result.ok, at: Date.now() });

  // Conversation mode: after a reply you can say the next thing without the wake word.
  if (state.settings.wakeWord && state.micOn) state.wakeUntil = Date.now() + FOLLOW_UP_MS;

  if (result.silent) return;
  let toSay = result.reply;
  if (result.ok && !result.chat && !result.readText) {
    const ack = Brain.acknowledge(state.settings);
    if (ack) toSay = `${ack} ${toSay}`;
  }
  if (!result.ok && result.suggestion) toSay += ` Did you mean: ${result.suggestion}?`;
  speak(toSay);

  // "read this page": always read the text, even if spoken replies are off.
  if (result.readText) speak(result.readText, { force: true, queue: true });
}

// ===========================================================================
// Text-to-speech (the assistant talking)
// ===========================================================================
function pickVoice() {
  const voices = speechSynthesis.getVoices();
  if (!voices.length) return null;
  if (state.settings.voiceName) {
    const chosen = voices.find((v) => v.name === state.settings.voiceName);
    if (chosen) return chosen;
  }
  const lang = state.settings.lang;
  return voices.find((v) => v.lang === lang) ||
    voices.find((v) => v.lang.startsWith(lang.split('-')[0])) ||
    null;
}

/** Splits long text into sentence-sized pieces (Chrome can stop on very long ones). */
function splitIntoChunks(text, maxLen) {
  const sentences = String(text).replace(/\s+/g, ' ').match(/[^.!?।\n]+[.!?।]*\s*/g) || [String(text)];
  const chunks = [];
  let current = '';
  for (let sentence of sentences) {
    while (sentence.length > maxLen) {
      let cut = sentence.lastIndexOf(' ', maxLen);
      if (cut < maxLen / 2) cut = maxLen;
      if (current) { chunks.push(current); current = ''; }
      chunks.push(sentence.slice(0, cut));
      sentence = sentence.slice(cut);
    }
    if ((current + sentence).length > maxLen) {
      if (current) chunks.push(current);
      current = sentence;
    } else {
      current += sentence;
    }
  }
  if (current.trim()) chunks.push(current);
  return chunks.map((c) => c.trim()).filter(Boolean);
}

/**
 * Speaks text out loud.
 *   force: speak even if "spoken replies" is turned off in settings
 *   queue: add after what's being said now, instead of interrupting it
 */
function speak(text, options) {
  const { force = false, queue = false } = options || {};
  if (!text || !('speechSynthesis' in window)) return;
  if (!force && !state.settings.speakReplies) return;
  if (!queue) stopSpeaking();

  const gen = state.speechGen;
  const voice = pickVoice();
  const chunks = splitIntoChunks(text, 220);

  const finishOne = () => {
    if (gen !== state.speechGen) return; // this speech was cancelled
    state.pendingUtterances = Math.max(0, state.pendingUtterances - 1);
    if (state.pendingUtterances === 0) setSpeaking(false);
  };

  for (const chunk of chunks) {
    const u = new SpeechSynthesisUtterance(chunk);
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    } else {
      u.lang = state.settings.lang;
    }
    u.rate = Number(state.settings.rate) || 1;
    u.pitch = Number(state.settings.pitch) || 1;
    u.onend = finishOne;
    u.onerror = finishOne;
    state.pendingUtterances++;
    try {
      speechSynthesis.speak(u);
    } catch (err) {
      finishOne();
    }
  }
  if (state.pendingUtterances > 0) setSpeaking(true);
}

/** Stops talking right away. Returns true if it was talking. */
function stopSpeaking() {
  const wasSpeaking = state.isSpeaking;
  state.speechGen++;
  state.pendingUtterances = 0;
  try { speechSynthesis.cancel(); } catch (err) { /* ignore */ }
  setSpeaking(false);
  return wasSpeaking;
}

function setSpeaking(value) {
  if (state.isSpeaking && !value) state.speechEndedAt = Date.now();
  state.isSpeaking = value;
  els.body.classList.toggle('speaking', value);
  els.stopSpeakingBtn.classList.toggle('hidden', !value);
  updateMicUI();
}

function setThinking(value) {
  state.isThinking = value;
  els.body.classList.toggle('thinking', value);
  updateMicUI();
}

// ===========================================================================
// Drawing the screen
// ===========================================================================
function setStatus(text, kind) {
  els.status.textContent = text;
  els.status.className = 'status' + (kind ? ' ' + kind : '');
}

function updateMicUI() {
  const s = state.settings;
  els.body.classList.toggle('listening', state.micOn);
  els.micBtn.setAttribute('aria-pressed', String(state.micOn));
  els.micBtn.setAttribute('aria-label', state.micOn ? 'Stop listening' : 'Start listening');
  if (state.isThinking) setStatus('Thinking…', 'think');
  else if (state.isSpeaking) setStatus('Speaking · say “stop” to interrupt', 'on');
  else if (state.micOn) setStatus(s.wakeWord ? `Online · say “hey ${s.assistantName}”` : 'Online · listening', 'on');
  else setStatus('Standby · click to activate');
}

/** Puts the assistant's chosen name into the header, reply heading and wake hint. */
function applyNames() {
  const s = state.settings;
  const name = s.assistantName || 'Buddy';
  els.assistantTitle.textContent = name.toLowerCase() === 'buddy' ? 'Voice Buddy' : name;
  els.replyHeading.textContent = `${name} says`;
  document.title = els.assistantTitle.textContent;
  els.wakeHint.textContent = `Wake word on: start with “hey ${name}” or just “${name}”`;
  els.wakeHint.classList.toggle('hidden', !s.wakeWord);
  updateMicUI();
  updateHud();
}

async function updateShortcutHint() {
  try {
    const commands = await chrome.commands.getAll();
    const cmd = commands.find((c) => c.name === 'toggle-listening');
    els.shortcutText.textContent = '';
    if (cmd && cmd.shortcut) {
      cmd.shortcut.split('+').forEach((key, i) => {
        if (i) els.shortcutText.append('+');
        const kbd = document.createElement('kbd');
        kbd.textContent = key;
        els.shortcutText.append(kbd);
      });
    } else {
      const link = document.createElement('a');
      link.href = '#';
      link.textContent = 'not set (click to set one)';
      link.addEventListener('click', (e) => {
        e.preventDefault();
        chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }).catch(() => {});
      });
      els.shortcutText.append(link);
    }
  } catch (err) {
    console.warn('Voice Buddy: could not read shortcuts', err);
  }
}

function showFinalTranscript(text, ignored) {
  els.transcript.textContent = '';
  const span = document.createElement('span');
  span.className = ignored ? 'ignored' : 'final';
  span.textContent = text;
  if (ignored) span.title = `Ignored: wake word mode is on. Start with “hey ${state.settings.assistantName}”.`;
  els.transcript.append(span);
}

function setInterim(text) {
  let interimEl = els.transcript.querySelector('.interim');
  if (!text) {
    if (interimEl) interimEl.remove();
    return;
  }
  if (!interimEl) {
    const placeholder = els.transcript.querySelector('.placeholder');
    if (placeholder) placeholder.remove();
    interimEl = document.createElement('span');
    interimEl.className = 'interim';
    els.transcript.append(' ', interimEl);
  }
  interimEl.textContent = text;
}

function showReply(result, options) {
  const { speak: shouldSpeak = true } = options || {};
  els.reply.textContent = result.reply;
  els.reply.className = 'reply ' + (result.ok ? 'ok' : 'bad');

  // Where the answer came from (Wikipedia link or "On-device AI")
  if (result.source) {
    els.sourceLink.textContent = result.url ? `Source: ${result.source} ↗` : `Source: ${result.source}`;
    els.sourceLink.classList.toggle('plain', !result.url);
    if (result.url) els.sourceLink.href = result.url;
    else els.sourceLink.removeAttribute('href');
    els.sourceLink.classList.remove('hidden');
  } else {
    els.sourceLink.classList.add('hidden');
  }

  els.suggestion.textContent = '';
  els.suggestion.classList.add('hidden');
  if (!result.ok && result.suggestion) {
    els.suggestion.append('Did you mean ');
    const chip = document.createElement('button');
    chip.className = 'chip';
    chip.textContent = result.suggestion;
    chip.title = 'Run this command';
    chip.addEventListener('click', () => {
      showFinalTranscript(result.suggestion);
      runText(result.suggestion, result.suggestion);
    });
    els.suggestion.append(chip, '?');
    els.suggestion.classList.remove('hidden');
  }
  if (shouldSpeak) speak(result.reply);
}

function renderHistory() {
  els.history.textContent = '';
  if (!state.history.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'No commands yet.';
    els.history.append(li);
    return;
  }
  for (const item of state.history) {
    const li = document.createElement('li');

    const icon = document.createElement('span');
    icon.className = 'icon ' + (item.ok ? 'ok' : 'bad');
    icon.textContent = item.ok ? '✓' : '✗';

    const body = document.createElement('div');
    const said = document.createElement('div');
    said.className = 'said';
    said.textContent = item.text;
    const answer = document.createElement('div');
    answer.className = 'answer';
    answer.textContent = item.reply && item.reply.length > 140 ? item.reply.slice(0, 137) + '...' : item.reply;
    body.append(said, answer);

    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = new Date(item.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    li.append(icon, body, time);
    els.history.append(li);
  }
}

function renderHelp() {
  els.helpContent.textContent = '';
  const groups = VoiceParser.getHelpGroups();
  const custom = state.settings.customCommands || [];
  if (custom.length) {
    groups.push({ category: 'Your shortcuts', examples: custom.map((c) => `${c.phrase}  →  ${c.url}`) });
  }
  for (const group of groups) {
    const h3 = document.createElement('h3');
    h3.textContent = group.category;
    const ul = document.createElement('ul');
    for (const example of group.examples) {
      const li = document.createElement('li');
      li.textContent = `“${example}”`;
      ul.append(li);
    }
    els.helpContent.append(h3, ul);
  }
  const name = state.settings.assistantName || 'Buddy';
  const note = document.createElement('p');
  note.className = 'note';
  note.textContent = `Tips: speak naturally (“please scroll down a bit” works). Ask any question: answers come from Chrome's on-device AI if available, otherwise Wikipedia, otherwise a Google search. For an always-on assistant, turn on the wake word in Settings and start commands with “hey ${name}”. After it answers, you can ask a follow-up without the wake word. Click, type, scroll and read only work on normal web pages, not chrome:// pages or the Chrome Web Store.`;
  els.helpContent.append(note);
}
