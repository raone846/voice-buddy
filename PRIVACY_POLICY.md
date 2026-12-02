# Voice Buddy: Privacy Policy

*Last updated: [DATE]*

Voice Buddy ("the extension") is a free Chrome extension that lets you control your browser with voice commands. This policy explains what information the extension uses and what happens to it.

## Summary
- Voice Buddy has **no servers**. The developer does **not collect, receive, store, sell or share** any of your data.
- Your settings, notes and command history are stored **only in your own Chrome browser**.
- Speech-to-text is done by **Google Chrome's built-in speech recognition** (the Web Speech API), which is covered by Google's privacy policy.

## Microphone and voice
The extension asks for microphone permission so it can hear your commands. It only listens while the microphone button in the Voice Buddy side panel is switched on, and the button visibly animates while it is listening.

Voice Buddy turns speech into text with Chrome's built-in `webkitSpeechRecognition` feature. **In Google Chrome, this feature sends the audio to Google's speech service to convert it to text.** That processing is done by Google, not by Voice Buddy, and is covered by the [Google Privacy Policy](https://policies.google.com/privacy). Voice Buddy never records, saves or uploads audio itself.

## Answering questions
When you ask a question ("who is…", "what is…"):
- If your Chrome supports it, the question is answered by **Chrome's built-in on-device AI** (Gemini Nano). This runs entirely on your computer; the question is not sent anywhere.
- Otherwise, if "Wikipedia answers" is on in Settings, the **topic of your question** (for example "black holes") is sent to **wikipedia.org** to fetch a short summary. Wikipedia's privacy policy applies to that request: https://foundation.wikimedia.org/wiki/Policy:Privacy_policy
- If neither finds an answer, a Google search for your question opens in a new tab.

You can turn both the AI and Wikipedia answers off in Settings.

## Information stored on your device
The following is saved with Chrome's `chrome.storage` and never leaves your browser through Voice Buddy:

| Data | Where | Purpose |
|---|---|---|
| Settings (language, wake word, voice, speech speed, custom commands) | `chrome.storage.sync` | Remembers your preferences. If Chrome Sync is on, Google syncs these settings between your own devices. |
| Notes you dictate ("take a note …") | `chrome.storage.local` | So you can hear them later with "read my notes" |
| The last 20 commands and replies | `chrome.storage.local` | Shown in the History list |

You can delete notes by saying "clear notes", delete history with the **Clear** button, or remove everything by uninstalling the extension.

## Web pages
When you give a command that acts on a page (for example "click sign in", "type hello" or "read this page"), Voice Buddy runs a small script in the current tab to carry out that one action. Page text read aloud is spoken by your computer's text-to-speech voices. Page content is not stored or sent anywhere by Voice Buddy.

## Permissions
- **Microphone:** to hear your voice commands.
- **Tabs / active tab / scripting / all sites:** to open, switch and close tabs and to click, type, scroll and read on the page you are using, only when you ask.
- **Bookmarks:** to add a bookmark when you say "bookmark this page".
- **Sessions:** to reopen a recently closed tab when you ask.
- **Storage:** to save your settings, notes and history on your device.
- **Side panel:** to show the Voice Buddy interface.

## Children
Voice Buddy is not directed at children under 13 and does not knowingly collect any information from anyone.

## Changes
If this policy changes, the new version will be posted at this address with a new "Last updated" date.

## Contact
Questions? Email **[your-contact-email@example.com]**.
