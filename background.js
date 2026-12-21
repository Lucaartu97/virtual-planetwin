// Service worker: salva i file dell'export automatico.
// Chrome permette alle estensioni di scrivere solo dentro la cartella Download:
// i file finiscono in  <Download>/planetwin_result/  (collegata con un link alla cartella sul Desktop).

const SUBFOLDER = 'planetwin_result';

function toDataUrl(content, mime) {
  const bytes = new TextEncoder().encode(content);
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  return `data:${mime};base64,${btoa(bin)}`;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'pw-download') return;
  chrome.downloads.download(
    {
      url: toDataUrl(msg.content, msg.mime),
      filename: `${SUBFOLDER}/${String(msg.name).replace(/[^\w.\-]/g, '_')}`,
      conflictAction: 'overwrite',
      saveAs: false,
    },
    (id) => sendResponse({ ok: id !== undefined, error: chrome.runtime.lastError && chrome.runtime.lastError.message })
  );
  return true; // risposta asincrona
});

// Pagina "Risultati": si apre dall'icona dell'estensione o dal pulsante nel pannello
function openViewer() {
  chrome.tabs.create({ url: chrome.runtime.getURL('viewer.html') });
}
chrome.action.onClicked.addListener(openViewer);
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'pw-open-viewer') openViewer();
});
