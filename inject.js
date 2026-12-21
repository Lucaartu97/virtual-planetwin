// Gira nel contesto della pagina (world: MAIN).
// Ascolta in modo passivo le risposte che il sito riceve gia' di suo dalle API dei virtuali
// e le inoltra a content.js. Non fa nessuna richiesta aggiuntiva.
(() => {
  'use strict';
  if (window.__pwTrascrittore) return;
  window.__pwTrascrittore = true;

  const WANTED = /\/api\/sport\/virtual\/(getSportOw|getHResults|getSettledEvt)\b/;

  const forward = (url, json) => {
    try {
      window.postMessage({ __pw: true, url: String(url).split('?')[0], json }, location.origin);
    } catch (e) { /* risposta non clonabile: ignora */ }
  };

  // XMLHttpRequest (usato da Angular)
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      if (WANTED.test(String(url))) {
        this.addEventListener('load', () => {
          try {
            const body = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
            if (body) forward(url, body);
          } catch (e) { /* non JSON */ }
        });
      }
    } catch (e) { /* ignora */ }
    return origOpen.apply(this, arguments);
  };

  // fetch (per sicurezza, se il sito cambiasse)
  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = async function (input) {
      const res = await origFetch.apply(this, arguments);
      try {
        const url = typeof input === 'string' ? input : input && input.url;
        if (url && WANTED.test(url)) res.clone().json().then((j) => forward(url, j)).catch(() => {});
      } catch (e) { /* ignora */ }
      return res;
    };
  }
})();
