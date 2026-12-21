// Risultati Virtuali - visualizzatore
// Due modi di caricare i dati:
//  1) automatico: aperta dall'estensione, legge l'archivio e si aggiorna da sola
//  2) manuale: "Carica file JSON" (o trascina i file) con gli export dell'estensione

(() => {
  'use strict';

  // sigle usate dal sito -> nome esteso (se una sigla manca viene mostrata cosi' com'e')
  const TEAM = {
    ATA: 'Atalanta', BAR: 'Bari', BOL: 'Bologna', BRE: 'Brescia', CAG: 'Cagliari', COM: 'Como', CRE: 'Cremonese',
    EMP: 'Empoli', FIO: 'Fiorentina', FRO: 'Frosinone', GEN: 'Genoa', INT: 'Inter', JUV: 'Juventus', LAZ: 'Lazio',
    LEC: 'Lecce', MIL: 'Milan', MON: 'Monza', NAP: 'Napoli', PAL: 'Palermo', PAR: 'Parma', PIS: 'Pisa', ROM: 'Roma',
    SAL: 'Salernitana', SAM: 'Sampdoria', SAS: 'Sassuolo', SPE: 'Spezia', TOR: 'Torino', UDI: 'Udinese',
    VEN: 'Venezia', VER: 'Verona',
  };
  const PFX = 'm:';
  const hasExt = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;

  const rows = new Map(); // "PAL_AVV" -> match normalizzato
  const state = { sel: null, q: '', canale: '', giorno: '', open: new Set() };

  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  };
  const teamName = (code) => TEAM[String(code).toUpperCase()] || code;
  const fmt = (n) => (typeof n === 'number' && Number.isFinite(n) ? n.toFixed(2) : n ? String(n) : '–');
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const ts = (m) => {
    const d = (m.data || '').split('/');
    return `${d[2] || ''}${d[1] || ''}${d[0] || ''}${m.ora || ''}${String(m.avv).padStart(8, '0')}`;
  };

  // accetta sia le righe degli export JSON sia i record interni dell'estensione
  function normalize(r) {
    if (!r || typeof r !== 'object' || !r.pal || !r.avv || !r.risultato) return null;
    let casa = r.casa, ospite = r.ospite;
    if ((!casa || !ospite) && r.partita) {
      const p = String(r.partita).split(/\s+-\s+/);
      casa = p[0]; ospite = p.slice(1).join(' - ');
    }
    if (!casa || !ospite) return null;
    const q = r.quote_1x2 || (r.quote && r.quote['1X2']) || {};
    const esiti = r.quote_vincenti || r.esiti || {};
    const sc = String(r.risultato).match(/^(\d+)\s*-\s*(\d+)$/);
    let segno = esiti['1X2'] && esiti['1X2'].esito;
    if (!segno && sc) segno = +sc[1] > +sc[2] ? '1' : +sc[1] < +sc[2] ? '2' : 'X';
    return {
      key: `${r.pal}_${r.avv}`, pal: String(r.pal), avv: String(r.avv),
      data: r.data || '', ora: r.ora || '',
      canale: r.canale && r.canale !== 'Sconosciuto' ? r.canale : '',
      casa: String(casa).trim(), ospite: String(ospite).trim(),
      q1: q['1'] ?? null, qx: q['X'] ?? null, q2: q['2'] ?? null,
      risultato: sc ? `${sc[1]}-${sc[2]}` : String(r.risultato),
      segno: segno || '', esiti,
    };
  }

  function addRows(list) {
    let n = 0;
    for (const r of list) {
      const m = normalize(r);
      if (!m) continue;
      const old = rows.get(m.key);
      // tieni la versione piu' completa (quote 1X2 e canale possono mancare in uno dei due)
      if (old) {
        if (m.q1 === null) { m.q1 = old.q1; m.qx = old.qx; m.q2 = old.q2; }
        if (!m.canale) m.canale = old.canale;
      } else n++;
      rows.set(m.key, m);
    }
    return n;
  }

  // ---------- filtri e raggruppamento ----------
  function filtered() {
    return [...rows.values()].filter((m) => (!state.canale || m.canale === state.canale) && (!state.giorno || m.data === state.giorno));
  }

  function matchups(list) {
    const map = new Map();
    for (const m of list) {
      const k = `${m.casa}|${m.ospite}`;
      if (!map.has(k)) map.set(k, { key: k, casa: m.casa, ospite: m.ospite, n: 0 });
      map.get(k).n++;
    }
    const q = state.q.trim().toLowerCase();
    return [...map.values()]
      .filter((g) => !q || `${g.casa} ${g.ospite} ${teamName(g.casa)} ${teamName(g.ospite)}`.toLowerCase().includes(q))
      .sort((a, b) => teamName(a.casa).localeCompare(teamName(b.casa)) || teamName(a.ospite).localeCompare(teamName(b.ospite)));
  }

  function fillSelect(sel, values, allLabel) {
    const cur = sel.value;
    sel.replaceChildren(new Option(allLabel, ''));
    for (const v of values) sel.add(new Option(v, v));
    sel.value = values.includes(cur) ? cur : '';
  }

  // ---------- disegno ----------
  function renderFilters() {
    const all = [...rows.values()];
    const canali = [...new Set(all.map((m) => m.canale).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it', { numeric: true }));
    const giorni = [...new Set(all.map((m) => m.data).filter(Boolean))].sort((a, b) => b.split('/').reverse().join('').localeCompare(a.split('/').reverse().join('')));
    fillSelect($('canale'), canali, 'Tutti i canali');
    fillSelect($('giorno'), giorni, 'Tutti i giorni');
    state.canale = $('canale').value;
    state.giorno = $('giorno').value;
  }

  function renderList() {
    const list = $('list');
    const groups = matchups(filtered());
    list.replaceChildren();
    if (!groups.length) {
      list.append(el('div', 'empty', rows.size ? 'Nessuna partita con questi filtri' : 'Nessun dato'));
      return;
    }
    for (const g of groups) {
      const b = el('button', 'item' + (g.key === state.sel ? ' sel' : ''));
      const left = el('div');
      left.append(el('div', null, `${teamName(g.casa)} vs ${teamName(g.ospite)}`), el('small', null, `${g.casa} - ${g.ospite}`));
      b.append(left, el('span', 'count', String(g.n)));
      b.addEventListener('click', () => { state.sel = g.key; state.open.clear(); renderList(); renderMain(); });
      list.append(b);
    }
  }

  const segnoCls = (s) => (s === '1' ? 'o1' : s === '2' ? 'o2' : 'ox');

  function tile(k, v, n) {
    const t = el('div', 'tile');
    t.append(el('div', 'k', k), el('div', 'v', v));
    if (n) t.append(el('div', 'n', n));
    return t;
  }

  function renderMain() {
    const main = $('main');
    main.replaceChildren();
    if (!rows.size) {
      const e = el('div', 'empty');
      e.append(
        el('h2', null, 'Nessun risultato da mostrare'),
        el('p', null, hasExt
          ? "L'archivio dell'estensione è vuoto: apri Planetwin, attiva Auto e torna qui. La pagina si aggiorna da sola."
          : 'Premi "Carica file JSON" (o trascina qui i file) e scegli gli export salvati dall\'estensione.')
      );
      main.append(e);
      return;
    }
    const list = state.sel ? filtered().filter((m) => `${m.casa}|${m.ospite}` === state.sel) : [];
    if (!list.length) {
      const e = el('div', 'empty');
      e.append(el('h2', null, 'Scegli una partita'), el('p', null, 'Seleziona un incontro dalla lista a sinistra per vedere tutti i risultati usciti, con PAL, AVV e quote.'));
      main.append(e);
      return;
    }
    list.sort((a, b) => ts(b).localeCompare(ts(a)));
    const { casa, ospite } = list[0];
    const n = list.length;
    const c = { 1: 0, X: 0, 2: 0 };
    const scores = new Map();
    for (const m of list) {
      if (c[m.segno] !== undefined) c[m.segno]++;
      scores.set(m.risultato, (scores.get(m.risultato) || 0) + 1);
    }

    main.append(el('h2', 'title', `${teamName(casa)} vs ${teamName(ospite)}`));
    main.append(el('div', 'sub', `${casa} - ${ospite} · ${n} ${n === 1 ? 'partita' : 'partite'}${state.canale ? ' · ' + state.canale : ''}${state.giorno ? ' · ' + state.giorno : ''}`));

    const tiles = el('div', 'tiles');
    tiles.append(
      tile('Partite', String(n)),
      tile(`1 · vince ${teamName(casa)}`, `${pct(c['1'], n)}%`, `${c['1']} su ${n}`),
      tile('X · pareggio', `${pct(c.X, n)}%`, `${c.X} su ${n}`),
      tile(`2 · vince ${teamName(ospite)}`, `${pct(c['2'], n)}%`, `${c['2']} su ${n}`)
    );
    main.append(tiles);

    const bar = el('div', 'bar');
    for (const [k, cls] of [['1', 'c1'], ['X', 'cx'], ['2', 'c2']]) {
      const i = el('i');
      i.style.width = `${(c[k] / n) * 100}%`;
      i.style.background = `var(--${cls})`;
      i.title = `${k}: ${c[k]}`;
      bar.append(i);
    }
    main.append(bar);

    main.append(el('h3', null, 'Risultati usciti'));
    const chips = el('div', 'scores');
    for (const [s, k] of [...scores.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
      const chip = el('div', 'chip');
      chip.append(el('b', null, s), el('span', null, `${k} ${k === 1 ? 'volta' : 'volte'} · ${pct(k, n)}%`));
      chips.append(chip);
    }
    main.append(chips);

    main.append(el('h3', null, 'Tutte le partite (clicca una riga per le quote vincenti)'));
    const wrap = el('div', 'tablewrap');
    const table = el('table');
    const thead = el('thead');
    const hr = el('tr');
    for (const [h, num] of [['Data', 0], ['Ora', 0], ['Canale', 0], ['PAL', 0], ['AVV', 0], ['Risultato', 0], ['Esito', 0], ['Quota 1', 1], ['Quota X', 1], ['Quota 2', 1], ['Quota vincente', 1]]) {
      hr.append(el('th', num ? 'num' : null, h));
    }
    thead.append(hr);
    const tbody = el('tbody');
    for (const m of list) {
      const tr = el('tr', 'row');
      const e1 = m.esiti['1X2'] || {};
      const qcell = (v, s) => el('td', 'num' + (m.segno === s ? ` win ${segnoCls(s)}` : ''), fmt(v));
      const esito = el('td');
      if (m.segno) esito.append(el('span', `badge ${segnoCls(m.segno)}`, m.segno));
      tr.append(
        el('td', null, m.data), el('td', null, m.ora), el('td', null, m.canale || '–'),
        el('td', null, m.pal), el('td', null, m.avv),
        el('td', 'res', m.risultato), esito,
        qcell(m.q1, '1'), qcell(m.qx, 'X'), qcell(m.q2, '2'),
        el('td', 'num', fmt(e1.quota ?? (m.segno === '1' ? m.q1 : m.segno === 'X' ? m.qx : m.segno === '2' ? m.q2 : null)))
      );
      tr.addEventListener('click', () => {
        if (state.open.has(m.key)) state.open.delete(m.key); else state.open.add(m.key);
        renderMain();
      });
      tbody.append(tr);

      if (state.open.has(m.key)) {
        const dr = el('tr', 'detail');
        const td = el('td');
        td.colSpan = 11;
        const mk = Object.entries(m.esiti);
        if (!mk.length) td.textContent = 'Quote vincenti non disponibili per questa partita.';
        else {
          const grid = el('div', 'markets');
          for (const [mercato, e] of mk) {
            const d = el('div');
            d.append(el('span', 'm', mercato), el('span', null, `${e.esito || '–'} · ${fmt(e.quota)}`));
            grid.append(d);
          }
          td.append(grid);
        }
        dr.append(td);
        tbody.append(dr);
      }
    }
    table.append(thead, tbody);
    wrap.append(table);
    main.append(wrap);
  }

  function renderAll(sourceText) {
    if (sourceText) $('source').textContent = sourceText;
    renderFilters();
    renderList();
    renderMain();
  }

  // ---------- caricamento ----------
  async function loadFiles(files) {
    let added = 0, bad = 0;
    for (const f of files) {
      try {
        const j = JSON.parse(await f.text());
        added += addRows(Array.isArray(j) ? j : Object.values(j));
      } catch (e) {
        bad++;
      }
    }
    renderAll(`${rows.size} risultati caricati (+${added} nuovi${bad ? `, ${bad} file non validi` : ''})`);
  }

  async function loadFromExtension() {
    const all = await chrome.storage.local.get(null);
    const list = [];
    for (const [k, v] of Object.entries(all)) if (k.startsWith(PFX)) list.push(v);
    addRows(list);
    renderAll(`${rows.size} risultati · aggiornamento automatico dall'estensione · ${new Date().toTimeString().slice(0, 5)}`);
  }

  function init() {
    $('q').addEventListener('input', (e) => { state.q = e.target.value; renderList(); });
    $('canale').addEventListener('change', (e) => { state.canale = e.target.value; renderList(); renderMain(); });
    $('giorno').addEventListener('change', (e) => { state.giorno = e.target.value; renderList(); renderMain(); });
    $('file').addEventListener('change', (e) => { loadFiles([...e.target.files]); e.target.value = ''; });

    const app = $('app');
    app.addEventListener('dragover', (e) => { e.preventDefault(); app.classList.add('drop'); });
    app.addEventListener('dragleave', () => app.classList.remove('drop'));
    app.addEventListener('drop', (e) => {
      e.preventDefault();
      app.classList.remove('drop');
      loadFiles([...e.dataTransfer.files].filter((f) => /\.json$/i.test(f.name)));
    });

    renderAll();
    if (hasExt) {
      loadFromExtension();
      let timer = null;
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !Object.keys(changes).some((k) => k.startsWith(PFX))) return;
        clearTimeout(timer);
        timer = setTimeout(loadFromExtension, 1500);
      });
    }
  }

  // usato solo per le prove: carica righe da codice
  window.__pwLoad = (list) => { addRows(list); renderAll(`${rows.size} risultati (prova)`); };

  init();
})();
