const params = new URLSearchParams(location.search);
const target = params.get('u') || '';
let reasons = [];
try { reasons = JSON.parse(params.get('r') || '[]'); } catch {}

let host = '';
try { host = new URL(target).hostname; } catch {}

document.getElementById('url').textContent = target;

// Nepal banking: strict — no "continue" option, and show the real site instead.
const bank = params.get('bank');
const real = params.get('real');
if (bank) {
  document.querySelector('h1').textContent = `Fake ${bank} site blocked`;
  document.getElementById('risk').remove();
  document.getElementById('strictNote').hidden = false;
  if (real) {
    document.getElementById('realBox').hidden = false;
    document.getElementById('bankName').textContent = bank;
    const a = document.getElementById('realLink');
    a.href = `https://${real}/`;
    a.textContent = real;
  }
}
const list = document.getElementById('reasons');
for (const r of reasons) {
  const li = document.createElement('li');
  li.textContent = r;
  list.append(li);
}

document.getElementById('back').onclick = () => {
  // The blocked page replaced the history entry, so going back returns to where you were.
  if (history.length > 1) history.back();
  else chrome.tabs.getCurrent((tab) => chrome.tabs.update(tab.id, { url: 'chrome://newtab/' }));
};

const proceed = async (always) => {
  if (!host || !/^https?:/.test(target)) return;
  await chrome.runtime.sendMessage({ type: 'phishAllow', host, always });
  location.replace(target);
};
document.getElementById('once')?.addEventListener('click', () => proceed(false));
document.getElementById('always')?.addEventListener('click', () => proceed(true));
