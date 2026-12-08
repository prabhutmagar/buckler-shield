const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
$('page').value = params.get('url') || '';

const version = chrome.runtime.getManifest().version;
const info = `Buckler Shield ${version} · ${navigator.userAgent}`;
$('meta').textContent = `Buckler Shield ${version}. Your extension version and browser type are sent with your message.`;

const status = (cls, text) => {
  const s = $('status');
  s.hidden = false;
  s.className = `status ${cls}`;
  s.textContent = text;
};

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!FEEDBACK.formId) { status('err', 'Feedback is not set up yet. Please try again in a later version.'); return; }
  const body = new URLSearchParams({
    [FEEDBACK.entry.type]: $('type').value,
    [FEEDBACK.entry.message]: $('message').value.trim(),
    [FEEDBACK.entry.page]: $('includePage').checked ? $('page').value.trim() : '',
    [FEEDBACK.entry.email]: $('email').value.trim(),
    [FEEDBACK.entry.info]: info,
  });
  $('send').disabled = true;
  $('send').textContent = 'Sending…';
  try {
    // Google Forms doesn't allow reading the response (no-cors), so a network
    // error is the only failure we can detect.
    await fetch(`https://docs.google.com/forms/d/e/${FEEDBACK.formId}/formResponse`, { method: 'POST', mode: 'no-cors', body });
    status('ok', 'Thank you! Your feedback was sent.');
    $('message').value = '';
    $('send').textContent = 'Sent';
  } catch {
    status('err', 'Could not send. Check your internet connection and try again.');
    $('send').disabled = false;
    $('send').textContent = 'Send feedback';
  }
});
