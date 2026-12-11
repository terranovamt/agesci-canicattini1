(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const accessStatus = $('messa-access-status');
  const content = $('reserved-content');
  const user = window.NAS?.user;
  const authorized = !!user && (user.admin || ['L/C', 'E/G', 'R/S'].includes(user.serviceBranch));
  if (!authorized) {
    accessStatus.textContent = 'Accedi all’area riservata con una branca di servizio assegnata.';
    return;
  }
  if (!user.admin && !window.ACTIVITIES_MODEL.massWindow()) {
    accessStatus.textContent =
      'La guida Messa oggi è disponibile da sabato alle 17:00 a domenica a mezzanotte, ora italiana.';
    return;
  }

  accessStatus.hidden = true;
  content.hidden = false;
  const dateInput = $('messa-liturgical-date');
  const lectionaryDetails = $('messa-lectionary-details');
  const lectionaryReader = $('messa-lectionary-reader');
  const lectionaryOpen = $('messa-lectionary-open');
  const lectionaryStatus = $('messa-lectionary-status');
  const missalDetails = $('messa-missal-details');
  const missalReader = $('messa-missal-reader');
  const missalOpen = $('messa-missal-open');
  const missalStatus = $('messa-missal-status');
  const filesStatus = $('messa-files-status');
  const faithfulText = $('messa-faithful-text');
  const faithfulSave = $('messa-faithful-save');
  const faithfulStatus = $('messa-faithful-status');
  const lectionaries = new Map();
  let missal;
  let liturgyRequest;
  let prayerRevision = 0;
  let prayerDate = '';
  let prayerRequest = 0;
  const apiBase = window.NAS.basePath || '';

  function utcDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return null;
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    return date.toISOString().slice(0, 10) === value ? date : null;
  }

  function shiftDate(value, days) {
    const date = utcDate(value);
    if (!date) return value;
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  function defaultLiturgyDate() {
    const local = window.ACTIVITIES_MODEL.clock();
    const date = utcDate(local.date);
    return date && date.getUTCDay() === 6 && local.time >= '17:00'
      ? shiftDate(local.date, 1)
      : local.date;
  }

  function firstAdvent(year) {
    const date = new Date(Date.UTC(year, 10, 27));
    date.setUTCDate(date.getUTCDate() + ((7 - date.getUTCDay()) % 7));
    return date;
  }

  function cycleForDate(value) {
    const date = utcDate(value);
    if (!date) return null;
    const year = date.getUTCFullYear();
    const startYear = date >= firstAdvent(year) ? year : year - 1;
    return ['A', 'B', 'C'][((startYear - 2022) % 3 + 3) % 3];
  }

  function formatDate(value) {
    const date = utcDate(value);
    return date && new Intl.DateTimeFormat('it-IT', {
      timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    }).format(date);
  }

  function normalized(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('it');
  }

  function inLibriFolder(file) {
    return String(file.path || '').split('/').some(part => normalized(part) === 'libri');
  }

  function preferredFile(files, predicate) {
    return files.filter(file => file.type === 'file' && /\.pdf$/i.test(file.name) && predicate(file))
      .sort((a, b) => Number(inLibriFolder(b)) - Number(inLibriFolder(a)))[0] || null;
  }

  function lectionaryYear(file) {
    const match = normalized(file.name).match(/anno[_\s-]*([abc])(?:[^a-z]|$)/);
    return match ? match[1].toUpperCase() : null;
  }

  function contentUrl(file) {
    return apiBase + '/api/files/content?' + new URLSearchParams({ path: file.path }).toString();
  }

  async function searchFiles(query) {
    const response = await fetch(apiBase + '/api/files/search?q=' + encodeURIComponent(query), {
      cache: 'no-store',
    });
    if (!response.ok) throw new Error('Ricerca dei PDF non riuscita (HTTP ' + response.status + ').');
    const result = await response.json();
    if (result.enabled === false) throw new Error('Archivio OneDrive non attivo sul NAS.');
    if (!Array.isArray(result.results)) throw new Error('Risposta non valida dall’archivio OneDrive.');
    return result.results;
  }

  async function loadReader(file, reader, link, status, title) {
    if (!file) return;
    const url = contentUrl(file);
    if (reader.dataset.loadedUrl === url || reader.dataset.loadingUrl === url) return;
    reader.dataset.loadingUrl = url;
    status.textContent = 'Verifica accesso al PDF…';
    try {
      const response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
      if (!response.ok) throw new Error('Il PDF non è raggiungibile (HTTP ' + response.status + ').');
      if (reader.dataset.loadingUrl !== url) return;
      reader.dataset.loadedUrl = url;
      reader.src = url;
      reader.title = title;
      reader.hidden = false;
      link.href = url;
      link.hidden = false;
      status.textContent = 'PDF pronto nel lettore.';
    } catch (error) {
      if (reader.dataset.loadingUrl === url)
        status.textContent = 'Impossibile aprire il PDF: ' + error.message;
    } finally {
      if (reader.dataset.loadingUrl === url) delete reader.dataset.loadingUrl;
    }
  }

  function updateLectionary() {
    const cycle = cycleForDate(dateInput.value);
    const file = lectionaries.get(cycle);
    $('messa-lectionary-summary').textContent =
      'Lezionario domenicale e festivo · Anno ' + (cycle || '—');
    const url = file ? contentUrl(file) : '';
    lectionaryReader.hidden = !file || lectionaryReader.dataset.loadedUrl !== url;
    lectionaryOpen.hidden = !file || lectionaryReader.dataset.loadedUrl !== url;
    if (!file) {
      lectionaryStatus.textContent = 'PDF del Lezionario per l’anno ' + (cycle || 'selezionato') +
        ' non trovato nell’archivio OneDrive.';
      return;
    }
    lectionaryOpen.href = url;
    lectionaryReader.title = 'Lezionario domenicale e festivo, Anno ' + cycle;
    lectionaryStatus.textContent = lectionaryReader.dataset.loadedUrl === url
      ? 'Lezionario Anno ' + cycle + ' disponibile.'
      : 'Caricamento del Lezionario Anno ' + cycle + '…';
    if (lectionaryDetails.open)
      loadReader(file, lectionaryReader, lectionaryOpen, lectionaryStatus, lectionaryReader.title);
  }

  function updateMissal() {
    if (!missal) {
      missalStatus.textContent = 'Messale Romano non trovato nell’archivio OneDrive.';
      missalReader.hidden = true;
      missalOpen.hidden = true;
      return;
    }
    const url = contentUrl(missal);
    missalReader.hidden = missalReader.dataset.loadedUrl !== url;
    missalOpen.hidden = missalReader.dataset.loadedUrl !== url;
    missalOpen.href = url;
    missalReader.title = 'Messale Romano, terza edizione in lingua italiana';
    missalStatus.textContent = missalReader.dataset.loadedUrl === url
      ? 'Messale Romano disponibile.'
      : 'Caricamento del Messale Romano…';
    if (missalDetails.open)
      loadReader(missal, missalReader, missalOpen, missalStatus, missalReader.title);
  }

  function renderLiturgy(data) {
    const container = $('messa-liturgy-sections');
    const fragment = document.createDocumentFragment();
    $('messa-liturgy-title').textContent = data.title;
    for (const section of data.sections) {
      const article = document.createElement('article');
      article.className = 'messa-liturgy-section';
      const heading = document.createElement('h3');
      heading.textContent = section.title;
      article.append(heading);
      if (section.subtitle) {
        const subtitle = document.createElement('p');
        subtitle.className = 'messa-liturgy-subtitle';
        subtitle.textContent = section.subtitle;
        article.append(subtitle);
      }
      const text = document.createElement('p');
      text.className = 'messa-liturgy-text';
      text.textContent = section.text;
      article.append(text);
      fragment.append(article);
    }
    container.replaceChildren(fragment);
    $('messa-liturgy-source').href = data.source;
    $('messa-liturgy-status').textContent =
      'Liturgia del ' + (data.dateLabel || formatDate(dateInput.value)) + ' · ' + data.sections.length + ' testi.';
  }

  async function loadMassRite() {
    const status = $('messa-rite-status');
    status.textContent = 'Caricamento dei testi del Messale…';
    try {
      const response = await fetch(apiBase + '/assets/data/messa-rito.json', { cache: 'no-store' });
      if (!response.ok) throw new Error('Lettura del Messale non riuscita (HTTP ' + response.status + ').');
      const data = await response.json();
      if (!Array.isArray(data.sections) || !data.sections.length)
        throw new Error('Il testo del Messale non è disponibile.');
      const fragment = document.createDocumentFragment();
      for (const section of data.sections) {
        const details = document.createElement('details');
        details.className = 'messa-rite-section';
        details.open = !section.id.startsWith('eucharistic-prayer-');
        const heading = document.createElement('summary');
        heading.textContent = section.title;
        const text = document.createElement('p');
        text.className = 'messa-liturgy-text';
        text.textContent = section.text;
        details.append(heading, text);
        fragment.append(details);
      }
      $('messa-rite-sections').replaceChildren(fragment);
      status.textContent = 'Riti, preghiere eucaristiche e comunione disponibili in pagina.';
    } catch (error) {
      status.textContent = 'Impossibile caricare i testi del Messale: ' + error.message;
    }
  }

  function defaultFaithfulPrayer() {
    return [
      'Sacerdote: Fratelli e sorelle, raccolti nell’ascolto della Parola, presentiamo a Dio Padre le nostre intenzioni.',
      '',
      'Lettore: Per la Chiesa: annunci con fedeltà il Vangelo e sia segno di unità e di speranza per tutti. Preghiamo.',
      'Assemblea: Ascoltaci, Signore.',
      '',
      'Lettore: Per chi ha responsabilità nella società e per la pace tra i popoli: operino con giustizia e abbiano cura dei più fragili. Preghiamo.',
      'Assemblea: Ascoltaci, Signore.',
      '',
      'Lettore: Per le persone malate, sole o in difficoltà e per quanti si prendono cura di loro: trovino vicinanza, sostegno e consolazione. Preghiamo.',
      'Assemblea: Ascoltaci, Signore.',
      '',
      'Lettore: Per la nostra comunità e per le intenzioni che portiamo nel cuore: sappiamo vivere ciò che celebriamo e servire con gioia. Preghiamo.',
      'Assemblea: Ascoltaci, Signore.',
      '',
      'Sacerdote: Padre buono, accogli le preghiere che ti abbiamo affidato e accompagnaci nel cammino. Per Cristo nostro Signore.',
      'Assemblea: Amen.',
    ].join('\n');
  }

  async function loadFaithfulPrayer(date) {
    const request = ++prayerRequest;
    prayerDate = '';
    prayerRevision = 0;
    faithfulText.value = defaultFaithfulPrayer();
    faithfulStatus.textContent = 'Caricamento delle intenzioni condivise…';
    try {
      const response = await fetch(apiBase + '/api/liturgy/prayer?date=' + date.replace(/-/g, ''), {
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('Lettura delle intenzioni non riuscita (HTTP ' + response.status + ').');
      const data = await response.json();
      if (request !== prayerRequest) return;
      prayerDate = date;
      prayerRevision = data.revision;
      faithfulText.value = data.text || defaultFaithfulPrayer();
      faithfulStatus.textContent = data.revision
        ? 'Intenzioni condivise per ' + formatDate(date) + '.'
        : 'Bozza originale pronta: salvala per condividerla con gli altri capi.';
    } catch (error) {
      if (request === prayerRequest)
        faithfulStatus.textContent = 'Impossibile caricare le intenzioni condivise: ' + error.message;
    }
  }

  async function saveFaithfulPrayer() {
    const date = dateInput.value;
    if (prayerDate !== date) {
      faithfulStatus.textContent = 'Attendi il caricamento delle intenzioni per la data selezionata.';
      return;
    }
    if (!faithfulText.value.trim()) {
      faithfulStatus.textContent = 'Inserisci almeno un’intenzione prima di salvare.';
      return;
    }
    faithfulSave.disabled = true;
    faithfulStatus.textContent = 'Salvataggio delle intenzioni condivise…';
    try {
      const response = await fetch(apiBase + '/api/liturgy/prayer?date=' + date.replace(/-/g, ''), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: faithfulText.value, revision: prayerRevision }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Salvataggio non riuscito (HTTP ' + response.status + ').');
      prayerRevision = data.revision;
      faithfulStatus.textContent = 'Preghiera dei fedeli salvata e condivisa per ' + formatDate(date) + '.';
    } catch (error) {
      faithfulStatus.textContent = 'Impossibile salvare le intenzioni: ' + error.message;
    } finally {
      faithfulSave.disabled = false;
    }
  }

  async function loadDayLiturgy(date) {
    if (liturgyRequest) liturgyRequest.abort();
    const controller = new AbortController();
    liturgyRequest = controller;
    $('messa-liturgy-status').textContent = 'Caricamento dei testi liturgici…';
    $('messa-liturgy-title').textContent = '';
    $('messa-liturgy-sections').replaceChildren();
    try {
      const response = await fetch(apiBase + '/api/liturgy?date=' + date.replace(/-/g, ''), {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('Richiesta CEI non riuscita (HTTP ' + response.status + ').');
      const data = await response.json();
      if (controller.signal.aborted) return;
      renderLiturgy(data);
    } catch (error) {
      if (error.name === 'AbortError') return;
      $('messa-liturgy-status').textContent = 'Impossibile caricare i testi CEI: ' + error.message;
    }
  }

  function updateDate() {
    const date = dateInput.value;
    const formatted = formatDate(date);
    if (!formatted) {
      $('messa-today-date').textContent = 'Seleziona una data valida per la celebrazione.';
      return;
    }
    $('messa-today-date').textContent =
      formatted.charAt(0).toLocaleUpperCase('it') + formatted.slice(1);
    $('messa-cei-link').href =
      'https://www.chiesacattolica.it/liturgia-del-giorno/?data-liturgia=' + date.replace(/-/g, '');
    loadDayLiturgy(date);
    loadFaithfulPrayer(date);
    updateLectionary();
  }

  dateInput.value = defaultLiturgyDate();
  dateInput.addEventListener('change', updateDate);
  faithfulSave.addEventListener('click', saveFaithfulPrayer);
  lectionaryDetails.addEventListener('toggle', () => {
    if (lectionaryDetails.open) updateLectionary();
  });
  missalDetails.addEventListener('toggle', () => {
    if (missalDetails.open) updateMissal();
  });
  updateDate();
  loadMassRite();

  Promise.all([
    searchFiles('Lezionario anno_a'),
    searchFiles('Lezionario anno_b'),
    searchFiles('Lezionario anno_c'),
    searchFiles('Messale Romano'),
  ])
    .then(([yearA, yearB, yearC, missalFiles]) => {
      for (const [year, files] of [['A', yearA], ['B', yearB], ['C', yearC]]) {
        const file = preferredFile(files, candidate => lectionaryYear(candidate) === year);
        if (file) lectionaries.set(year, file);
      }
      missal = preferredFile(missalFiles, file => normalized(file.name).includes('messale romano'));
      const missing = ['A', 'B', 'C'].filter(year => !lectionaries.has(year));
      if (!missal) missing.push('Messale Romano');
      filesStatus.textContent = missing.length
        ? 'Nell’archivio OneDrive mancano: ' + missing.join(', ') +
          '. Verifica che i PDF siano nella cartella Libri sincronizzata con il NAS.'
        : 'I PDF dei libri liturgici sono disponibili come riferimento completo.';
      updateLectionary();
      updateMissal();
    })
    .catch(error => {
      filesStatus.textContent = 'Non riesco a cercare i testi nell’archivio OneDrive: ' + error.message;
      lectionaryStatus.textContent = 'Lezionario non disponibile.';
      missalStatus.textContent = 'Messale non disponibile.';
    });
})();
