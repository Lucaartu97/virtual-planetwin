// Planetwin Virtuali - Trascrittore (v2)
//
// Per ogni match salva: PAL, AVV, data e ora, squadre, quote 1X2, risultato e quote vincenti.
// I dati arrivano dalle risposte che la pagina riceve gia' di suo (vedi inject.js):
//   getSportOw     -> prossimi eventi di un canale: squadre, orario, quote 1X2
//   getHResults    -> elenco dello storico: squadre e orario di ogni evento concluso
//   getSettledEvt  -> esiti vincenti (con quota) di un evento, quando si apre la riga nello storico
//
// Modalita' AUTO (pulsante nel pannello): la scheda gira da sola tra i canali (per le quote 1X2)
// e lo "Storico risultati" (per i risultati), aprendo le righe una alla volta.

(() => {
  'use strict';

  const CFG = {
    DISCIPLINA: 'GOLD MATCH',          // voce del menu "Disciplina" nello storico e prefisso dei canali
    SWEEP_MS: 5 * 60 * 1000,           // ogni quanto ripassare tutti i canali (ogni canale mostra ~15 min di eventi)
    REFRESH_MS: 60 * 1000,             // pausa tra una lettura dello storico e la successiva
    CHANNEL_WAIT_MS: [2500, 3500],     // sosta su ogni canale
    ROW_PAUSE_MS: [500, 1000],         // pausa tra una riga dello storico e l'altra
    ROW_TIMEOUT_MS: 5000,              // attesa massima degli esiti di una riga
    MIDNIGHT_GRACE_MIN: 10,            // con Auto attivo: minuti concessi dopo mezzanotte per leggere gli ultimi risultati
  };

  const PFX = 'm:';                    // un record per chiave "m:PAL_AVV" in chrome.storage.local
  const OLD_KEY = 'pw_matches';        // archivio della v1
  const AUTO_FLAG = 'pw_auto';         // sessionStorage: AUTO attivo in questa scheda
  const EXPORT_KEY = 'pw_last_export'; // ultimo giorno (gg/mm/aaaa) gia' esportato in automatico

  let matches = {};
  const dirtyKeys = new Set();
  let auto = false;
  let loopRunning = false;
  let ieriChiuso = '';                 // giorno di cui Auto ha gia' letto gli ultimi risultati dopo mezzanotte
  let exporting = false;

  // ---------- utilita' ----------
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const num = (s) => {
    const n = parseFloat(String(s).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rnd = ([a, b]) => a + Math.random() * (b - a);
  const pad = (n) => String(n).padStart(2, '0');
  const isVirtual = () => location.pathname.includes('/scommesse/virtuali');
  const isStorico = () => location.pathname.includes('/virtuali/storico');
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const keyOf = (pal, avv) => `${pal}_${avv}`;
  const dayStr = (offset = 0) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  };

  async function waitFor(fn, ms, step = 150) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (fn()) return true;
      await sleep(step);
    }
    return !!fn();
  }

  // "2026-12-21 19:45:00" / "2026-12-21T18:59:00" -> { data: "21/12/2026", ora: "19:45" }
  function parseDt(s) {
    const m = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    return m ? { data: `${m[3]}/${m[2]}/${m[1]}`, ora: `${m[4]}:${m[5]}` } : {};
  }

  // ---------- archivio ----------
  function mergeRec(a, b) {
    if (!a) return b;
    if (!b) return a;
    return {
      ...a, ...b,
      quote: { ...(a.quote || {}), ...(b.quote || {}) },
      esiti: { ...(a.esiti || {}), ...(b.esiti || {}) },
      primaVista: a.primaVista || b.primaVista,
    };
  }

  function upsert(pal, avv, patch) {
    if (!pal || !avv) return;
    pal = String(pal); avv = String(avv);
    const key = keyOf(pal, avv);
    const prev = matches[key] || { pal, avv, primaVista: new Date().toISOString() };
    const next = { ...prev };
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === undefined || v === '') continue;
      if (k === 'quote' || k === 'esiti') {
        if (Object.keys(v).length) next[k] = { ...(prev[k] || {}), ...v };
      } else next[k] = v;
    }
    if (!matches[key] || JSON.stringify(next) !== JSON.stringify(prev)) {
      matches[key] = next;
      dirtyKeys.add(key);
    }
  }

  async function flush() {
    if (!dirtyKeys.size) return;
    const keys = [...dirtyKeys];
    dirtyKeys.clear();
    // rileggi i record: un'altra scheda puo' averli aggiornati nel frattempo
    const stored = await chrome.storage.local.get(keys.map((k) => PFX + k));
    const out = {};
    for (const k of keys) {
      if (!matches[k]) continue;
      matches[k] = mergeRec(stored[PFX + k], matches[k]);
      out[PFX + k] = matches[k];
    }
    await chrome.storage.local.set(out);
    render();
  }

  async function loadAll() {
    const all = await chrome.storage.local.get(null);
    const loaded = {};
    for (const [k, v] of Object.entries(all)) if (k.startsWith(PFX)) loaded[k.slice(PFX.length)] = v;
    // migrazione dall'archivio unico della v1
    if (all[OLD_KEY]) {
      const out = {};
      for (const [k, v] of Object.entries(all[OLD_KEY])) {
        loaded[k] = mergeRec(v, loaded[k]);
        out[PFX + k] = loaded[k];
      }
      await chrome.storage.local.set(out);
      await chrome.storage.local.remove(OLD_KEY);
    }
    // cio' che e' arrivato dalla pagina prima del caricamento resta valido
    for (const k of Object.keys(matches)) loaded[k] = mergeRec(loaded[k], matches[k]);
    matches = loaded;
  }

  // ---------- dati dalle risposte della pagina ----------
  function onSportOw(json) {
    for (const list of Object.values(json || {})) {
      if (!Array.isArray(list)) continue;
      for (const ev of list) {
        const sco = Object.values(ev.mapSco || {}).find((s) => s && s.descEsito === '1X2');
        const q = {};
        if (sco && Array.isArray(sco.quote)) {
          for (const o of sco.quote) {
            const v = num(o.qtInDec != null ? o.qtInDec : o.quota / 100);
            if (o.desc && v !== null) q[o.desc] = v;
          }
        }
        upsert(ev.pal, ev.evtId, {
          canale: [ev.sportLbl, ev.chId].filter((x) => x != null && x !== '').join(' '),
          partita: ev.evtNm,
          ...parseDt(ev.evtDt),
          quote: Object.keys(q).length ? { '1X2': q } : {},
        });
      }
    }
  }

  function onHResults(json) {
    if (!Array.isArray(json)) return;
    for (const ev of json) upsert(ev.pal, ev.evtId, { partita: ev.evtNm, ...parseDt(ev.evtDt) });
  }

  function onSettled(url, json) {
    const m = url.match(/getSettledEvt\/\d+\/(\d+)\/(\d+)/);
    if (!m || !json || typeof json !== 'object') return;
    const esiti = {};
    for (const s of Object.values(json)) {
      if (!s || !s.scoDsc) continue;
      const odds = (s.lOdds || []).map((o) => o / 100);
      esiti[s.scoDsc] = {
        esito: (s.lDsc || []).join(' / '),
        quota: odds.length === 1 ? odds[0] : odds.join(' / '),
      };
    }
    saveEsiti(m[1], m[2], esiti);
  }

  function saveEsiti(pal, avv, esiti) {
    if (!Object.keys(esiti).length) return false;
    const re = Object.keys(esiti).find((k) => /risultato esatto/i.test(k));
    upsert(pal, avv, { risultato: re ? esiti[re].esito : '', esiti });
    return true;
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || ev.origin !== location.origin) return;
    const d = ev.data;
    if (!d || d.__pw !== true || typeof d.url !== 'string') return;
    try {
      if (d.url.includes('getSportOw')) onSportOw(d.json);
      else if (d.url.includes('getHResults')) onHResults(d.json);
      else if (d.url.includes('getSettledEvt')) onSettled(d.url, d.json);
    } catch (e) {
      console.warn('[Trascrittore]', e);
    }
  });

  // ---------- storico: lettura dalla pagina (riserva, se la risposta non e' stata intercettata) ----------
  function rowInfo(row) {
    const avv = txt(row.querySelector('.avv')).replace(/\D/g, '');
    const palM = txt(row.querySelector('.info')).match(/Pal\.?\s*(\d+)/i);
    const d = [...row.querySelectorAll('.date > div')].map(txt);
    return { pal: palM ? palM[1] : '', avv, data: d[0] || '', ora: (d[1] || '').slice(0, 5) };
  }

  function saveRowFromDom(row) {
    const info = rowInfo(row);
    const esiti = {};
    row.querySelectorAll('.event-container_element').forEach((el) => {
      const mercato = txt(el.querySelector('.event-container_element_title'));
      if (mercato) esiti[mercato] = { esito: txt(el.querySelector('.value_bold')), quota: num(txt(el.querySelector('.odd'))) };
    });
    if (!info.pal || !info.avv) return false;
    upsert(info.pal, info.avv, { data: info.data, ora: info.ora });
    return saveEsiti(info.pal, info.avv, esiti);
  }

  // ---------- AUTO: navigazione ----------
  function menuLeaf(re) {
    for (const root of ['app-virtual-side-desktop-menu', 'app-virtual-menu']) {
      const el = [...document.querySelectorAll(`${root} *`)].find((e) => e.children.length === 0 && re.test(txt(e)));
      if (el) return el;
    }
    return null;
  }

  function channelLabels() {
    const re = new RegExp(`^${esc(CFG.DISCIPLINA)}\\s*\\d+$`, 'i');
    const seen = new Set();
    for (const root of ['app-virtual-side-desktop-menu', 'app-virtual-menu']) {
      document.querySelectorAll(`${root} *`).forEach((e) => {
        if (e.children.length === 0 && re.test(txt(e))) seen.add(txt(e));
      });
      if (seen.size) break;
    }
    return [...seen];
  }

  async function gotoChannel(label) {
    const el = menuLeaf(new RegExp(`^${esc(label)}$`, 'i'));
    if (!el) return false;
    el.click();
    await sleep(rnd(CFG.CHANNEL_WAIT_MS));
    return true;
  }

  async function sweepChannels() {
    const labels = channelLabels();
    if (!labels.length) return false;
    for (let i = 0; i < labels.length && auto; i++) {
      setStatus(`Quote: canale ${i + 1}/${labels.length}`);
      await gotoChannel(labels[i]);
    }
    await flush();
    return true;
  }

  const selects = () => [...document.querySelectorAll('app-storico app-generic-select')];
  const items = (s) => [...s.querySelectorAll('.dropdownScommesse__item')];

  async function openSelect(s) {
    for (let attempt = 0; attempt < 3; attempt++) {
      for (const sel of ['.arrow i', '.arrow', 'input']) {
        if (items(s).length) return true;
        const el = s.querySelector(sel);
        if (!el) continue;
        el.click();
        await sleep(500);
      }
      if (items(s).length) return true;
      await sleep(800);
    }
    return false;
  }

  async function pick(index, test) {
    const s = selects()[index];
    if (!s || !(await openSelect(s))) return false;
    const it = items(s).find((x) => test(txt(x)));
    if (!it) { // richiudi
      const a = s.querySelector('.arrow i');
      if (a) a.click();
      return false;
    }
    it.click();
    await sleep(1200);
    return true;
  }

  // fasce orarie da leggere adesso: quella corrente (+ la precedente nei primi 10 minuti)
  function fasceNow(labels) {
    const now = new Date();
    const h = now.getHours() + now.getMinutes() / 60;
    const parsed = labels
      .map((label) => {
        const m = label.match(/^(\d{1,2}):(\d{2})\s*\|\s*(\d{1,2}):(\d{2})$/);
        return m ? { label, a: +m[1] + +m[2] / 60, b: +m[3] + +m[4] / 60 } : null;
      })
      .filter(Boolean);
    if (!parsed.length) return [];
    let i = parsed.findIndex((f) => h >= f.a && h < f.b);
    if (i < 0) i = parsed.length - 1;
    const out = [parsed[i].label];
    if (i > 0 && h - parsed[i].a < 10 / 60) out.unshift(parsed[i - 1].label);
    return out;
  }

  async function openStorico() {
    if (isStorico()) { // esci e rientra: cosi' l'elenco viene ricaricato
      const labels = channelLabels();
      if (labels[0]) await gotoChannel(labels[0]);
    }
    const el = menuLeaf(/^storico risultati$/i);
    if (!el) return false;
    el.click();
    return waitFor(() => selects().length >= 3, 8000);
  }

  async function captureRows() {
    const rows = [...document.querySelectorAll('app-storico app-expansion-panel')];
    let nuovi = 0;
    for (let i = 0; i < rows.length && auto && isStorico(); i++) {
      const row = rows[i];
      if (!row.isConnected) break;
      const info = rowInfo(row);
      const key = keyOf(info.pal, info.avv);
      if (!info.pal || !info.avv || (matches[key] && matches[key].risultato)) continue;

      const head = row.querySelector('.accordion-header-content') || row.querySelector('app-accordion-header');
      if (!head) continue;
      setStatus(`Risultati: riga ${i + 1}/${rows.length}`);
      const wasOpen = !!row.querySelector('.event-container_element');
      if (!wasOpen) {
        head.scrollIntoView({ block: 'center' });
        head.click();
      }
      const got = await waitFor(
        () => (matches[key] && matches[key].risultato) || row.querySelector('.event-container_element'),
        CFG.ROW_TIMEOUT_MS
      );
      if (got && !(matches[key] && matches[key].risultato)) {
        await sleep(200);
        saveRowFromDom(row);
      }
      if (matches[key] && matches[key].risultato) nuovi++;
      if (!wasOpen && row.querySelector('.event-container_element')) head.click();
      await sleep(rnd(CFG.ROW_PAUSE_MS));
    }
    await flush();
    return nuovi;
  }

  // legge le righe di un giorno; scegliFasce riceve le etichette delle fasce e dice quali aprire
  async function readDay(dayTest, scegliFasce) {
    if (!(await pick(1, dayTest))) return -1;
    const s = selects()[2];
    if (!s || !(await openSelect(s))) return -1;
    const fasce = scegliFasce(items(s).map(txt).filter((t) => /\d:\d\d\s*\|/.test(t)));
    let nuovi = 0;
    for (const f of fasce) {
      if (!auto) break;
      if (!(await pick(2, (t) => t === f))) continue;
      await sleep(2500); // attesa caricamento elenco
      await waitFor(() => document.querySelector('app-storico app-expansion-panel'), 6000);
      nuovi += await captureRows();
    }
    return nuovi;
  }

  async function captureResults() {
    setStatus('Apro lo storico risultati…');
    if (!(await openStorico())) return setStatus('Storico risultati non trovato nel menu');
    const discRe = new RegExp(`^${esc(CFG.DISCIPLINA)}$`, 'i');
    if (!(await pick(0, (t) => discRe.test(t)))) return setStatus(`Disciplina "${CFG.DISCIPLINA}" non trovata`);

    let nuovi = 0;
    // subito dopo mezzanotte: chiudi prima la giornata di ieri (ultima fascia oraria)
    const now = new Date();
    if (now.getHours() === 0 && now.getMinutes() < CFG.MIDNIGHT_GRACE_MIN + 5) {
      const ieri = dayStr(-1);
      const n = await readDay((t) => t === ieri, (labels) => labels.slice(-1));
      if (n >= 0) { nuovi += n; if (auto) ieriChiuso = ieri; }
    }

    const n = await readDay((t) => /^oggi$/i.test(t), fasceNow);
    if (n < 0) return setStatus('Giorno o fasce orarie non trovati nello storico');
    nuovi += n;
    setStatus(`Storico letto alle ${new Date().toTimeString().slice(0, 5)} (+${nuovi} risultati)`);
  }

  async function autoLoop() {
    if (loopRunning) return;
    loopRunning = true;
    let lastSweep = 0;
    try {
      while (auto) {
        if (!isVirtual()) {
          setStatus('Apri la sezione Virtuali per continuare');
        } else {
          try {
            if (Date.now() - lastSweep > CFG.SWEEP_MS) {
              if (await sweepChannels()) lastSweep = Date.now();
              else setStatus(`Canali "${CFG.DISCIPLINA}" non trovati nel menu`);
            }
            if (auto) await captureResults();
          } catch (e) {
            console.warn('[Trascrittore]', e);
            setStatus('Errore: ' + e.message);
          }
        }
        await flush();
        const t0 = Date.now();
        while (auto && Date.now() - t0 < CFG.REFRESH_MS) await sleep(500);
      }
    } finally {
      loopRunning = false;
      render();
    }
  }

  function setAuto(on) {
    auto = on;
    try { sessionStorage.setItem(AUTO_FLAG, on ? '1' : ''); } catch (e) { /* ignora */ }
    if (on) autoLoop();
    else setStatus('Auto fermato');
    render();
  }

  // ---------- export ----------
  function withResults(day) {
    const ts = (m) => {
      const d = (m.data || '').split('/');
      return `${d[2] || ''}${d[1] || ''}${d[0] || ''}${m.ora || ''}${String(m.avv).padStart(8, '0')}`;
    };
    // prima per canale (Gold Match 1, 2, ... poi quelli senza canale), poi per data e ora
    const ch = (m) => {
      const n = String(m.canale || '').match(/(\d+)\s*$/);
      return n ? +n[1] : 9999;
    };
    return Object.values(matches)
      .filter((m) => m.risultato && (!day || m.data === day))
      .sort((a, b) => ch(a) - ch(b) || ts(a).localeCompare(ts(b)));
  }

  const squadre = (m) => {
    const p = String(m.partita || '').split(/\s+-\s+/);
    return [p[0] || '', p.slice(1).join(' - ')];
  };

  function toRows(day) {
    return withResults(day).map((m) => {
      const [casa, ospite] = squadre(m);
      const q = (m.quote && m.quote['1X2']) || {};
      const vincenti = {};
      for (const [mercato, e] of Object.entries(m.esiti || {})) vincenti[mercato] = { esito: e.esito, quota: e.quota };
      return {
        pal: m.pal, avv: m.avv, data: m.data || '', ora: m.ora || '', canale: m.canale || 'Sconosciuto',
        casa, ospite,
        quote_1x2: { 1: q['1'] ?? null, X: q['X'] ?? null, 2: q['2'] ?? null },
        risultato: m.risultato,
        quote_vincenti: vincenti,
      };
    });
  }

  function toCSV(rows) {
    const mercati = [];
    for (const r of rows) for (const k of Object.keys(r.quote_vincenti)) if (!mercati.includes(k)) mercati.push(k);

    const cell = (v) => {
      if (v === null || v === undefined) v = '';
      if (typeof v === 'number') v = String(v).replace('.', ',');
      v = String(v);
      if (/^\d+\s*-\s*\d+$/.test(v)) v = `="${v}"`; // evita che Excel trasformi "2-1" in una data
      return `"${v.replace(/"/g, '""')}"`;
    };

    const head = ['PAL', 'AVV', 'Data', 'Ora', 'Canale', 'Casa', 'Ospite', 'Quota 1', 'Quota X', 'Quota 2', 'Risultato'];
    for (const mk of mercati) head.push(`${mk} - esito`, `${mk} - quota`);
    const lines = [head.map(cell).join(';')];
    for (const r of rows) {
      const line = [r.pal, r.avv, r.data, r.ora, r.canale, r.casa, r.ospite, r.quote_1x2['1'], r.quote_1x2.X, r.quote_1x2['2'], r.risultato];
      for (const mk of mercati) {
        const e = r.quote_vincenti[mk] || {};
        line.push(e.esito, e.quota);
      }
      lines.push(line.map(cell).join(';'));
    }
    return '\ufeff' + lines.join('\r\n');
  }

  // ---------- export automatico di mezzanotte ----------
  // Appena finita una giornata salva CSV e JSON di quel giorno in <Download>/planetwin_result/.
  // Se a mezzanotte nessuna scheda era aperta, lo fa alla prima apertura successiva.
  async function midnightExport() {
    if (exporting) return;
    const ieri = dayStr(-1);
    const now = new Date();
    // con Auto attivo aspetta che siano stati letti gli ultimi risultati di ieri (al massimo MIDNIGHT_GRACE_MIN)
    if (auto && ieriChiuso !== ieri && now.getHours() === 0 && now.getMinutes() < CFG.MIDNIGHT_GRACE_MIN) return;
    exporting = true;
    try {
      const st = await chrome.storage.local.get(EXPORT_KEY);
      if (st[EXPORT_KEY] === ieri) return;
      await flush();
      const rows = toRows(ieri);
      await chrome.storage.local.set({ [EXPORT_KEY]: ieri }); // prenota subito: evita doppioni da altre schede
      if (!rows.length) return;
      const tag = ieri.split('/').reverse().join('-'); // aaaa-mm-gg
      const send = (name, content, mime) => chrome.runtime.sendMessage({ type: 'pw-download', name, content, mime });
      // un file con tutta la giornata + una coppia di file per ogni canale
      const gruppi = [{ suffix: '', rows }];
      const perCanale = new Map();
      for (const r of rows) {
        if (!perCanale.has(r.canale)) perCanale.set(r.canale, []);
        perCanale.get(r.canale).push(r);
      }
      for (const [canale, rs] of perCanale) gruppi.push({ suffix: '_' + canale.toLowerCase().replace(/\s+/g, '_'), rows: rs });

      let errore = '';
      for (const g of gruppi) {
        const base = `planetwin_${tag}${g.suffix}`;
        const r1 = await send(`${base}.csv`, toCSV(g.rows), 'text/csv;charset=utf-8');
        const r2 = await send(`${base}.json`, JSON.stringify(g.rows, null, 2), 'application/json');
        if (!(r1 && r1.ok && r2 && r2.ok)) errore = (r1 && r1.error) || (r2 && r2.error) || 'errore sconosciuto';
      }
      if (!errore) setStatus(`Export ${ieri} salvato (${rows.length} match, ${perCanale.size} canali)`);
      else {
        await chrome.storage.local.remove(EXPORT_KEY); // riprova al prossimo giro
        setStatus('Export automatico fallito: ' + errore);
      }
    } catch (e) {
      console.warn('[Trascrittore] export', e);
    } finally {
      exporting = false;
    }
  }

  function download(name, content, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  const stamp = () => {
    const d = new Date();
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  };

  // ---------- pannellino in pagina ----------
  let panel, statusEl, countEl, autoBtn, statusMsg = '';

  function setStatus(s) { statusMsg = s; render(); }

  function buildPanel() {
    if (panel || !document.body) return;
    panel = document.createElement('div');
    panel.id = 'pw-trascrittore';
    panel.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483647;background:#111;color:#fff;font:12px/1.4 Arial,sans-serif;border:1px solid #fdb913;border-radius:8px;padding:8px 10px;box-shadow:0 4px 14px rgba(0,0,0,.5);min-width:230px;max-width:300px';
    const btn = 'margin:4px 4px 0 0;padding:4px 8px;border:0;border-radius:4px;cursor:pointer;font:bold 11px Arial;background:#fdb913;color:#111';
    panel.innerHTML = `
      <div style="font-weight:bold;color:#fdb913">Trascrittore Virtuali</div>
      <div data-r="count"></div>
      <div data-r="status" style="color:#9c9;min-height:16px"></div>
      <button data-a="auto" style="${btn}">Auto: OFF</button>
      <button data-a="csv" style="${btn}">CSV</button>
      <button data-a="json" style="${btn}">JSON</button>
      <button data-a="view" style="${btn}">Risultati</button>
      <button data-a="clear" style="${btn};background:#555;color:#fff">Svuota</button>`;
    countEl = panel.querySelector('[data-r=count]');
    statusEl = panel.querySelector('[data-r=status]');
    autoBtn = panel.querySelector('[data-a=auto]');
    panel.addEventListener('click', async (ev) => {
      const a = ev.target.dataset && ev.target.dataset.a;
      if (a === 'auto') setAuto(!auto);
      else if (a === 'view') chrome.runtime.sendMessage({ type: 'pw-open-viewer' });
      else if (a === 'csv') download(`planetwin_virtuali_${stamp()}.csv`, toCSV(toRows()), 'text/csv;charset=utf-8');
      else if (a === 'json') download(`planetwin_virtuali_${stamp()}.json`, JSON.stringify(toRows(), null, 2), 'application/json');
      else if (a === 'clear' && confirm('Cancellare tutti i match trascritti?')) {
        const keys = Object.keys(await chrome.storage.local.get(null)).filter((k) => k.startsWith(PFX));
        matches = {};
        dirtyKeys.clear();
        await chrome.storage.local.remove(keys);
        setStatus('Archivio svuotato');
      }
    });
    document.body.appendChild(panel);
  }

  function render() {
    if (!panel) return;
    panel.style.display = isVirtual() || auto ? '' : 'none';
    let ris = 0, completi = 0;
    for (const m of Object.values(matches)) {
      if (!m.risultato) continue;
      ris++;
      if (m.partita && m.quote && m.quote['1X2']) completi++;
    }
    countEl.textContent = `Risultati: ${ris} · con quote 1X2: ${completi}`;
    statusEl.textContent = statusMsg;
    autoBtn.textContent = auto ? 'Auto: ON' : 'Auto: OFF';
    autoBtn.style.background = auto ? '#3c3' : '#fdb913';
  }

  // ---------- avvio ----------
  async function init() {
    await loadAll();

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      for (const [k, ch] of Object.entries(changes)) {
        if (!k.startsWith(PFX)) continue;
        const key = k.slice(PFX.length);
        if (ch.newValue === undefined) { if (!dirtyKeys.has(key)) delete matches[key]; }
        else matches[key] = dirtyKeys.has(key) ? mergeRec(ch.newValue, matches[key]) : ch.newValue;
      }
      render();
    });

    const start = () => {
      buildPanel();
      render();
      let resume = false;
      try { resume = sessionStorage.getItem(AUTO_FLAG) === '1'; } catch (e) { /* ignora */ }
      if (resume) setTimeout(() => setAuto(true), 4000); // dopo un ricaricamento riparti da solo
    };
    if (document.body && document.readyState !== 'loading') start();
    else document.addEventListener('DOMContentLoaded', start);

    setInterval(() => {
      // righe dello storico aperte a mano: salva comunque (riserva)
      try {
        if (isStorico() && !auto) {
          document.querySelectorAll('app-storico app-expansion-panel').forEach((row) => {
            if (row.querySelector('.event-container_element')) saveRowFromDom(row);
          });
        }
      } catch (e) { /* ignora */ }
      flush();
      render();
    }, 2000);

    setInterval(midnightExport, 20000);
    setTimeout(midnightExport, 8000);
  }

  init();
})();
