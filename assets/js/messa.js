(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const accessStatus = $('messa-access-status');
  const loginLink = $('messa-login-link');
  const content = $('messa-content');
  const apiBase = window.NAS.basePath || '';
  const riteContainers = {
    intro: 'messa-intro',
    gloria: 'messa-gloria',
    word: 'messa-reading-responses',
    creed: 'messa-creed',
    offering: 'messa-offering',
    'eucharistic-preface': 'messa-eucharistic-preface',
    'eucharistic-prayer': 'messa-eucharistic-prayer',
    communion: 'messa-communion',
    conclusion: 'messa-conclusion-text',
  };
  const dailyContainers = {
    entrance: 'messa-entrance-antiphon',
    collect: 'messa-collect',
    word: 'messa-word',
    offering: 'messa-offering-prayer',
    preface: 'messa-preface',
    communion: 'messa-communion-antiphon',
    after: 'messa-after-communion',
  };
  let activeDate = '';
  let prayerDate = '';
  let prayerRevision = 0;
  let prayerRequest = 0;
  let initialized = false;

  function formatDate(value) {
    const date = new Date(value + 'T00:00:00Z');
    return new Intl.DateTimeFormat('it-IT', {
      timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    }).format(date);
  }

  function makeTextBlock(title, text, className) {
    const block = document.createElement('article');
    block.className = className || 'messa-daily-section';
    const heading = document.createElement('h3');
    heading.textContent = title;
    const paragraph = document.createElement('p');
    paragraph.textContent = text;
    block.append(heading, paragraph);
    return block;
  }

  function clearContainers(containers) {
    for (const id of Object.values(containers)) {
      const container = $(id);
      container.replaceChildren();
      container.hidden = true;
    }
  }

  function renderRite(data, title) {
    for (const section of data.sections) {
      const id = riteContainers[section.id];
      if (!id) continue;
      const container = $(id);
      container.hidden = false;
      container.append(makeTextBlock(section.title, section.text, 'messa-rite-section'));
      if (section.id === 'gloria')
        container.hidden = /\b(avvento|quaresima)\b/i.test(title);
    }
  }

  function sectionGroup(title) {
    const value = String(title || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('it');
    if (value.includes('antifona') && value.includes('ingresso')) return 'entrance';
    if (value.includes('colletta')) return 'collect';
    if (value.includes('sulle offerte') || value.includes('offerte')) return 'offering';
    if (value.includes('prefazio')) return 'preface';
    if (value.includes('comunione') && value.includes('dopo')) return 'after';
    if (value.includes('comunione') && value.includes('antifona')) return 'communion';
    return 'word';
  }

  function renderLiturgy(data) {
    clearContainers(dailyContainers);
    $('messa-liturgy-status').textContent = '';
    const readings = $('messa-word');
    for (const section of data.sections) {
      const group = sectionGroup(section.title);
      const target = dailyContainers[group] ? $(dailyContainers[group]) : readings;
      target.hidden = false;
      const article = makeTextBlock(section.title, section.text, 'messa-daily-section');
      if (section.subtitle) {
        const subtitle = document.createElement('p');
        subtitle.className = 'messa-subtitle';
        subtitle.textContent = section.subtitle;
        article.insertBefore(subtitle, article.lastElementChild);
      }
      target.append(article);
    }
    if (readings.childElementCount) readings.hidden = false;
    if ($(dailyContainers.preface).childElementCount)
      $('messa-eucharistic-preface').hidden = true;
    $('messa-liturgy-status').textContent = 'Testi della domenica pronti.';
  }

  function defaultPrayer() {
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

  async function loadPrayer(date) {
    const request = ++prayerRequest;
    prayerDate = '';
    prayerRevision = 0;
    $('messa-faithful-text').value = defaultPrayer();
    $('messa-faithful-status').textContent = 'Caricamento delle intenzioni condivise…';
    try {
      const response = await fetch(apiBase + '/api/liturgy/prayer?date=' + date.replace(/-/g, ''), {
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('Lettura delle intenzioni non riuscita (HTTP ' + response.status + ').');
      const data = await response.json();
      if (request !== prayerRequest) return;
      prayerDate = date;
      prayerRevision = data.revision;
      $('messa-faithful-text').value = data.text || defaultPrayer();
      $('messa-faithful-status').textContent = data.revision
        ? 'Intenzioni condivise per ' + formatDate(date) + '.'
        : 'Bozza iniziale: salvala per condividerla con gli altri capi.';
    } catch (error) {
      if (request === prayerRequest)
        $('messa-faithful-status').textContent = 'Impossibile caricare le intenzioni condivise: ' + error.message;
    }
  }

  async function savePrayer() {
    const status = $('messa-faithful-status');
    const button = $('messa-faithful-save');
    const text = $('messa-faithful-text').value;
    if (prayerDate !== activeDate) {
      status.textContent = 'Attendi il caricamento delle intenzioni.';
      return;
    }
    if (!text.trim()) {
      status.textContent = 'Scrivi almeno un’intenzione prima di salvare.';
      return;
    }
    button.disabled = true;
    status.textContent = 'Salvataggio delle intenzioni…';
    try {
      const response = await fetch(apiBase + '/api/liturgy/prayer?date=' + activeDate.replace(/-/g, ''), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, revision: prayerRevision }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Salvataggio non riuscito (HTTP ' + response.status + ').');
      prayerRevision = data.revision;
      status.textContent = 'Preghiera dei fedeli salvata e condivisa.';
    } catch (error) {
      status.textContent = 'Impossibile salvare le intenzioni: ' + error.message;
    } finally {
      button.disabled = false;
    }
  }

  async function loadMass(date) {
    activeDate = date;
    $('messa-date').textContent = formatDate(date);
    $('messa-liturgy-status').textContent = 'Caricamento della liturgia del giorno…';
    clearContainers(riteContainers);
    clearContainers(dailyContainers);
    loadPrayer(date);
    try {
      const [riteResponse, liturgyResponse] = await Promise.all([
        fetch(apiBase + '/assets/data/messa-rito.json', { cache: 'no-store' }),
        fetch(apiBase + '/api/liturgy?date=' + date.replace(/-/g, ''), { cache: 'no-store' }),
      ]);
      if (!riteResponse.ok) throw new Error('Testi del Messale non disponibili (HTTP ' + riteResponse.status + ').');
      if (!liturgyResponse.ok) throw new Error('Testi CEI non disponibili (HTTP ' + liturgyResponse.status + ').');
      const [rite, liturgy] = await Promise.all([riteResponse.json(), liturgyResponse.json()]);
      if (!Array.isArray(rite.sections) || !rite.sections.length || !Array.isArray(liturgy.sections))
        throw new Error('I testi della celebrazione non sono completi.');
      if (activeDate !== date) return;
      renderRite(rite, liturgy.title);
      renderLiturgy(liturgy);
    } catch (error) {
      if (activeDate === date)
        $('messa-liturgy-status').textContent = 'Impossibile caricare i testi della Messa: ' + error.message;
    }
  }

  function effectiveUser() {
    return window.NAS?.viewAs?.target || window.NAS?.user || null;
  }

  function updateAccess() {
    const user = window.NAS?.user;
    const effective = effectiveUser();
    const admin = !!user?.admin && !window.NAS?.viewAs;
    const authorized = admin || !!effective &&
      ['L/C', 'E/G', 'R/S'].includes(effective.serviceBranch);
    if (!authorized) {
      content.hidden = true;
      accessStatus.hidden = false;
      accessStatus.firstChild.textContent = user
        ? 'La pagina è riservata ai capi con una branca di servizio assegnata.'
        : 'Accedi all’area riservata per seguire la Messa.';
      loginLink.hidden = !!user;
      return;
    }
    if (!admin && !window.ACTIVITIES_MODEL.massWindow()) {
      content.hidden = true;
      accessStatus.hidden = false;
      accessStatus.firstChild.textContent =
        'La Messa è disponibile da sabato alle 17:00 a domenica a mezzanotte, ora italiana. Torna nella finestra prevista.';
      loginLink.hidden = true;
      return;
    }
    accessStatus.hidden = true;
    content.hidden = false;
    const next = window.ACTIVITIES_MODEL.nextSunday(window.ACTIVITIES_MODEL.clock().date);
    if (!next) {
      $('messa-liturgy-status').textContent = 'Impossibile determinare la prossima domenica.';
      return;
    }
    if (!initialized || activeDate !== next) {
      initialized = true;
      loadMass(next);
    }
  }

  $('messa-faithful-save').addEventListener('click', savePrayer);
  updateAccess();
  window.setInterval(updateAccess, 30000);
})();
