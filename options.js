/**
 * options.js — the Settings page.
 * Settings are kept in chrome.storage.sync, so they follow you to other
 * computers where you're signed in to Chrome. The side panel notices
 * changes immediately.
 */
'use strict';

// Must match DEFAULT_SETTINGS in sidepanel.js
const DEFAULT_SETTINGS = {
  lang: 'en-IN',
  wakeWord: false,
  assistantName: 'Buddy',
  userTitle: '',
  personality: true,
  sounds: true,
  aiBrain: true,
  wikiAnswers: true,
  voiceName: '',
  rate: 1,
  pitch: 1,
  speakReplies: true,
  customCommands: []
};

const $ = (id) => document.getElementById(id);
const els = {
  assistantName: $('assistantName'),
  userTitle: $('userTitle'),
  personality: $('personality'),
  sounds: $('sounds'),
  aiBrain: $('aiBrain'),
  aiStatus: $('aiStatus'),
  aiSetupBtn: $('aiSetupBtn'),
  wikiAnswers: $('wikiAnswers'),
  lang: $('lang'),
  wakeWord: $('wakeWord'),
  speakReplies: $('speakReplies'),
  voiceName: $('voiceName'),
  rate: $('rate'),
  rateValue: $('rateValue'),
  pitch: $('pitch'),
  pitchValue: $('pitchValue'),
  butlerVoiceBtn: $('butlerVoiceBtn'),
  voiceNote: $('voiceNote'),
  testVoiceBtn: $('testVoiceBtn'),
  customList: $('customList'),
  customForm: $('customForm'),
  customPhrase: $('customPhrase'),
  customUrl: $('customUrl'),
  customError: $('customError'),
  micSetupBtn: $('micSetupBtn'),
  shortcutBtn: $('shortcutBtn'),
  toast: $('toast')
};

let settings = Object.assign({}, DEFAULT_SETTINGS);
let toastTimer = null;

// ---------------------------------------------------------------------------
// Load & save
// ---------------------------------------------------------------------------
async function load() {
  try {
    settings = Object.assign({}, DEFAULT_SETTINGS, await chrome.storage.sync.get(DEFAULT_SETTINGS));
    if (!Array.isArray(settings.customCommands)) settings.customCommands = [];
  } catch (err) {
    console.warn('Voice Buddy: could not load settings', err);
  }
  els.assistantName.value = settings.assistantName;
  els.userTitle.value = settings.userTitle;
  els.personality.checked = !!settings.personality;
  els.sounds.checked = !!settings.sounds;
  els.aiBrain.checked = !!settings.aiBrain;
  els.wikiAnswers.checked = !!settings.wikiAnswers;
  refreshAiStatus();
  els.lang.value = settings.lang;
  els.wakeWord.checked = !!settings.wakeWord;
  els.speakReplies.checked = !!settings.speakReplies;
  els.rate.value = settings.rate;
  showRate();
  els.pitch.value = settings.pitch;
  showPitch();
  populateVoices();
  renderCustom();
}

async function save(patch) {
  Object.assign(settings, patch);
  try {
    await chrome.storage.sync.set(patch);
    showToast('Saved');
  } catch (err) {
    showToast('Could not save');
    console.warn('Voice Buddy: could not save settings', err);
  }
}

function showToast(text) {
  els.toast.textContent = text;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 1200);
}

function showRate() {
  els.rateValue.textContent = Number(els.rate.value).toFixed(1) + '×';
}

function showPitch() {
  els.pitchValue.textContent = Number(els.pitch.value).toFixed(2);
}

/**
 * Finds the best "calm British male" voice installed on this computer.
 * Chrome on every desktop has "Google UK English Male". Windows/Mac may also
 * have Microsoft/Apple British male voices if the English (UK) speech pack is installed.
 */
function findButlerVoice() {
  const voices = speechSynthesis.getVoices();
  const FEMALE = /female|hazel|susan|libby|sonia|maisie|kate|serena|stephanie|martha|fiona|moira|karen|zira/i;
  const preferences = [
    (v) => /google uk english male/i.test(v.name),
    (v) => /microsoft (ryan|george|thomas|alfie|oliver|elliot|noah|ethan)/i.test(v.name) && /en-GB/i.test(v.lang),
    (v) => /^(daniel|arthur|oliver)\b/i.test(v.name) && /en-GB/i.test(v.lang), // macOS British male voices
    (v) => /en-GB/i.test(v.lang) && !FEMALE.test(v.name),
    (v) => /\bmale\b/i.test(v.name) && /^en/i.test(v.lang)
  ];
  for (const test of preferences) {
    const match = voices.find(test);
    if (match) return match;
  }
  return null;
}

async function useButlerVoice() {
  const voice = findButlerVoice();
  if (!voice) {
    els.voiceNote.textContent = 'No British male voice found. Install the English (United Kingdom) speech pack in your system settings, then try again.';
    return;
  }
  await save({ voiceName: voice.name, rate: 0.95, pitch: 0.85, speakReplies: true });
  els.voiceName.value = voice.name;
  els.rate.value = 0.95;
  els.pitch.value = 0.85;
  els.speakReplies.checked = true;
  showRate();
  showPitch();
  els.voiceNote.textContent = `Using ${voice.name}.`;
  testVoice();
}

// ---------------------------------------------------------------------------
// Voices
// ---------------------------------------------------------------------------
function populateVoices() {
  if (!('speechSynthesis' in window)) return;
  const voices = speechSynthesis.getVoices()
    .slice()
    .sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name));

  els.voiceName.textContent = '';
  const auto = document.createElement('option');
  auto.value = '';
  auto.textContent = 'Automatic (match language)';
  els.voiceName.append(auto);

  // Show voices for the chosen language family first, then all others.
  const prefix = settings.lang.split('-')[0];
  const preferred = voices.filter((v) => v.lang.startsWith(prefix));
  const others = voices.filter((v) => !v.lang.startsWith(prefix));
  const addGroup = (label, list) => {
    if (!list.length) return;
    const group = document.createElement('optgroup');
    group.label = label;
    list.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v.name;
      opt.textContent = `${v.name} (${v.lang})`;
      group.append(opt);
    });
    els.voiceName.append(group);
  };
  addGroup('Suggested', preferred);
  addGroup('Other voices', others);

  els.voiceName.value = settings.voiceName;
  if (els.voiceName.value !== settings.voiceName) els.voiceName.value = ''; // saved voice no longer exists
}

function testVoice() {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const name = settings.assistantName || 'Voice Buddy';
  const title = settings.userTitle ? `, ${settings.userTitle}` : '';
  const u = new SpeechSynthesisUtterance(`Good day${title}. ${name} is online, and all systems are ready.`);
  const voice = speechSynthesis.getVoices().find((v) => v.name === settings.voiceName);
  if (voice) { u.voice = voice; u.lang = voice.lang; } else { u.lang = settings.lang; }
  u.rate = Number(settings.rate) || 1;
  u.pitch = Number(settings.pitch) || 1;
  speechSynthesis.speak(u);
}

// ---------------------------------------------------------------------------
// Custom commands
// ---------------------------------------------------------------------------
function cleanPhrase(text) {
  return String(text || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
}

function cleanUrl(text) {
  let url = String(text || '').trim();
  if (!url) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = 'https://' + url;
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    return parsed.href;
  } catch (e) {
    return null;
  }
}

function renderCustom() {
  els.customList.textContent = '';
  if (!settings.customCommands.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = 'No custom commands yet.';
    els.customList.append(li);
    return;
  }
  settings.customCommands.forEach((cmd, index) => {
    const li = document.createElement('li');
    const phrase = document.createElement('span');
    phrase.className = 'phrase';
    phrase.textContent = `“${cmd.phrase}”`;
    const url = document.createElement('span');
    url.className = 'url';
    url.textContent = '→ ' + cmd.url;
    url.title = cmd.url;
    const remove = document.createElement('button');
    remove.className = 'danger';
    remove.type = 'button';
    remove.textContent = 'Remove';
    remove.addEventListener('click', () => {
      const list = settings.customCommands.filter((_, i) => i !== index);
      save({ customCommands: list }).then(renderCustom);
    });
    li.append(phrase, url, remove);
    els.customList.append(li);
  });
}

function addCustom(e) {
  e.preventDefault();
  els.customError.textContent = '';
  const phrase = cleanPhrase(els.customPhrase.value);
  const url = cleanUrl(els.customUrl.value);
  if (!phrase) { els.customError.textContent = 'Please type a phrase, e.g. "my mail".'; return; }
  if (!url) { els.customError.textContent = 'Please type a valid web address, e.g. https://mail.google.com'; return; }
  if (settings.customCommands.some((c) => cleanPhrase(c.phrase) === phrase)) {
    els.customError.textContent = 'You already have a command with that phrase.';
    return;
  }
  const list = settings.customCommands.concat([{ phrase, url }]);
  save({ customCommands: list }).then(renderCustom);
  els.customPhrase.value = '';
  els.customUrl.value = '';
  els.customPhrase.focus();
}

// ---------------------------------------------------------------------------
// On-device AI status & download
// ---------------------------------------------------------------------------
const AI_STATUS_TEXT = {
  available: '✅ On-device AI is ready. Questions are answered privately on your computer.',
  downloadable: '⬇ Your Chrome supports on-device AI, but the model is not downloaded yet.',
  downloading: '⏳ The AI model is downloading…',
  unavailable: '❌ This computer cannot run the on-device AI. Wikipedia answers will be used instead.',
  unsupported: '❌ This Chrome version has no built-in AI (needs Chrome 138 or newer). Wikipedia answers will be used instead.'
};

async function refreshAiStatus() {
  const status = await Brain.aiAvailability();
  els.aiStatus.textContent = AI_STATUS_TEXT[status] || `AI status: ${status}`;
  els.aiSetupBtn.classList.toggle('hidden', !(status === 'downloadable' || status === 'downloading'));
}

async function setupAi() {
  // Must run inside a click: Chrome only starts the download after a user gesture.
  els.aiSetupBtn.disabled = true;
  els.aiStatus.textContent = '⏳ Starting download… (the model is large and may take a while)';
  try {
    await Brain.prepareAI(settings, (loaded) => {
      els.aiStatus.textContent = `⏳ Downloading AI model… ${Math.round(loaded * 100)}%`;
    });
    Brain.resetSession(); // the side panel makes its own session
  } catch (err) {
    els.aiStatus.textContent = `Could not set up on-device AI: ${err && err.message ? err.message : err}`;
    els.aiSetupBtn.disabled = false;
    return;
  }
  els.aiSetupBtn.disabled = false;
  refreshAiStatus();
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------
els.assistantName.addEventListener('change', () => {
  const name = els.assistantName.value.replace(/[^\p{L}\p{N}\s'-]/gu, '').replace(/\s+/g, ' ').trim() || 'Buddy';
  els.assistantName.value = name;
  save({ assistantName: name });
});
els.userTitle.addEventListener('change', () => save({ userTitle: els.userTitle.value.trim() }));
els.personality.addEventListener('change', () => save({ personality: els.personality.checked }));
els.sounds.addEventListener('change', () => save({ sounds: els.sounds.checked }));
els.aiBrain.addEventListener('change', () => save({ aiBrain: els.aiBrain.checked }));
els.wikiAnswers.addEventListener('change', () => save({ wikiAnswers: els.wikiAnswers.checked }));
els.aiSetupBtn.addEventListener('click', setupAi);
els.lang.addEventListener('change', () => {
  save({ lang: els.lang.value });
  populateVoices();
});
els.wakeWord.addEventListener('change', () => save({ wakeWord: els.wakeWord.checked }));
els.speakReplies.addEventListener('change', () => save({ speakReplies: els.speakReplies.checked }));
els.voiceName.addEventListener('change', () => save({ voiceName: els.voiceName.value }));
els.rate.addEventListener('input', showRate);
els.rate.addEventListener('change', () => save({ rate: Number(els.rate.value) }));
els.pitch.addEventListener('input', showPitch);
els.pitch.addEventListener('change', () => save({ pitch: Number(els.pitch.value) }));
els.butlerVoiceBtn.addEventListener('click', useButlerVoice);
els.testVoiceBtn.addEventListener('click', testVoice);
els.customForm.addEventListener('submit', addCustom);
els.micSetupBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') }).catch((err) => console.warn(err));
});
els.shortcutBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }).catch((err) => console.warn(err));
});

if ('speechSynthesis' in window) {
  speechSynthesis.addEventListener('voiceschanged', populateVoices);
}

load();
