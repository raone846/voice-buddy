/**
 * permission.js — asks Chrome for microphone access.
 *
 * Why a separate page? A side panel can't always show Chrome's "Allow
 * microphone?" pop-up. A normal tab can. Once you allow it here, the
 * permission belongs to the whole extension, so the side panel can listen too.
 */
'use strict';

const allowBtn = document.getElementById('allowBtn');
const statusEl = document.getElementById('status');

function showStatus(kind, html) {
  statusEl.className = 'status ' + kind;
  statusEl.innerHTML = html; // only our own fixed text is used here
}

const BLOCKED_HELP =
  '<strong>The microphone is blocked.</strong> To fix it:<br>' +
  '1. Click the icon on the left of the address bar (it looks like a slider or a lock).<br>' +
  '2. Set <strong>Microphone</strong> to <strong>Allow</strong>, then click the button again.<br>' +
  'Or open <code>chrome://settings/content/microphone</code> and remove Voice Buddy from the "Not allowed" list.<br>' +
  'Also check that your computer lets Chrome use the microphone (Windows: Settings → Privacy → Microphone; Mac: System Settings → Privacy &amp; Security → Microphone).';

const SUCCESS =
  '<strong>✅ Microphone allowed!</strong> You can close this tab now. ' +
  'Click the Voice Buddy icon in the toolbar, then click the big mic button and say “open YouTube”.';

async function requestMic() {
  allowBtn.disabled = true;
  showStatus('info', 'Waiting for you to click <strong>Allow</strong> in Chrome\'s pop-up…');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // We only needed the permission, so turn the mic straight back off.
    stream.getTracks().forEach((track) => track.stop());
    showStatus('ok', SUCCESS);
    allowBtn.textContent = '✓ Microphone allowed';
    try { await chrome.storage.local.set({ micGranted: true }); } catch (e) { /* not important */ }
  } catch (err) {
    allowBtn.disabled = false;
    if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) {
      showStatus('bad', BLOCKED_HELP);
    } else if (err && (err.name === 'NotFoundError' || err.name === 'OverconstrainedError')) {
      showStatus('bad', '<strong>No microphone found.</strong> Plug in a microphone or headset, then click the button again.');
    } else if (err && err.name === 'NotReadableError') {
      showStatus('bad', '<strong>The microphone is busy.</strong> Another app may be using it. Close that app and try again.');
    } else {
      showStatus('bad', 'Something went wrong: ' + String((err && err.name) || 'unknown error').replace(/[<>&]/g, '') + '. Please try again.');
    }
  }
}

allowBtn.addEventListener('click', requestMic);

// If permission was already given earlier, say so right away.
(async () => {
  try {
    const status = await navigator.permissions.query({ name: 'microphone' });
    if (status.state === 'granted') {
      showStatus('ok', SUCCESS);
      allowBtn.textContent = '✓ Microphone allowed';
      allowBtn.disabled = true;
    } else if (status.state === 'denied') {
      showStatus('bad', BLOCKED_HELP);
    }
    status.onchange = () => {
      if (status.state === 'granted') {
        showStatus('ok', SUCCESS);
        allowBtn.textContent = '✓ Microphone allowed';
        allowBtn.disabled = true;
      }
    };
  } catch (e) {
    // Permission query not supported: the button still works.
  }
})();
