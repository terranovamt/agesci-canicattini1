# Foto

[README](../README.md) · [Struttura del repository](struttura-repository.md)

La pagina pubblica `foto/` raccoglie i link agli album condivisi di **Synology
Photos**. Il sito non ospita, non copia e non serve fotografie: apre soltanto il
link pubblico di ciascun album. L'elenco è dinamico: l'amministratore lo gestisce
dall'area riservata e ogni modifica è visibile subito nella pagina pubblica,
senza deploy e senza montare cartelle del NAS nel container.
La voce **Album foto** nell'area riservata è visibile solo agli amministratori;
i capi possono consultare la pagina pubblica, ma non gestire gli album.

## Aggiungere un album

1. In Synology Photos creare l'album e condividerlo con un link pubblico.
2. Accedere come amministratore e aprire **Area riservata › Album foto**
   (`area-riservata/foto.html`, scorciatoia della dashboard).
3. Premere **Nuovo album**, oppure **Aggiungi link** su una bozza già presente.
4. Incollare il link e compilare titolo, branca, date e numero di foto. Date e
   numero di foto sono facoltativi, ma alimentano ricerca, filtri e raggruppamento.
5. Lasciare attivo **Visibile nella pagina pubblica** e salvare.

Dalla stessa pagina l'amministratore può nascondere o ripubblicare un album,
modificarlo ed eliminarlo. L'eliminazione rimuove solo la voce dal sito: l'album
su Synology Photos non viene toccato. Un album senza link resta una bozza e non
compare mai nella pagina pubblica; un link già usato da un altro album è rifiutato.

## Pagina pubblica

- **Per cartelle** raggruppa gli album per branca (L/C, E/G, R/S, Gruppo, Altro),
  dal più recente; **Per data** li raggruppa per mese di inizio, con «Senza data» in fondo.
- La ricerca unisce i termini con AND su titolo e nomi della branca (per esempio
  «lupetti», «rover»). Riconosce le date: `2025`, `luglio 2025`, `27 luglio`,
  `dic`, `2025-07`, `07/2025`, `18/07/2025`. Più termini di data si fondono in un
  solo vincolo di anno, mese e giorno; un album con intervallo di date corrisponde
  se il giorno cercato cade in uno dei suoi giorni.
- I filtri Branca, Anno e Mese si combinano con la ricerca. Lo stato è nell'URL
  (`q`, `branca`, `anno`, `mese`, `vista=data`), quindi una ricerca si può condividere.
- La pagina legge `/api/foto` a ogni apertura, con `Cache-Control: no-store`.

## Dati e privacy

Il repository è pubblico, perciò **nessun link reale è nel codice**: gli album
vivono nella tabella `photo_albums(id, data, revision)` di `site.sqlite`, sul NAS.
Il primo avvio inserisce una sola volta 11 bozze (titolo, branca, date e numero di
foto delle cartelle `Photos/Scout/Canicattini1`, senza link); il flag
`photo-albums-seeded-v1` nella tabella `content` evita di ripristinare le voci
eliminate. Una bozza diventa pubblica solo quando riceve un link.

I link inseriti sono mostrati a chiunque apra la pagina: usare solo album pensati
per essere pubblici e proteggere in Synology Photos quelli con minori o dati sensibili.

## API

Prefisso `/api/foto`, gestita da `server/photos.cjs`. Le scritture accettano solo
l'amministratore (anonimi 401; capi e «Visualizza come» 403), corpo JSON fino a
16 KiB e campi sconosciuti rifiutati (400); come per ogni scrittura, il gateway
rifiuta con 403 un `Origin` diverso da `NAS_PUBLIC_ORIGIN`.

| Richiesta | Accesso | Funzione |
| --- | --- | --- |
| `GET`/`HEAD /api/foto` | pubblico | album pubblicati e con link: `id`, `title`, `url`, `branch`, `start`, `end`, `photos` |
| `GET /api/foto/manage` | admin | tutti gli album, bozze comprese, con `published` e `revision` |
| `POST /api/foto/albums` | admin | crea un album (201) |
| `PATCH /api/foto/albums/ID` | admin | modifica; richiede `revision`, 409 se non più attuale |
| `DELETE /api/foto/albums/ID` | admin | elimina; corpo JSON `{"revision": N}` |

Validazione: `title` obbligatorio (fino a 120 caratteri); `url` solo `http` o
`https`, senza credenziali, fino a 1000 caratteri e univoco (vuoto solo per le
bozze); `branch` tra `L/C`, `E/G`, `R/S`, `Gruppo`, `Altro`; `start` e `end` in
formato ISO (`end` vale `start` se omesso, ma non esiste senza `start`); `photos`
intero da 0 a 1.000.000 oppure `null`; `published` richiede un link. Ogni modifica
è registrata nel registro attività come `content.change` con destinazione `foto`.

## File

| File | Ruolo |
| --- | --- |
| `foto/index.html`, `assets/js/foto.js`, `assets/css/foto.css` | pagina pubblica |
| `assets/js/foto-model.js` | ricerca, filtri, raggruppamento e formato date, condivisi con Node |
| `area-riservata/foto.html`, `assets/js/foto-admin.js`, `assets/css/foto-admin.css` | gestione amministrativa |
| `server/photos.cjs` | tabella, bozze iniziali, validazione e API |

Nginx serve `area-riservata/foto.html` solo con una sessione valida (`foto` nella
regola `auth_request` di `deploy/synology/nginx.conf`); l'API verifica comunque il
ruolo di amministratore. La pagina pubblica e la lettura di `/api/foto` non richiedono login.

## Verifica

```text
node --test tests/foto.test.cjs tests/foto-browser.test.cjs
node tools/nas-demo.cjs
```

`foto-browser` usa un Chrome reale e viene saltato se non è disponibile. La demo
locale pubblica tre album di esempio con link fittizi `https://photos.example.com/…`.
