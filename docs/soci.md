# Libro soci di gruppo

Il libro soci funziona sul backend NAS, con accesso amministrativo o di un
capo con branca di servizio assegnata. La
simulazione statica non contiene anagrafiche. Dalla dashboard scegliere
**Apri il libro soci**; **Gestisci accessi capi** permette solo assegnazione
della branca di servizio e reset delle password.

L'amministratore assegna la branca di servizio L/C, E/G o R/S in **Persone e
accessi**. I capi vedono e modificano solo i soci della propria branca locale;
possono gestirne campi e macro e creare nuove schede solo nella propria branca.
Il codice censimento e gli import restano riservati all'amministratore. Un socio
creato da un capo ha un identificativo locale: prima del successivo import,
l'amministratore deve collegarlo al codice AGESCI effettivo.
La gestione accessi elenca esclusivamente i capi configurati in
`NAS_CAPO_CODES`, escluso l'amministratore; non permette di creare account
o cambiare tipologia. Anche il Libro soci esclude l'amministratore da elenco,
conteggi, ricerca, selezioni ed estrazioni, senza cancellarne dati o accesso.
Nessuna assegnazione significa nessun accesso
al libro soci, anche con login abilitato. Import, nuovi account e modelli
documentali restano amministrativi. L'assegnazione non cambia la branca
anagrafica Co.Ca. (Comunità Capi) e non concede il login. L'interfaccia usa
**Co.Ca.**; il valore interno `Adulti` e il CSV AGESCI `Branca Adulti`
restano compatibili, senza migrazioni dei dati.

Nella lista l'intestazione **Branca** e i badge usano i colori della branca.
Le intestazioni ordinabili (Socio, Branca, Eta, Censimento AGESCI, Contatti)
ciclano tra crescente, decrescente e nessun ordinamento. Eta e ordinata
numericamente, con i valori mancanti in fondo in entrambe le direzioni.
L'eventuale raggruppamento per anno di nascita resta prioritario; l'ordinamento
si applica all'interno di ciascun gruppo. I controlli sono disponibili anche
nella visualizzazione a schede su telefono.

**Visualizza come** (in alto, accanto ad Area riservata) e' riservato
all'amministratore: elenca i capi configurati con branca di servizio e apre la
stessa sessione con i permessi server del capo scelto, senza password del capo e
senza modificarne credenziali o branca. Le azioni amministrative restano negate
finche' non si preme **Torna admin**, sempre visibile nell'header. I passaggi
possono essere confermati anche se proposti dallo stesso admin, ma soltanto
nella vista della branca di destinazione (o tornando admin). I passaggi
proposti o confermati in questa vista restano attribuiti all'amministratore.
Se il capo perde abilitazione o branca, le API rispondono 409 finche' non si
torna admin; ogni riavvio chiude comunque le sessioni admin.

## Primo import e aggiornamenti

1. Fare un backup SQLite secondo la guida Synology prima di un import
   importante. Non copiare il solo file SQLite aperto.
2. Aprire **Importa CSV AGESCI**, caricare `RicercaSoci.csv` o incollarne il
   contenuto; premere **Analizza CSV**.
3. Controllare nuovi soci, aggiornamenti, righe, avvisi e colonne escluse.
   L'anteprima non scrive nulla; solo **Conferma importazione** salva.

Sono supportati BOM, direttiva `sep=,`, campi Excel `="..."`, virgolette,
virgole e ritorni a capo dentro i campi, date italiane e zeri iniziali nei
codici. Limiti: 4 MiB e 5.000 righe. Il file deve appartenere al gruppo R2053;
gli altri gruppi e le intestazioni duplicate sono rifiutati. Le intestazioni
minime sono `ANNO SCOUT`, `CODICE SOCIO`, `NOME`, `COGNOME`, `BRANCA`,
`ORDINALE`; preferire l'export ufficiale completo.

Il codice socio identifica la persona; codice e anno identificano il
censimento. Non si uniscono persone per nome, eta o somiglianza dei dati.
Duplicati dello stesso codice/anno bloccano l'intero import: verificare
eventuali incarichi multipli nella fonte, senza eliminare righe arbitrariamente.
I dati di gruppo sono conservati una volta sola; le colonne territoriali
non utilizzate vengono elencate nell'anteprima.

L'anagrafica viene aggiornata solo dal censimento piu recente, anche quando
si carica uno storico. I valori vuoti delle colonne presenti cancellano quelli
precedenti; le colonne assenti vengono conservate. Reimportare lo stesso
anno aggiorna il record senza duplicarlo. I dati educativi e la branca locale
restano invariati. Password, tipologia di account gia esistente e abilitazione
al login non cambiano: l'import non e un'autorizzazione all'accesso.

Uno status sospeso resta sospeso. Non correggere branca, genitori o contatti
automaticamente in base a eta o nome.

### Quote annuali del censimento

In **Campi e modelli**, l'amministratore imposta per ogni anno la quota
censimento e la quota integrativa. Gli importi valgono per tutte le persone
censite in quell'anno, capi compresi. Nella scheda socio, **Dati → Censimenti
AGESCI → Quote del censimento**, l'amministratore registra per ciascuna quota
quanto e stato versato; sono ammessi versamenti parziali e il residuo viene
mostrato separatamente.

Tariffe annuali e pagamenti individuali restano distinti dal CSV AGESCI:
reimportare un censimento non li cancella. Solo l'amministratore puo
configurare gli importi e registrare i pagamenti.

### Responsabili genitoriali

Nella scheda, **Famiglia e salute → Responsabili genitoriali** separa i responsabili del campo AGESCI
`RESP.GENITORIALE DATI`: nome completo originale, CF, comune e data di
nascita, email e cellulare. Il nome completo non permette di distinguere con
certezza nomi e cognomi composti: si modifica solo **Nome completo**, senza
campi Nome/Cognome separati e senza suddivisioni automatiche. Eventuali nomi
verificati delle vecchie schede restano leggibili nel campo unico; CF,
luogo/data di nascita, email e cellulare restano preservati e modificabili.

Si possono aggiungere o rimuovere responsabili (massimo 20) e modificare i
campi prima di **Salva scheda**. Il testo originale resta consultabile,
senza unioni automatiche dei duplicati; CF ripetuti e formati non separabili
sono segnalati. Le date non valide non vengono convertite silenziosamente.
I responsabili strutturati sono conservati nel profilo SQLite ed esportati
in una colonna JSON del CSV risultati.

Un nuovo import della colonna aggiorna i contatti dalla fonte; conserva il
nome completo corretto localmente e i precedenti nomi verificati per i
responsabili con lo stesso CF, abbinando ciascuna occorrenza una sola volta.
Una colonna assente non cancella i responsabili;
una presente ma vuota li azzera. L'import non elimina record duplicati.

## Schede, ricerche ed estrazioni

Nella scheda anagrafica dei ragazzi, **Non frequentante** esclude il socio
dalle attività e dalle quote, dai percorsi operativi e dall'assegnazione a
sestiglie o squadriglie e dalle selezioni per documenti e passaggi. Le presenze
e i versamenti gia registrati restano conservati, ma non sono mostrati nelle
attività della branca. La scheda e lo storico soci restano consultabili; il flag
non modifica né cancella i censimenti AGESCI, quindi il ragazzo resta incluso
nei conteggi ufficiali dei censiti per l'assemblea.

La sezione **Scheda medica** contiene un campo libero fino a
4000 caratteri per le sole informazioni sanitarie necessarie durante le
attivita. Il dato resta nel profilo SQLite, e' visibile ai responsabili
autorizzati della branca e non viene incluso negli export CSV o sovrascritto
dall'import AGESCI; non entra nella ricerca generale del Libro soci.

Per creare un socio sono richiesti solo **Nome**, **Cognome** e **Branca**.
Dopo l'inserimento si apre la scheda completa con le sezioni applicabili;
contatti e altri dati si possono completare in seguito. Per rimuovere un ragazzo
dalla gestione operativa, impostare **Non frequentante**: la scheda resta
nell'elenco con l'etichetta e conserva censimenti, presenze e quote; non e'
selezionabile per attività, macro e assegnazioni. Per riattivarlo, togliere il
flag. Non viene cancellato alcun dato storico.

Aprire il nome di un socio per consultare lo storico e modificare i dati
consentiti. Le modifiche manuali non riscrivono lo storico ufficiale. Gli
account preesistenti senza scheda devono essere completati prima di applicare macro.

Le schede socio aprono su **Attività**, con partecipazioni e quote. **Percorso**
mostra il riepilogo di branca prima dei percorsi individuali e dei dati
educativi. **Dati** raggruppa anagrafica, contatti e censimenti; **Famiglia e
salute** tiene separate le informazioni dei genitori da quelle mediche. I
contatti validi offrono azioni rapide di chiamata o email.
Su desktop la scheda si adatta al contenuto; riepilogo e storico attività
sono affiancati, come responsabili e scheda medica. Su telefono i pannelli
sono in colonna e le sezioni sono raggiungibili dalla barra con icone in basso.
Le schede conservano la bozza nel passaggio tra le sezioni. **Salva scheda**
e **Annulla** appaiono solo quando ci sono modifiche da salvare o scartare;
**Torna all'elenco** chiude la scheda.
Le schede Co.Ca. e quelle con tipologia account **capo**, anche se registrate
in L/C, E/G o R/S, non mostrano Percorso e Genitori; i dati già salvati restano
conservati. Promessa e anno in branca sono affiancati sugli schermi ampi e su
righe separate sui telefoni. La branca di servizio e i ruoli di capo/vice
sestiglia o squadriglia non cambiano la tipologia della scheda.

L'amministratore vede tutte le schede, anche quelle con livello FoCa
valorizzato e ingresso CoCa assente (o No). Il filtro FoCa/CoCa si applica
solo ai profili di tipo adulto nelle viste dei capi, sempre limitate alla propria
branca. Per il tipo **ragazzo**, FoCa e ingresso CoCa non influenzano mai la
visibilita, anche se valorizzati nell'import. I dati e gli
accessi restano conservati. FoCa e CoCa non occupano campi nella scheda dei ragazzi.
I consensi non sono gestiti da questa interfaccia: le relative colonne CSV
sono ignorate, non vengono esportate o salvate con il profilo. Gli eventuali
valori gia presenti nel JSON SQL restano inerti, senza cancellazioni massive.

La ricerca comprende nome, codice e dati anagrafici. Le schede numeriche per
branca sono filtri rapidi: premere la branca selezionata una seconda volta
rimuove il filtro. I chip di anno e status sono indipendenti e combinabili;
selezionarli di nuovo li azzera. Gli stessi filtri sono disponibili nei campi
select. **Ricerca avanzata** contiene eta, anno di nascita, verifiche
anagrafiche e criteri sul percorso educativo; senza anno esplicito viene usato
l'ultimo disponibile per ogni socio, non un unico anno comune a tutti.
L'ordinamento **Eta** usa l'anno di nascita, non il compleanno: crescente
dal piu giovane al piu grande, decrescente nel verso opposto.
**Altre azioni** e **Ricerca avanzata** sono affiancate in una barra compatta.
I dettagli dei conteggi e delle esclusioni sono richiudibili e riservati
all'amministratore; il selettore di branca delle sestiglie/squadriglie
compare solo per l'amministratore. I capi lavorano nella propria branca.

La dashboard amministrativa mostra il totale dei censimenti AGESCI importati
nell'anno piu recente e la ripartizione per branca ufficiale. Il riepilogo
espone solo conteggi, non dati anagrafici; comprende gli status presenti
nell'import senza riattivare o modificare le schede.

Specialita e brevetti mostrano subito le voci assegnate, ciascuna rimovibile.
**Aggiungi o modifica** apre un catalogo ricercabile con caselle multiselezione,
conteggio e messaggio per ricerche senza risultati. Non esiste un pulsante per
ogni voce del catalogo. Su mobile la lista e scorrevole.

## Attivita di branca e percorsi

Dalla dashboard, **Attivita** apre la gestione operativa sul
NAS. L'amministratore sceglie la branca; un capo lavora solo nella propria
branca di servizio, anche in **Visualizza come**. I dati sono persistenti
nella tabella `activities` dello stesso `site.sqlite`. Le revisioni impediscono
di sovrascrivere modifiche concorrenti: in caso di conflitto copiare le
modifiche prima di ricaricare la pagina.

**Attivita** permette di creare riunioni o cacce L/C, riunioni o
uscite E/G, riunioni o route R/S. Ogni riunione si svolge in un solo giorno
e ha ora di inizio e fine; cacce, uscite e route possono durare piu giorni.
I momenti hanno solo l'ora di inizio: la fine coincide con l'inizio del
momento successivo e, per l'ultimo momento di una riunione, con la fine
della riunione. Ogni incontro ha titolo, presenze (da registrare, presente,
assente, giustificato) e una lista di attivita o cose da fare completabili.
La lista presenze usa i ragazzi della branca
locale, escludendo i sospesi da oltre un anno; nomi e presenze gia registrati
restano nell'incontro anche dopo un passaggio. I nuovi soci vengono proposti
come assenti quando si apre l'incontro; i soci senza uno stato salvato partono
anch'essi assenti.

Il tipo **Messa** registra solo presenze e orari di inizio/fine, senza quote,
programma o cose da fare. Le attività di tipo riunione intitolate esattamente
«Messa» vengono convertite al primo avvio del server, mantenendo presenze e
dettagli storici. La creazione mostra il riepilogo completo; le modifiche a
un'attività esistente mostrano solo le differenze dalla versione salvata e
richiedono conferma. La guida è raggiungibile direttamente da `/messa` e mostra
la prossima domenica o una delle principali solennità fisse, scegliendo la data
più vicina. Il selettore permette di consultare anche altri giorni e le frecce
spostano la data di un giorno. È pubblica dalla vigilia alle 17:00 fino alla
mezzanotte della celebrazione, ora italiana; l'amministratore può aprirla in ogni
momento. Il collegamento compare in home soltanto durante la finestra pubblica
o per l'amministratore.
La celebrazione segue un unico percorso in pagina, con i testi del giorno dalla
CEI, le formule essenziali del Messale e una sola Preghiera eucaristica. La
preghiera dei fedeli è leggibile da tutti; i capi con branca di servizio e
l'amministratore possono adattarla e salvarla per la data selezionata,
condividendola con tutti. Se non ci sono intenzioni salvate per una domenica, la
pagina segue il link «Preghiera dei fedeli» dalla home di La Domenica e legge il
testo collegato, con cache di un'ora e senza testi generici di riserva; la
preghiera della domenica non viene riutilizzata per le celebrazioni
infrasettimanali. La lettura dei testi CEI e delle intenzioni è pubblica, mentre
il salvataggio richiede un accesso autorizzato; i risultati CEI sono conservati
in cache per sei ore.

Le viste **Presenze**, **Quote**, **Programma** e, nelle riunioni e cacce L/C,
**Torneo** mostrano solo i controlli pertinenti, senza ricreare il modulo.
Le presenze L/C sono raggruppate per sestiglia e quelle E/G per squadriglia,
con colori dell'unita e card dei soci. Cliccare la card registra il passaggio
successivo del ciclo; lo stato e riconoscibile dal testo, dal simbolo e dal
colore, non solo dal colore. Le card E/G sono ordinate per ruolo e riportano
CS, VC o PT prima del nome; il guidone identifica la squadriglia.
Il menu della card permette anche Giustificato o Da registrare.
R/S resta un elenco unico.
Le attivita possono coprire piu giorni: ogni giornata ha un'intestazione e i
momenti sono ordinati per ora, mostrata in una colonna a sinistra. Il momento
in corso e' evidenziato con l'etichetta sopra la card; quelli passati sono
attenuati. Il giorno viene ereditato
dal blocco della giornata: non va reinserito per ogni momento.
Il luogo si imposta una sola volta nei dati dell'attivita; eventuali luoghi
diversi gia salvati nei momenti restano conservati finche il campo comune
non viene modificato esplicitamente. Materiali strutturati per momento hanno nome,
quantita e unita; il riepilogo li raggruppa senza distinguere maiuscole e
spazi. La scelta del totale distingue gli stessi materiali riutilizzati
(quantita massima fra i momenti) da quelli necessari per ogni momento
(somma delle quantita).
La vista **Da comprare** filtra il riepilogo, senza una lista separata;
quantita non indicate restano da definire. Le vecchie note testuali restano
visibili come note del momento. Il riepilogo delle cose da fare rimane disponibile.

Per preparare il campo EG del **2–5 gennaio 2027**, in **Altro · modelli di attivita**
il collegamento dedicato
apre una bozza con titolo e date gia compilati; non crea l'attivita finche non
si preme **Salva attivita**. Completa il programma, le liste e i dati di quote
prima di salvare. La barra di salvataggio resta raggiungibile e segnala
bozza, modifiche non salvate e salvataggio.

La dashboard mette prima di ogni altro strumento l'attivita di oggi della
propria branca, compreso l'ultimo giorno di un campo; se non ci sono attivita
oggi mostra il prossimo evento. L'admin mantiene una vista di gruppo.
**Attivita in corso** apre subito il momento previsto adesso, con luogo,
descrizione, materiali e momento successivo. **Presenze** e affiancato,
con accesso diretto al registro; **Quote · Da ricevere** apre i debitori
gia filtrati. Le azioni e gli importi delle quote compaiono solo con quota
positiva o versamenti gia registrati.
La scorciatoia **Programma** apre direttamente la preparazione di questo
evento; senza un evento disponibile diventa **Attivita**.

Il momento corrente e l'ultimo con orario gia raggiunto nella giornata,
fino al momento successivo; dopo l'ultimo viene indicato che e l'ultimo
previsto. Prima dell'inizio si mostra il primo appuntamento, non un momento
gia in corso. Sono usati giorno e ora **Europe/Rome**, anche su dispositivi
con un altro fuso orario; l'indicazione si aggiorna ogni 30 secondi e al
ritorno alla finestra, senza cancellare modifiche non salvate. Momenti di
ieri non vengono riproposti oggi. Se mancano gli orari, il programma non
viene indovinato: nella scheda sono elencati separatamente i momenti senza ora.

La home dei capi usa colori e scorciatoie della branca di servizio: **giallo
L/C** per riunioni/cacce, torneo, stagione di caccia e specialita; **verde
E/G** per riunioni/uscite/campi, specialita e brevetti; **rosso R/S** per
riunioni, route e schede personali. Restano disponibili libro soci,
documenti e strumenti comuni in **Altro**: la personalizzazione non modifica
i permessi.

Ogni scheda attivita offre Presenze e Programma; Quote compare solo quando
prevista o con versamenti da conservare. Non ci sono riepiloghi duplicati
delle presenze nell'elenco attivita. La ricerca compare
negli elenchi con piu di 12 soci; i filtri rimangono ripiegati finche non servono.
Nella scheda socio **Quote da ricevere**, sotto il nome, apre lo storico già
filtrato sulle quote non saldate delle partecipazioni confermate. Il riepilogo
distingue presenze, assenze e attività da registrare. La griglia mostra un
quadratino per ogni giorno con attività, senza celle per i giorni vuoti; le
uscite di più giorni restano un solo evento nello storico e compaiono nella
griglia in ogni giorno del loro intervallo. Due eventi nello stesso giorno
hanno quadratini distinti. I colori identificano riunioni, messe e uscite; il
riempimento distingue presenti, assenti e attività da registrare. Selezionando
un quadratino si vedono tipo, data, stato, importi pertinenti e link
all'attività. I contatori contano gli eventi, non i giorni.
Lo **Storico attività** mostra gli eventi iniziati dalla data più recente;
assenze e giustificazioni sono visibili, mentre **Anche attività da
registrare** include anche le attività senza stato registrato. **Solo quote da
ricevere** filtra le quote effettivamente residue. Ogni voce riporta intervallo
di date, branca, tipo e stato; gli importi compaiono solo quando pertinenti.
I capi vedono solo eventi della propria branca e soci attualmente accessibili;
l'amministratore puo consultare lo storico anche delle branche precedenti.

Le pagine operative mostrano il nome della pagina e **Home capi** per tornare
all'inizio, oltre ai collegamenti ad Attivita e Soci. Gli editor hanno un
ritorno esplicito all'elenco e mantengono titolo e salvataggio raggiungibili
mentre si scorre il contenuto.

Per un'attivita a pagamento impostare **Quota per socio**, oppure zero per
un'attivita gratuita. Il **Totale atteso** conta soltanto i soci segnati come
presenti: assenti, giustificati e ancora da registrare non hanno una quota
dovuta. I non frequentanti restano nel Libro soci ma non compaiono in attivita,
quote, percorsi o squadriglie. Un versamento e' registrato solo per un socio
presente; se inserisci un importo positivo da **Quote**, la presenza viene
registrata automaticamente, anche con un versamento parziale.

In **Presenze**, cliccare la card del socio avanza il suo stato. Con una quota
prevista, il primo tocco registra **Presente senza quota**, il secondo
registra **Presente + quota pagata** (saldo completo), il terzo registra
**Assente** e azzera il versato; l'azzeramento richiede conferma. Un
versamento parziale mantiene la presenza e mostra quanto manca; il tocco
successivo completa il saldo. Senza quota, il pulsante alterna direttamente
Presente e Assente. La vista **Quote** non compare se non e' prevista una
quota e non ci sono versamenti da conservare.
In **Quote**, clicca la card del socio per aprire o chiudere i dettagli del
versamento, quindi aggiorna **Versato totale**: indica l'importo
complessivamente ricevuto, non il singolo incremento. Se inserisci un importo
positivo, la presenza viene registrata automaticamente. Poi usare
**Salva attivita**.

Gli importi sono salvati come centesimi interi e accettano massimo due
decimali. Il riepilogo mostra in riga **Totale atteso**, **Incassato**,
**Da ricevere** e **In eccesso**;
quest'ultimo somma i residui individuali positivi, senza compensarli con i
versamenti in eccesso di altri soci. Gli eccessi sono evidenziati separatamente
per verifica o eventuale restituzione; non sono rimborsati automaticamente.
L'incassato rappresenta le quote registrate, non una cassa al netto delle
spese. Totali del modulo includono tutti i soci, anche quelli nascosti dai
filtri. La conferma avviene solo con **Salva attivita**.

Gli incontri precedenti restano compatibili: nessuna quota o pagamento viene
inventato. In assenza di dati economici la quota e zero. Una richiesta da
un vecchio client che omette i campi economici conserva quelli gia salvati;
la rimozione di un socio con versamenti registrati viene rifiutata.

La scheda **Torneo delle sestiglie** e disponibile in L/C e raccoglie i
punteggi di riunioni e cacce. La presentazione si assegna una sola volta per
sestiglia (0–5); le valutazioni individuali (puntualita, lealta, regole di
Baloo, quaderno di caccia, stile, comportamento e occhio) usano 0–5. La presenza
viene letta dal registro: la percentuale e presenti/componenti della sestiglia.
Puntualita e valutazioni individuali sono percentuali calcolate sui presenti
valutati, percio una sestiglia di sette con cinque presenti tutti puntuali
ottiene 100% in puntualita. Ogni categoria e normalizzata in percentuale; il
totale e la media delle categorie registrate e non dipende dal numero assoluto
di componenti; stile e comportamento sono distinti in tabella ma pesano insieme
come una categoria. I punteggi non assegnati non vengono considerati zero.
La classifica mostra tutte le categorie e il totale in una sola tabella:
toccare l'intestazione ordina per categoria; su telefono si scorre
orizzontalmente mantenendo sestiglia e totale visibili. **Valuta attivita**
apre l'attivita di oggi, la prossima o l'ultima disponibile, con presentazione
per sestiglia e giudizi individuali in griglia.

**Percorsi** raccoglie specialita L/C, specialita e brevetti E/G.
Per specialita e brevetti il nome si sceglie dall'elenco della branca
(specialita L/C, specialita E/G o brevetti E/G); le voci gia presenti fra i
percorsi dello stesso tipo del socio non si possono ripetere, mentre un titolo
storico fuori elenco resta selezionabile come titolo attuale. La stagione di
caccia L/C mantiene il nome libero. I capi aggiungono
le tappe e ne registrano il completamento. Lo stato e calcolato: **Definito**
con zero tappe completate (anche senza tappe), **In lavorazione** con alcune
tappe completate, **Conquistato** solo con tutte le tappe completate e almeno
una tappa. Schede con avanzamento, conteggi, ricerca per nome/titolo e filtro
di stato consentono una lettura rapida. Le tappe si spuntano direttamente
nella scheda socio e vengono salvate subito con un tocco. Nel percorso del
socio un tocco sulla scheda (o sul titolo) apre **Gestisci percorso** per
modificarne nome e tappe, mentre un tocco su una tappa la spunta soltanto.
Da **Gestisci percorso**, **Elimina percorso** cancella il percorso con tappe
e prede dopo una conferma.
Completate tutte le tappe di una specialita o brevetto, **Assegna** registra
il riconoscimento anche nei dati educativi del socio; la caccia L/C resta
distinta e richiede **Concludi caccia**.
In R/S sono disponibili gli incontri;
la progressione personale R/S rimane nella scheda socio.

In L/C si apre prima una **Stagione di caccia** per il lupetto, aggiungendo le
prede scelte. Quando tutte sono conquistate compare
**Concludi stagione di caccia**, da confermare con **Salva percorsi**.
La specialita puo essere avviata senza attendere la conclusione della caccia.
Non sono ammesse due stagioni aperte per lo stesso lupetto; una stagione vuota
non e conclusa. Togliendo la spunta si puo riaprire la stagione, purche non ne
esista un'altra aperta.

Questi percorsi non migrano ne modificano automaticamente i precedenti campi
specialita/brevetti del Libro soci: quei campi restano un riepilogo storico,
mentre tappe e prede si gestiscono da Attivita. Non sono ancora previsti
gestione dei campi, sincronizzazione dei calendari o notifiche.

Di default sono esclusi da elenco, conteggi ed export i soci il cui ultimo
censimento ha codice **D** (AGESCI: sospeso da oltre un anno), oppure **S**
con anno precedente all'anno di riferimento. Quest'ultimo e il massimo anno
dei censimenti presenti nel database, uguale per tutte le branche; non
dipende dal filtro anno. **Mostra anche sospesi da oltre un anno** li include
senza cancellare o riattivare nessuno. Tornando alla vista predefinita vengono
anche rimossi dalla selezione.

Il filtro **Anno di nascita** e **Raggruppa per anno di nascita** permettono
di selezionare insieme le annate. Nessun ruolo, progressione o passaggio
viene assegnato automaticamente in base all'eta.

**Esporta risultati** scarica tutte le righe filtrate (non solo quelle
selezionate), con anagrafica, censimento scelto e campi delle varie
branche. Il CSV protegge le celle che potrebbero essere interpretate come
formule dai fogli di calcolo; non e un CSV di reimportazione AGESCI.
Contiene dati personali: conservarlo in modo sicuro e cancellarlo quando non
serve. Nessun file viene pubblicato automaticamente.

## Campi di branca e macro

Campi iniziali:

| Branca | Percorso |
| --- | --- |
| L/C | sestiglia e ruolo in sola lettura, primo/secondo/terzo anno, momento della progressione, specialita, data promessa |
| E/G | squadriglia, ruolo (capo, vice, squadrigliere, piede tenero), anno in branca, tappa (scoperta, competenza, responsabilita), specialita, brevetti di competenza, data promessa |
| R/S | comunita (Noviziato per i novizi del primo anno, oppure Clan), passi (scoperta, competenza, responsabilita), punto della strada, servizio, data partenza |
| Co.Ca. (Comunità Capi) | servizio in gruppo, formazione (conservati; non mostrati nella scheda) |

In **Campi personalizzati e modelli di gruppo** si aggiungono campi testo,
data o scelta. La chiave e univoca nella branca, composta da lettere minuscole,
cifre e trattini; inizia con una lettera. Le definizioni sono aggiunte, non
rinominate o eliminate dall'interfaccia.

Nel Branco i momenti L/C sono **Lupo della legge**, **Lupo della rupe**,
**Lupo anziano**; nel Cerchio **Coccinella del prato**, **Coccinella del bosco**,
**Coccinella della montagna**.
Alla conferma di un passaggio, se il campo di destinazione e vuoto, viene
assegnato **Piede tenero** in E/G oppure **Noviziato** in R/S.
Eventuali assegnazioni di destinazione gia presenti sono conservate.

La comunita R/S e una scelta tra **Noviziato** e **Clan**: chi e nel primo anno
R/S appartiene al Noviziato ed e un novizio. Le tappe E/G e i passi R/S sono
selezioni singole. Specialita L/C (39 voci),
E/G (65 voci) e brevetti E/G (15 voci) sono elenchi ricercabili a selezione
multipla nelle schede individuali; nessun brevetto o specialita viene proposto in
R/S. Le scelte gia salvate non presenti nel catalogo restano visibili come
valori precedenti e non vengono cancellate durante l'aggiornamento.

Il momento L/C e la scelta strutturata del percorso. Il vecchio campo libero
standard Pista/Sentiero non viene piu proposto come secondo percorso:
eventuali valori precedenti restano consultabili come nota, senza perderli.

Il catalogo L/C e quello fornito dal gruppo. Gli elenchi E/G e brevetti sono
stati riscontrati nell'applicazione pubblica di
[AGESCI Campania, plancia](https://github.com/AGESCI-Campania/plancia/blob/ef1e5b39ff74bbec7133680a8ec25db0b5641041/apps/diaries/models.py),
che li riferisce agli allegati del regolamento metodologico. Non vengono
inventate relazioni tra brevetti e specialita.

### Sestiglie e squadriglie

La sezione mostra **Sestiglie** per L/C e **Squadriglie** per E/G; titolo e
navigazione seguono la branca selezionata. L'amministratore sceglie L/C o E/G;
i capi vedono solo la propria branca. R/S non usa questa vista. I sospesi da
oltre un anno restano esclusi.

Sestiglia/squadriglia e ruolo si assegnano da questa vista, non dalla scheda
personale o dalle macro. La scheda li riepiloga in sola lettura e permette di
aprire lo storico con il pulsante **+**. L'anno di riferimento e il massimo
anno censimento importato (o l'anno corrente se mancano censimenti): viene
conservata l'ultima assegnazione registrata in ogni anno. Un import successivo
o un riavvio non riscrive gli anni passati. Lo storico parte dalle informazioni
oggi disponibili: i censimenti ufficiali non contengono le vecchie sestiglie,
quindi gli anni precedenti non vengono inventati.

Le righe sono compatte: **C** su fondo viola per il capo, **VC** su fondo
lilla per il vice, poi membri senza etichette ripetute e nuovi ingressi
(Cuccioli/Cocci o Piedi teneri) in fondo su giallo chiaro.
Requisito stabile della board: nomi, ruoli e conteggio dei soci di ciascuna
unità devono essere leggibili a colpo d'occhio, anche su telefono.
Le assegnazioni restano nella schermata gruppi: non introdurre un nuovo
dialogo «Sposta» dalle card o dalla scheda personale. Presenze e assenze alle
attività sono sviluppi futuri, non funzioni già implementate.
Trascinare il nome di un socio (o la maniglia ⋮⋮) sulla riga desiderata di
un'altra sestiglia/squadriglia o su **Soci disponibili**: il trascinamento usa
Pointer Events e funziona con mouse, penna e touch (sul nome serve una breve
pressione prolungata, cosi lo scorrimento della pagina resta libero; la
maniglia parte subito). Il rilascio trasferisce l'assegnazione esistente con il
ruolo della riga, con revisione e storico gestiti dal server; non crea soci.
Rilasciare fuori dalle righe o premere Esc annulla. Lo spostamento non cambia branca e conserva gli altri
campi educativi. Capo e vice ammettono una sola persona: prima liberare il
posto occupato. Le stesse regole valgono per schede e macro; duplicati
precedenti e ruoli non riconosciuti sono segnalati, non cancellati.

**Nascondi** conserva identita, colori, simbolo e assegnazioni.
**Gruppi nascosti** consente il ripristino; anche **Crea** con lo stesso nome
(ignorando maiuscole e spazi superflui) recupera il gruppo esistente senza
sovrascriverne l'aspetto. I suoi soci restano raggiungibili nell'area
**Soci disponibili**, con l'assegnazione conservata indicata.
Il blocco resta aperto in alto ed e fisso durante lo scorrimento (tranne negli
schermi molto bassi, per non coprire le destinazioni); sparisce quando e vuoto.
La ricerca **Cerca**, senza titolo aggiuntivo sopra il campo, a sinistra del riquadro, evidenzia tutte le occorrenze
nei nomi e nasconde i soci che non corrispondono. Trascinare un nome su questo blocco rimuove
esplicitamente l'assegnazione. Non ci sono frecce o form separati per spostare.
Da tastiera, premere Invio sulla maniglia, raggiungere una riga di destinazione
con Tab e confermare con Invio o Spazio; Esc annulla.

Le sestiglie hanno un triangolo equilatero con punta in alto, bordato di giallo, con il proprio colore al
centro. I nomi colore proposti selezionano automaticamente il colore
corrispondente; per un nome locale si puo scegliere il colore.
I colori delle squadriglie sono fissati nel catalogo `patrolCatalog` in
`assets/js/soci-model.js`, condiviso tra UI e server. Sono mostrati come
rettangolo diviso in due sotto il nome; le voci monocolore usano due meta
uguali. Nome singolare e plurale sono equivalenti per colori e immagini,
non per l'identita del gruppo. Le tre varianti Gallo sono esplicite: non
si sceglie arbitrariamente un abbinamento per un vecchio nome ambiguo.
Panda (giallo/nero) e solo E/G. Il Blu condiviso da sestiglie e squadriglie
e `#2e64ab`, piu chiaro e distinto da Blu reale e Blu marino; le sestiglie Blu
esistenti mostrano il nuovo colore canonico.
I colori locali dei nomi fuori catalogo restano conservati.
Per creare una nuova squadriglia fuori catalogo occorre aggiungerne prima
nome e colori nel codice; quelle locali gia archiviate restano ripristinabili.
Il rettangolo descrive colori e significati al passaggio del mouse.
Non c'e un pulsante per modificare colori e simbolo.

I guidoni completi SVG si aggiungono in `assets/img/guidoni/`, con nome
plurale minuscolo: `leoni.svg`, `aquile.svg`, `volpi.svg`, ecc.
Il caricamento usa file statici come immagini, senza iniettare SVG nel DOM.
Se manca il file viene mostrato un guidone bianco vuoto; i colori restano
nel rettangolo sotto il nome. `base.svg` e la base riutilizzabile, con il
gruppo centrale `simbolo`; `leoni.svg` e un esempio originale sostituibile.
Le immagini precedentemente salvate nel database non vengono eliminate,
ma la nuova vista usa i file SVG del codice.

Un capo L/C puo scegliere **Branco · Lupetti** o **Cerchio · Coccinelle**
aprendo **Ambiente L/C**, chiuso normalmente per lasciare spazio ai nomi.
L'ambiente e condiviso da tutta la branca, non personale. Il cambio aggiorna
terminologia, momenti corrispondenti per posizione e Cucciolo/Cocci, anche nei
percorsi L/C conservati; non elimina specialita, gruppi o altre informazioni.
Le schede interessate cambiano revisione per impedire salvataggi su bozze obsolete.

L'aggiornamento converte il vecchio flag E/G Si/Piede tenero nel ruolo
**Piede tenero**, se il ruolo era vuoto o Squadrigliere; un capo/vice esplicito
ha precedenza. Il flag standard viene rimosso. Il precedente ruolo L/C
**Novizio** diventa **Cucciolo** soltanto con la definizione standard
riconosciuta. Le definizioni personalizzate non vengono riscritte.

Selezionare soci e aprire **Proponi passaggio**. Per ora questa e l'unica
azione rapida: non e disponibile l'aggiornamento collettivo di campi educativi.
Provenienza e destinazione sono determinate dai soci selezionati e mostrate
in sola lettura, senza menu di scelta. Selezioni miste, R/S e Co.Ca. sono
bloccate con un messaggio esplicito. La selezione comprende anche soci
non piu visibili dopo un cambio dei filtri; il conteggio lo segnala.
I campi educativi restano modificabili nella scheda individuale.
In R/S non ci sono sestiglie, squadriglie, ruoli,
specialita o brevetti; restano i campi del percorso R/S.

La successione e **L/C → E/G → R/S**, senza salti e senza passaggio automatico
da R/S a Co.Ca. Il capo della provenienza propone il passaggio; fino alla
conferma la branca locale non cambia. Un altro capo assegnato alla
destinazione puo confermare o rifiutare in **Passaggi in attesa**; la provenienza
puo annullare. L'amministratore gestisce tutte le branche e puo confermare
anche una propria proposta, inclusa la vista come capo della destinazione.
Il controllo di una persona diversa rimane per i capi non admin; le operazioni
in vista capo restano attribuite all'admin reale.
La scheda **Passaggi** indica il numero di proposte; nel Libro soci un
collegamento porta ai passaggi da accettare o rifiutare, anche se la lista soci
e vuota. Prima dell'ingresso, la destinazione vede solo nome,
codice e anno di nascita nella proposta, non la scheda completa.
La conferma conserva tutti i percorsi precedenti, senza modificare censimento
o account. Dopo il passaggio la provenienza perde l'accesso alla scheda.
Se un percorso precedente della destinazione conserva un gruppo nascosto o
un posto di capo/vice ora occupato, la conferma viene bloccata: ripristinare
il gruppo o liberare il posto prima di riprovare, senza sovrascrivere altri soci.
Il capo vede solo i valori educativi della branca corrente; l'amministratore
puo vedere quelli storici delle altre branche.

Le macro sono atomiche: una scheda modificata nel frattempo o una selezione
non valida annulla tutta l'operazione. Ricaricare e verificare prima di
riprovare. Anche le modifiche singole rilevano i conflitti; la UI avvisa
prima di abbandonare una scheda non salvata.
Una scheda modificata dopo la proposta impedisce la conferma: annullare o
rifiutare la proposta e riproporla dopo aver verificato i dati. Le proposte
sopravvivono al riavvio. Non usare la modifica anagrafica o una macro diretta
per aggirare la conferma.

## Modelli e documenti

Selezionare soci, scegliere **Genera documenti** e controllare l'anteprima.
**Stampa / Salva PDF** usa il browser: una scheda per socio, senza inviare i
dati a generatori esterni e senza salvarli nell'archivio PDF pubblico.
Il modello iniziale e interno, non sostituisce documenti ufficiali AGESCI.

Si possono aggiungere modelli di solo testo con questi segnaposto:
`{{nome}}`, `{{cognome}}`, `{{codice}}`, `{{branca}}`, `{{anno}}`,
`{{email}}`, `{{cellulare}}`, `{{data}}`, `{{percorso}}`.
`anno` segue il filtro del censimento; `branca` e `percorso` sono locali.
Non sono supportati HTML, script o macro eseguibili.

Non inserire export reali, dati di minori o genitori nei sorgenti, nei test,
nei log, nella documentazione tecnica o nella memoria dell'assistente.
I backup del NAS comprendono anche queste tabelle e vanno protetti.
