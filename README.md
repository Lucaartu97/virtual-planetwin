# Virtual Planetwin – Trascrittore e Risultati

Due parti nella stessa cartella:

- **Estensione Chrome** (`manifest.json`, `content.js`, `inject.js`, `background.js`): trascrive PAL, AVV, data e ora, squadre, quote 1X2, risultato e quote vincenti dei match virtuali, ed esporta CSV/JSON.
- **Web app "Risultati"** (`viewer.html`, `viewer.js`): scegli un incontro e vedi tutti i risultati usciti con PAL, AVV e quote.

## Estensione

1. Apri `chrome://extensions` e attiva la Modalità sviluppatore.
2. "Carica estensione non pacchettizzata" e scegli questa cartella.
3. Sul sito premi **Auto** nel pannello in basso a sinistra.

## Web app

- Dall'estensione (icona nella barra o pulsante **Risultati**): legge l'archivio in automatico.
- Pubblicata (es. Vercel) o aperta come file: usa **Carica file JSON** con gli export dell'estensione.

`vercel.json` serve `viewer.html` come pagina iniziale; non serve alcuna build.
