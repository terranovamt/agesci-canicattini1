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
  const yearSelect = $('messa-lectionary-year');
  const lectionaryDetails = $('messa-lectionary-details');
  const lectionaryReader = $('messa-lectionary-reader');
  const lectionaryOpen = $('messa-lectionary-open');
  const lectionaryStatus = $('messa-lectionary-status');
  const missalDetails = $('messa-missal-details');
  const missalReader = $('messa-missal-reader');
  const missalOpen = $('messa-missal-open');
  const missalStatus = $('messa-missal-status');
  const filesStatus = $('messa-files-status');
  const lectionaries = new Map();
  let missal;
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
    const index = ((startYear - 2022) % 3 + 3) % 3;
    return ['A', 'B', 'C'][index];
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
      status.textContent = 'Testo integrale pronto nel lettore qui sotto.';
    } catch (error) {
      if (reader.dataset.loadingUrl === url)
        status.textContent = 'Impossibile aprire il PDF: ' + error.message;
    } finally {
      if (reader.dataset.loadingUrl === url) delete reader.dataset.loadingUrl;
    }
  }

  function updateLectionary() {
    const date = dateInput.value;
    const cycle = yearSelect.value === 'auto' ? cycleForDate(date) : yearSelect.value;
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
    updateLectionary();
  }

  dateInput.value = defaultLiturgyDate();
  dateInput.addEventListener('change', updateDate);
  yearSelect.addEventListener('change', updateLectionary);
  lectionaryDetails.addEventListener('toggle', () => {
    if (lectionaryDetails.open) updateLectionary();
  });
  missalDetails.addEventListener('toggle', () => {
    if (missalDetails.open) updateMissal();
  });
  updateDate();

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
        : 'Le letture e il Messale sono pronti. Apri una sezione per leggere il PDF integrale qui.';
      updateLectionary();
      updateMissal();
    })
    .catch(error => {
      filesStatus.textContent = 'Non riesco a cercare i testi nell’archivio OneDrive: ' + error.message;
      lectionaryStatus.textContent = 'Lezionario non disponibile.';
      missalStatus.textContent = 'Messale non disponibile.';
    });
})();
