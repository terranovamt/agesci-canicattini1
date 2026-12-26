# Portfolio personale

Il sito statico viene copiato nella radice pubblica dal Dockerfile Synology.
La pagina principale è `index.html`; `style.css` e `favicon.svg` sono gli
unici asset locali. Non richiede build o database e non carica risorse o tracker
esterni.

Il sito AGESCI resta separato sotto `/agesci-canicattini1/`. Le schede puntano
agli URL `/agesci-canicattini1` e `/weplay` sullo stesso hostname.

## Aggiungere un'app

Duplica un elemento `<article class="project-card">` nella sezione `Progetti`
di `index.html`, aggiornando numero, categoria, titolo, descrizione e `href`.
Per un'app ospitata sul NAS usa il suo percorso, per esempio `/nuova-app`.
Il relativo servizio deve anche essere instradato in
`deploy/synology/nginx.conf`; per un'app in un altro progetto Docker,
collega quel servizio alla rete condivisa del gateway.
