# Gerarchia del sito e del repository

[README](../README.md) · [Sviluppo](sviluppo.md)

Il primo livello separa **sezioni del sito**, **risorse e dati** e **strumenti
di manutenzione**. Dentro una sezione si separano pagine, logica comune e
componenti specifici. Sul branch `NAS`, Nginx serve le pagine e un backend
Node/SQLite gestisce accesso, contenuti e diretta. Il branch `main` e la sua
pubblicazione GitHub Pages restano separati.

## Albero e responsabilità

```text
/
├── index.html                      Home pubblica
├── messa.html                      Pagina pubblica della Messa
├── manifest.webmanifest            Installazione della home
├── area-riservata/                 Accesso e gestione del sito
│   ├── index.html                 Login e dashboard
│   ├── documenti.html             Gestione e pubblicazione dei PDF
│   ├── canzoniere.html           Gestione Canzoniere per admin e capi con branca di servizio
│   ├── foto.html                  Link degli album Synology Photos mostrati in Foto (solo amministratore)
│   ├── persone.html               Account e reset password (amministratore)
│   ├── soci.html                  Libro soci, censimenti, percorsi e macro
│   └── assemblea/                 Strumenti e applicazione assemblea
│       ├── index.html             Presentazione per pubblico e proiettore
│       ├── regia.html             Dashboard della diretta
│       ├── setup.html             Editor dei contenuti e nuovo anno
│       ├── guida.html             Guida illustrata
│       ├── dati.js                Contenuti modificabili dal setup
│       ├── manifest.webmanifest   Installazione della presentazione
│       ├── core/                  Motore, live, PDF, regia, setup e stili
│       └── slides/                Componenti dei singoli tipi di slide
│           ├── landscape/         Renderer e CSS orizzontali
│           └── portrait/          Renderer e CSS verticali
├── assemblea/                     Sezione pubblica dell'assemblea
│   └── index.html                 Schede dei documenti dell'assemblea per tipo
├── documenti/                     Archivio pubblico di tutti i documenti
│   └── index.html                 Ricerca per anno e testo
├── canzoniere/                    Canzoniere pubblico
│   ├── index.html                 Ricerca e filtri per canzoni
│   └── canzone.html               Scheda pubblica selezionata tramite slug
├── foto/                          Foto pubbliche (solo link agli album Synology Photos)
│   └── index.html                 Album per cartelle o per data, con ricerca semplice
├── peg/                           Progetto Educativo di Gruppo
│   ├── index.html                 Ingresso che rimanda all'edizione corrente
│   └── edizioni/
│       └── 2026-2028.html          Testo dell'edizione, con URL stabile nel tempo
├── assets/                        Risorse condivise dal sito
│   ├── css/                       Tema, home, PEG e gestione documenti
│   ├── js/                        Logica delle pagine, calendari, documenti, soci, Canzoniere e Foto
│   │   └── shared/                Accesso e stato assemblea usati da più sezioni
│   ├── img/                       Loghi, icone, QR, texture e foto di gruppo
│   ├── peg/                       Fotografie del progetto educativo
│   └── fonts/                     Font locali e relative licenze
├── config/
│   └── site.js                    Modalita' NAS e URL API della stessa origine
├── calendars/                     Dati pubblici dei calendari
│   ├── sources.json               Feed da sincronizzare
│   └── events.json                Snapshot letto dal browser
├── server/                        Backend Node 24, SQLite e immagine Docker
│   ├── official-documents.json     Collegamenti ufficiali iniziali dell'archivio PDF
│   ├── nas.cjs                    Gateway HTTP, sessioni e dispatch delle API
│   ├── members.cjs                Anagrafe e censimenti nel database esistente
│   ├── canzoniere.cjs             Modello SQLite e API pubbliche/admin/capi del Canzoniere
│   ├── photos.cjs                 Album Foto nel database e API pubblica/admin (tabella photo_albums)
│   └── shared-files.cjs           Archivio condiviso OneDrive montato dal NAS
├── deploy/
│   └── synology/                  Container, Nginx e aggiornamento dal branch NAS
├── docs/                          Documentazione tecnica e operativa, audit
├── design-system/                 Specifiche visive, non codice runtime
├── tests/                         Test automatici Node e Python
├── tools/                         Server demo, build e sincronizzatore dei calendari
├── .github/
│   └── prompts/                    Cataloghi e strumenti per lo sviluppo
├── README.md                      Ingresso per chi lavora al repository
└── .gitignore, .dockerignore, .nojekyll  Configurazione Git, build e sito statico
```

Le cartelle obsolete e gli HTML di compatibilita' sono stati rimossi.
`assemblea/` contiene soltanto la pagina dei documenti dell'assemblea;
il PEG esiste soltanto in `peg/`, con il nome minuscolo anche su Windows.
I manifest restano alla radice e nella presentazione che li utilizza.
Soltanto sul NAS Nginx mantiene i vecchi indirizzi con redirect HTTP.
GitHub Pages non applica queste regole: usare i percorsi canonici nelle
sottocartelle.

## Come leggere la gerarchia

**Le pagine sono organizzate per funzione**, non tutte alla radice.
`assemblea/` raccoglie i documenti pubblici dell'assemblea, senza login né
dipendenze dall'area riservata; `peg/` conserva i progetti educativi pubblici per edizione.
`documenti/` è l'archivio pubblico con filtro per anno e ricerca testuale.
La home mostra solo i quattro documenti più recenti per data di pubblicazione.
`area-riservata/` raccoglie login e gestione del sito, con setup, regia e
applicazione delle slide nella sottosezione `area-riservata/assemblea/`.
Il nome `index.html` identifica l'ingresso
di ciascuna sezione, accessibile anche con il solo nome della cartella.

**Il codice specifico resta nella propria sezione.** I componenti delle slide
vivono in `area-riservata/assemblea/slides/`, mentre il motore e gli strumenti che lavorano
su quelle slide sono in `area-riservata/assemblea/core/`. Regia e setup restano insieme
alla presentazione perché condividono `dati.js`, renderer e flusso live.
I servizi realmente usati da più sezioni, come accesso e stato assemblea,
sono invece in `assets/js/shared/`: la home non dipende più dal codice
interno della presentazione.

**Risorse, configurazione e contenuti sono distinti.** `assets/` contiene
stili, script e media; `config/site.js` configura il comportamento pubblico;
`calendars/` contiene dati. Gli URL di snapshot, indice e PDF
non sono cambiati: non si interrompono download già condivisi.
`area-riservata/assemblea/dati.js` resta vicino alle pagine che lo
caricano. Sul NAS e' un valore persistente SQLite servito dallo stesso URL;
la copia nel repository inizializza il database soltanto al primo avvio.
PDF caricati e metadati sono nel database e sono serviti agli URL
`documents/index.json` e `documents/pdf/…`; il repository non li contiene.
Un database nuovo riceve al primo avvio i collegamenti ufficiali definiti in
`server/official-documents.json`. Il seeding avviene una sola volta e non
ripristina voci rimosse da un amministratore.

**Gli strumenti del repository non sono pagine del sito.** Test, guide
tecniche, specifiche visive e automazioni hanno ciascuno la propria cartella.
Con la pubblicazione dalla radice anche i file raggiungibili di queste
cartelle possono essere pubblici: la separazione organizzativa non costituisce
un controllo di accesso. Non inserire segreti o dati riservati in alcuna parte
pubblicata. Sul NAS password e token del tunnel restano in file secret esterni
al repository; il browser usa una sessione HttpOnly senza conservare la password.
Setup e regia mantengono i controlli di accesso già previsti. La presentazione
resta leggibile dal pubblico durante la diretta anche se il suo codice è
raggruppato sotto l'area riservata: il percorso non è un vincolo di sicurezza.
I PDF pubblicati sono nel database del NAS, non nel repository.
`area-riservata/documenti.html` gestisce solo PDF pubblici, conservati con i
loro metadati nel database persistente `site.sqlite`. Le categorie sono
**Pubblico**, **Assemblea**, **L/C**, **E/G**, **R/S** e **Gruppo**: servono a
raggruppare e filtrare, non limitano l'accesso. Il filtro iniziale seleziona la
branca dell'utente; “Tutte le categorie” mostra anche le altre branche e Gruppo.
I documenti riservati ai capi stanno nell'Archivio condiviso OneDrive. I vecchi
documenti privati del sito sono stati dismessi: all'avvio il server elimina le
tabelle `private_documents` e `private_documents_legacy`, poi esegue `VACUUM`
per non lasciare copie dei PDF nel file del database.

**Foto.** `foto/` e `area-riservata/foto.html` non contengono né ospitano
fotografie: la pagina pubblica legge da `/api/foto` l'elenco dei link agli album
condivisi di Synology Photos. L'elenco è nella tabella `photo_albums` del
`site.sqlite`, gestita solo dall'amministratore (`server/photos.cjs`): un nuovo
album pubblicato compare subito, senza deploy né cartelle montate. I link non
vanno mai committati; dettagli, API e privacy in [Foto](foto.md).

**Archivio condiviso OneDrive.** Synology Cloud Sync sincronizza in modo
bidirezionale la cartella OneDrive del gruppo sul NAS. Se `NAS_FILES_HOST_DIR`
è impostata, `deploy/synology/compose.yaml` la monta in `/files` nel container
`app` (con il GID `NAS_FILES_GID` del gruppo DSM che ha lettura e scrittura) e
`server/shared-files.cjs` espone `/api/files`: elenco, ricerca per nome,
apertura/download, caricamento fino a 100 MiB, nuove cartelle, spostamenti,
rinomina, sostituzioni ed eliminazione per tutti i capi.
Le righe mostrano nome e metadati; un solo **⋯** apre una barra di icone
senza etichette visibili, con il cestino separato dalle altre azioni.
Documenti pubblici e archivio usano lo stesso componente
`assets/js/shared/document-actions.js`: ogni icona mantiene nome accessibile
e suggerimento al passaggio del mouse. Anche gli strumenti degli elenchi e
dell'assemblea sono a icone; moduli e conferme conservano il testo.
Il menu supporta tastiera (frecce, Home/Fine, Esc e Tab),
si chiude al clic esterno e resta entro lo schermo.
**Elimina** richiede conferma ed elimina file o cartelle vuote; non cancella
mai ricorsivamente. Anche i contenuti nascosti impediscono di eliminare una
cartella. Il nome del file apre il documento, mentre **Scarica**
avvia il download (`download` sul link e `Content-Disposition: attachment`).
**Sposta** permette di scegliere una destinazione nell'archivio per file e
intere cartelle; non permette di spostare la radice o una cartella dentro se
stessa. I percorsi sono
confinati nella cartella montata (anche contro link simbolici); file nascosti,
`@eaDir` e temporanei `~…` non sono mostrati. Se un caricamento, spostamento o rinomina
trova un nome già presente, propone **Sostituisci** (solo file, mai cartelle
o collegamenti), **Mantieni entrambi** oppure **Salta/Annulla**. La copia
aggiunge `_1`, `_2` e così via prima dell'estensione (`verbale_1.pdf`); per
le cartelle aggiunge il numero al nome. Non fonde né sostituisce cartelle.
L'API non sovrascrive senza una scelta esplicita (`conflict=replace`);
`conflict=keep-both` sceglie un nome libero. Lo spostamento usa
`POST /api/files/move` con `{path, destination, conflict?}`; la rinomina usa
`POST /api/files/rename` con `{path, name, conflict?}`.
**Rinomina** preseleziona il nome senza estensione per i file.
Le modifiche
si sincronizzano su OneDrive, ma non cambiano le copie già pubblicate sul sito.
La pagina `area-riservata/documenti.html` mostra la sezione
“Archivio condiviso” solo se l'archivio è configurato e apre la cartella della
branca (`L-C`, `E-G`, `R-S`) quando esiste; “Pubblica copia” precompila il
modulo documenti con un PDF dell'archivio. Se nei documenti pubblici del sito
esiste già un PDF con lo stesso nome file, al suo posto compare solo “Rimuovi
pubblicato” (per chi può eliminare quel documento): toglie la copia dal sito,
mentre il file resta nell'archivio condiviso e su OneDrive.
Queste azioni compaiono solo dopo aver caricato l'indice pubblico: un
caricamento in corso o fallito non viene interpretato come assenza di pubblicazioni.

## Migrazione degli indirizzi

| Vecchio indirizzo                                                            | Nuova destinazione                              |
| ---------------------------------------------------------------------------- | ----------------------------------------------- |
| `area-riservata.html`                                                        | `area-riservata/index.html`                     |
| `gestione-documenti.html`                                                    | `area-riservata/documenti.html`                 |
| `Assemblea-di-Gruppo/`                                                       | `area-riservata/assemblea/`                     |
| `Assemblea-di-Gruppo/regia.html`                                             | `area-riservata/assemblea/regia.html`           |
| `Assemblea-di-Gruppo/setup.html`, `setup.html`                               | `area-riservata/assemblea/setup.html`           |
| `Assemblea-di-Gruppo/guida.html`                                             | `area-riservata/assemblea/guida.html`           |
| `assemblea/setup.html`                                                       | `area-riservata/assemblea/setup.html`           |
| `assemblea/regia.html`                                                       | `area-riservata/assemblea/regia.html`           |
| `assemblea/guida.html`                                                       | `area-riservata/assemblea/guida.html`           |
| `PEG.html`                                                                   | `peg/index.html`, quindi l'edizione corrente    |
| `PEG/PEG2628.html`                                                           | `peg/edizioni/2026-2028.html`                   |
| `PEG/`, `PEG/index.html`                                                     | `peg/index.html`                                |
| `assemblea/manifest.webmanifest`, `Assemblea-di-Gruppo/manifest.webmanifest` | `area-riservata/assemblea/manifest.webmanifest` |

La navigazione interna usa direttamente le destinazioni attuali.
Per tutti i vecchi ingressi della tabella, `deploy/synology/nginx.conf`
definisce redirect HTTP 308 con conservazione dei parametri; il browser
mantiene il frammento. Questi indirizzi non sono piu' disponibili su Pages
o nella preview. `peg/index.html` resta un ingresso funzionale che seleziona
l'edizione corrente, non una copia storica del sito.
`assemblea/index.html` ora mostra i documenti pubblici dell'assemblea, non le
slide. La home continua ad aprire la presentazione durante la diretta, nel
nuovo percorso `area-riservata/assemblea/index.html`.

Quando si pubblica questa migrazione, chiudere e riaprire eventuali schede
di setup e regia già aperte prima del deployment: il vecchio JavaScript
potrebbe conservare in memoria la precedente destinazione dei salvataggi.
Le nuove pagine degli strumenti caricano `config/site.js` con
`nas: true`; le scritture passano dalle API locali.

I percorsi relativi permettono di servire il sito sotto
`/agesci-canicattini1/` su GitHub Pages. Le URL CSS
sono risolte rispetto al foglio di stile; i collegamenti generati dagli
script classici sono invece relativi alla pagina HTML che li esegue.
Per questo uno spostamento richiede di verificare entrambi, non solo i tag
`script` e `link`.

## Regole per le prossime modifiche

1. Aggiungere una nuova pagina nella sezione che la possiede, non alla radice.
2. Tenere un solo sorgente per contenuto o funzione; condividere solo ciò che
   viene davvero usato da più sezioni.
3. Per un nuovo PEG aggiungere una pagina in `peg/edizioni/` e aggiornare
   `peg/index.html`, senza sovrascrivere l'edizione precedente.
4. Per una nuova slide aggiungere i renderer in `area-riservata/assemblea/slides/` e
   registrarli in `area-riservata/assemblea/index.html`, secondo [Sviluppo](sviluppo.md).
5. Aggiornare insieme link, immagini, chiamate dinamiche, manifest,
   configurazione di salvataggio, preview e test quando cambia un percorso.

## Fonti e verifiche

La gerarchia per funzionalità è una scelta progettuale per questo sito, non
una struttura di cartelle obbligatoria imposta da uno standard.
La [documentazione ufficiale di GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)
descrive la pubblicazione statica di HTML, CSS e JavaScript.
La [guida alle sorgenti di pubblicazione](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
conferma che si può continuare a pubblicare dalla radice senza introdurre
compilazione o cambiare le impostazioni Pages.

Comandi di verifica: `node --test --test-concurrency=1 tests/*.test.cjs` per il sito,
`python -m unittest discover -s tests -p test_calendar_sync.py` per il
sincronizzatore e `node tools/nas-dev.cjs` per il backend locale.
I test della struttura controllano risorse, link interni, manifest,
destinazioni dei salvataggi e assenza delle vecchie cartelle. I test Synology
controllano le destinazioni dei redirect nella configurazione Nginx;
il funzionamento HTTP effettivo richiede il collaudo sul NAS.
