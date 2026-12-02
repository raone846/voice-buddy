# Voice Buddy 🎤

A free voice assistant for Chrome. It opens sites, manages tabs, scrolls, clicks, types, controls videos and takes notes when you speak.
It uses only built-in Chrome features: no API keys, no paid services, and no servers of its own.

## Files

| File | What it does |
|---|---|
| `manifest.json` | Tells Chrome about the extension (Manifest V3) |
| `sidepanel.html/.css/.js` | The main screen: mic button, live transcript, replies, history, help |
| `parser.js` | Turns what you said into a command. **All rules are in one table, `COMMAND_RULES`** |
| `brain.js` | Personality (greetings, small talk, jokes, status report) and question answering (on-device AI → Wikipedia) |
| `background.js` | Service worker that runs browser actions (tabs, zoom, bookmarks, notes) |
| `content.js` | Injected into web pages only when needed, to click, type, scroll, read and control media |
| `permission.html/.js` | One-time page that asks for microphone access |
| `options.html/.js` | Settings: language, wake word, voice, speed, custom commands |
| `icons/` | 16, 48 and 128 px PNG icons |

## Install (2 minutes)

1. Open Chrome and go to `chrome://extensions`.
2. Turn on **Developer mode** (top-right switch).
3. Click **Load unpacked** and choose the `voice-buddy` folder (the folder that contains `manifest.json`).
4. A **"Welcome to Voice Buddy"** tab opens. Click **Allow microphone**, then click **Allow** in Chrome's pop-up.
   *(If the tab didn't open, right-click the Voice Buddy icon → Options → "Microphone setup".)*
5. Pin the extension: click the puzzle-piece icon in the toolbar, then the pin next to Voice Buddy.
6. Click the Voice Buddy icon. The side panel opens. Click the big mic button and say **"open YouTube"**.

Keyboard shortcut: **Ctrl+Shift+Space** (Mac: **Cmd+Shift+Space**) opens the panel and turns listening on or off.
If another app already uses that shortcut, change it at `chrome://extensions/shortcuts`.

> **After editing the code:** click the ↻ reload button on the Voice Buddy card in `chrome://extensions`, then close and reopen the side panel. Reload any web page you are testing on.

## Test checklist (10 commands)

Open a normal website first (for example `https://en.wikipedia.org/wiki/India`), then open the side panel and turn on the mic.

| # | Say | You should see/hear |
|---|---|---|
| 1 | "open youtube" | YouTube opens in a new tab · "Opening YouTube" |
| 2 | "search youtube for lofi music" | YouTube results page |
| 3 | "click" + the title of any video on the page | The video is outlined in cyan, then clicked |
| 4 | "pause", then "play", then "skip 10 seconds" | The video pauses, plays, and jumps ahead |
| 5 | "volume down", then "mute", then "unmute" | Volume changes ("Volume 90 percent") |
| 6 | "new tab", then "go to wikipedia", then "scroll down" | Wikipedia opens and scrolls |
| 7 | "read this page", then "stop" | Buddy reads the article and stops when you say stop |
| 8 | "switch to tab 1", then "close other tabs" | Jumps to the first tab, closes the rest (pinned tabs stay) |
| 9 | "take a note buy milk", then "read my notes" | "Noted: buy milk", then the note is read back |
| 10 | "what time is it", then "scrol dwn" (said badly on purpose) | The time is spoken, then "Sorry, I didn't get that. Did you mean: scroll down?" |

More to try: "type hello in the search box" + "press enter" on google.com, "zoom in", "reset zoom", "bookmark this page",
"reopen closed tab", "what is this page", "help", "stop listening". Open `chrome://settings` and say "scroll down" to hear the restricted-page message.

You can also **type** any command in the "Or type a command" box. This helps for testing without a microphone.

### Wake word & Hindi
- Settings → **Wake word mode**: Buddy then acts only on phrases that start with "hey buddy" (for example "hey buddy, scroll down"). Saying just "hey buddy" makes the next phrase work without it.
- Settings → Language → **Hindi (hi-IN)**: common phrases work, such as "यूट्यूब खोलो", "नीचे स्क्रॉल करो", "पेज पढ़ो", "समय क्या है", "आवाज़ बढ़ाओ". English commands keep working too.

## Assistant mode (talk to it like a sci-fi AI)

Open **Settings** and set:
1. **Assistant name**, e.g. "Jarvis", "Friday" or "Nova". This becomes the wake word ("hey Jarvis" or just "Jarvis").
2. **What should it call you**, e.g. "sir" or your name.
3. Turn on **Wake word mode**. The mic can now stay on all day and only reacts when you say its name. After it replies, you have 10 seconds to ask a follow-up without the name.
4. **Brain → On-device AI**: if your Chrome shows "Download AI model", click it once. Chrome downloads Gemini Nano (free, runs offline on your computer). After that, any question gets a spoken answer, and follow-ups like "how old is he?" work because it remembers the conversation.
   If your PC can't run it, questions are answered from Wikipedia instead, and anything else opens a Google search.

Things to say: "hello", "how are you", "who are you", "status report" (battery, tabs, network, time), "tell me a joke", "who is APJ Abdul Kalam", "tell me about black holes", "thank you".

The orb in the side panel glows with your voice volume, turns amber while thinking, and pulses while speaking. The strip at the top shows the clock, battery, network and whether the AI brain is on.

## Troubleshooting

| Problem | Fix |
|---|---|
| "I can't use the microphone yet" | Open Settings → Microphone setup and click Allow. Also check OS settings (Windows: Settings → Privacy → Microphone; macOS: System Settings → Privacy & Security → Microphone). |
| "Speech recognition needs an internet connection" | Chrome's built-in speech recognition runs online. Reconnect and try again. |
| Click/type/scroll doesn't work | It can't run on `chrome://` pages, the Chrome Web Store or the PDF viewer. For `file://` pages, enable "Allow access to file URLs" on the extension's details page. Reload the web page once after installing or updating the extension. |
| Buddy hears its own voice | Use headphones, or turn off spoken replies in Settings. Buddy already ignores the mic while it is speaking, except for "stop". |

## Adding your own command

1. In `parser.js`, add an entry to `COMMAND_RULES`:
   ```js
   {
     action: 'openDownloads', category: 'Other',
     examples: ['show downloads'],
     patterns: [/^show(?: my)? downloads$/i]
   },
   ```
2. In `background.js`, add a `case 'openDownloads':` to `runCommand()` (or, for an action inside the page, add it to `PAGE_ACTIONS` and handle it in `content.js`).
3. Reload the extension. The Help section updates automatically.

For simple "phrase → website" shortcuts you don't need code: use **Settings → Custom commands**.

## Permissions used, and why

| Permission | Why |
|---|---|
| `sidePanel` | The main UI lives in the side panel |
| `tabs` | Open, close, switch and duplicate tabs; read the current page's title and URL |
| `activeTab` | Act on the tab you're looking at |
| `scripting` | Inject `content.js` to click, type, scroll, read and control media |
| `storage` | Save settings, notes and command history |
| `bookmarks` | "bookmark this page" |
| `sessions` | "reopen closed tab" (Chrome's recently-closed list) |
| host `<all_urls>` | Allows click/type/scroll on any website you use it on |

`sessions` is one more than the original list. Chrome only exposes recently closed tabs through that API. If you don't need "reopen closed tab", remove `sessions` from `manifest.json`; the command will then reply that there's nothing to reopen.

## Publishing on the Chrome Web Store (later)

1. **Developer account:** sign up at the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) and pay the **one-time US$5 registration fee**. Turn on 2-step verification on your Google account; it's required.
2. **Package:** zip the *contents* of the `voice-buddy` folder (`manifest.json` must be at the top level of the zip). Bump `"version"` in `manifest.json` every time you upload a new build.
3. **Store listing:** a description, at least one 1280×800 (or 640×400) screenshot, a 440×280 small promo tile, the 128 px icon, a category (e.g. "Accessibility" or "Productivity") and a language.
4. **Privacy tab (important):**
   - **Single purpose:** "Control the browser with voice commands."
   - **Justify each permission** (use the table above). `<all_urls>` and `scripting` get extra review; explain that they're used only to act on the page when you ask.
   - **Data usage:** declare that you handle *user activity / website content* locally, and check the boxes certifying you don't sell data or use it for unrelated purposes.
   - **Privacy policy URL:** required because the extension uses the microphone. Host `PRIVACY_POLICY.md` somewhere public, for example a GitHub Pages site, a public GitHub file or a Google Sites page, and paste the link.
5. **Submit for review.** Reviews usually take a few days. Broad host permissions can make the review take longer.

A sample privacy policy is in [`PRIVACY_POLICY.md`](PRIVACY_POLICY.md). Fill in the date and your contact email before you publish it.
