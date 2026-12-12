(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const accessStatus = $('messa-access-status');
  const availabilityMessage = $('messa-availability-message');
  const content = $('messa-content');
  const prayerReadonly = $('messa-faithful-readonly');
  const readingTools = $('messa-reading-tools');
  const readingMenu = $('messa-reading-menu');
  const readingMenuToggle = $('messa-reading-menu-toggle');
  const smallerTextButton = $('messa-reading-smaller');
  const largerTextButton = $('messa-reading-larger');
  const apiBase = window.NAS?.basePath || '';
  const riteContainers = {
    intro: 'messa-intro',
    gloria: 'messa-gloria',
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
  let prayerRequest = 0;
  let initialized = false;
  let fontScale = 1;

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

  function renderPsalmResponse(paragraph, text) {
    paragraph.replaceChildren();
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    let verse = null;
    let verseLineCount = 0;
    const finishVerse = () => {
      if (!verse) return;
      paragraph.append(verse);
      verse = null;
      verseLineCount = 0;
    };
    const appendVerseLine = (line, trailingResponse) => {
      if (!verse) {
        verse = document.createElement('span');
        verse.className = 'messa-psalm-verse';
      }
      if (verseLineCount) verse.append(document.createElement('br'));
      if (trailingResponse) {
        const bold = document.createElement('strong');
        bold.className = 'messa-psalm-response';
        bold.textContent = trailingResponse[3];
        verse.append(document.createTextNode(trailingResponse[1] + trailingResponse[2]), bold);
      } else {
        verse.append(document.createTextNode(line));
      }
      verseLineCount++;
    };

    for (const line of lines) {
      if (!line.trim()) {
        finishVerse();
        continue;
      }
      const refrain = line.match(/^\s*R\.\s*.*$/i);
      if (refrain) {
        finishVerse();
        const response = document.createElement('span');
        response.className = 'messa-psalm-refrain';
        const bold = document.createElement('strong');
        bold.className = 'messa-psalm-response';
        bold.textContent = line;
        response.append(bold);
        paragraph.append(response);
        continue;
      }
      appendVerseLine(line, line.match(/^(.*?)(\s+)(R\.)$/i));
      if (/\s+R\.$/i.test(line)) finishVerse();
    }
    finishVerse();
  }

  function prepareReadingArticle(article, section) {
    const body = article.lastElementChild;
    body.className = 'messa-reading-body';
    if (section.subtitle) {
      const theme = document.createElement('p');
      theme.className = 'messa-reading-theme';
      theme.textContent = section.subtitle;
      article.insertBefore(theme, body);
    }
    const title = section.title.trim();
    const readingKind = /^(prima|seconda)\s+lettura$/i.exec(title)?.[1]?.toLocaleLowerCase('it');
    const isGospel = /^vangelo$/i.test(title);
    if (!readingKind && !isGospel) return null;

    const lines = String(section.text || '').replace(/\r/g, '').split('\n');
    let source = '';
    let reference = '';
    if (/^(?:Dal|Dalla|Dallo|Dagli|Dalle|Dai)\s/i.test(lines[0] || ''))
      source = lines.shift().trim();
    if (/^(?:[1-3]\s*)?[A-ZÀ-ÖØ-Þ][A-Za-zÀ-ÖØ-öø-ÿ.]*\s+\d/.test(lines[0] || ''))
      reference = lines.shift().trim();

    for (const [className, value] of [
      ['messa-reading-source', source],
      ['messa-reading-reference', reference],
    ]) {
      if (!value) continue;
      const metadata = document.createElement('p');
      metadata.className = className;
      metadata.textContent = value;
      article.insertBefore(metadata, body);
    }
    let bodyText = lines.join('\n');
    const ending = isGospel ? 'Parola del Signore.' : 'Parola di Dio.';
    bodyText = bodyText.replace(/\s*Parola (?:di Dio|del Signore)\.?\s*$/i, '').trimEnd();
    body.textContent = bodyText;
    return { kind: isGospel ? 'gospel' : 'reading', ending, source };
  }

  function extractWordAcclamations(section) {
    const text = String(section?.text || '').replace(/\r/g, '');
    const readEnd = /Al termine della prima lettura e della seconda lettura:\s*([\s\S]*?)(?=\n\s*Al Vangelo:)/i.exec(text);
    const gospelStart = /Al Vangelo:\s*([\s\S]*?)(?=\n\s*Al termine:)/i.exec(text);
    const gospelEnd = /Al termine:\s*([\s\S]*?)(?=\n\s*Seguono\b)/i.exec(text);
    const homily = /Seguono\b[\s\S]*$/i.exec(text);
    if (!readEnd || !gospelStart || !gospelEnd || !homily)
      throw new Error('Le acclamazioni della Liturgia della Parola non sono complete.');
    return {
      readingEnd: readEnd[1].trim(),
      gospelStart: 'Al Vangelo:\n' + gospelStart[1].trim(),
      gospelEnd: 'Al termine:\n' + gospelEnd[1].trim(),
      homily: homily[0].trim(),
    };
  }

  function appendReadingAcclamation(container, text, roleCounts) {
    const dialogue = document.createElement('div');
    dialogue.className = 'messa-reading-acclamation';
    renderRiteText(dialogue, { id: 'word', text }, roleCounts);
    container.append(dialogue);
  }

  function clearContainers(containers) {
    for (const id of Object.values(containers)) {
      const container = $(id);
      container.replaceChildren();
      container.hidden = true;
    }
  }

  function speakerOf(line) {
    const match = line.match(/^(Il diacono o il sacerdote|Il sacerdote|Sacerdote|Lettore|Assemblea|Tutti|Chi riceve la comunione)\s*:\s*/i);
    if (!match) return null;
    const key = match[1].toLocaleLowerCase('it').replace(/^il /, '');
    const label = {
      'diacono o il sacerdote': 'Celebrante',
      sacerdote: 'Celebrante',
      lettore: 'Lettore',
      assemblea: 'Assemblea',
      tutti: 'Assemblea',
      'chi riceve la comunione': 'Chi riceve la Comunione',
    }[key];
    return { label, text: line.slice(match[0].length).trim() };
  }

  function appendTurn(container, role, lines, roleCounts, options) {
    const settings = options || {};
    const turn = document.createElement('p');
    const isAssembly = ['Assemblea', 'Chi riceve la Comunione'].includes(role);
    const text = lines.join('\n');
    turn.className = 'messa-turn messa-turn--' +
      (isAssembly ? 'assembly' : role === 'Lettore' ? 'reader' : 'minister') +
      (isAssembly && (settings.boldAssembly || text.length <= 80) ? ' messa-turn--response' : '');
    const speaker = document.createElement('span');
    speaker.className = 'messa-turn-speaker';
    const key = isAssembly ? 'assembly' : role === 'Celebrante' ? 'celebrant' : role;
    const count = roleCounts[key] || 0;
    const shortLabel = key === 'assembly' ? 'A -' :
      key === 'celebrant' ? 'C -' : role === 'Lettore' ? 'L -' : role + ':';
    const label = settings.shortLabels ? shortLabel :
      key === 'assembly' ? (count ? 'A -' : 'Assemblea:') :
        key === 'celebrant' ? (count ? 'C -' : 'Celebrante:') : role + ':';
    speaker.textContent = label;
    roleCounts[key] = count + 1;
    turn.append(speaker, document.createTextNode(' ' + text));
    container.append(turn);
  }

  function appendRubric(container, text, isPause) {
    const rubric = document.createElement('p');
    rubric.className = isPause ? 'messa-rubric messa-rubric--pause' : 'messa-rubric';
    rubric.textContent = text;
    container.append(rubric);
  }

  function renderRiteText(container, section, roleCounts) {
    const defaultRole = ['gloria', 'creed'].includes(section.id) ? 'Assemblea' :
      section.id === 'eucharistic-prayer' ? 'Celebrante' : '';
    const paragraphs = String(section.text || '').replace(/\r/g, '').split(/\n\s*\n/);
    for (const paragraph of paragraphs) {
      const dialogue = container;
      let activeRole = '';
      let activeLines = [];
      const flush = () => {
        if (activeRole && activeLines.length) appendTurn(dialogue, activeRole, activeLines, roleCounts);
        activeRole = '';
        activeLines = [];
      };
      for (const sourceLine of paragraph.split('\n')) {
        const line = sourceLine.trim();
        if (!line) continue;
        if (/^Breve silenzio\.?$/i.test(line)) {
          flush();
          appendRubric(dialogue, line, true);
          continue;
        }
        if (/^Invocazioni:$/i.test(line)) {
          flush();
          appendRubric(dialogue, 'Invocazioni', false);
          continue;
        }
        const parts = line.split(/\s+[—–]\s+(?=(?:Assemblea|Tutti):)/i);
        for (let index = 0; index < parts.length; index++) {
          const part = parts[index].trim();
          const speaker = speakerOf(part);
          const role = speaker?.label ||
            (parts.length > 1 && index === 0 ? 'Celebrante' : defaultRole);
          const words = speaker ? speaker.text : part;
          if (/^(Al termine|Al Vangelo|Seguono|Si dice)\b/i.test(words)) {
            flush();
            appendRubric(dialogue, words, false);
          } else if (role) {
            if (activeRole && activeRole !== role) flush();
            activeRole = role;
            activeLines.push(words);
          } else {
            flush();
            appendRubric(dialogue, words, false);
          }
        }
      }
      flush();
    }
  }

  function renderFaithfulPrayer(text) {
    prayerReadonly.replaceChildren();
    const roleCounts = Object.create(null);
    const paragraphs = String(text || '').replace(/\r/g, '').split(/\n\s*\n/);
    for (const paragraph of paragraphs) {
      let activeRole = '';
      let activeLines = [];
      const flush = () => {
        if (activeRole && activeLines.length)
          appendTurn(prayerReadonly, activeRole, activeLines, roleCounts, { shortLabels: true, boldAssembly: true });
        activeRole = '';
        activeLines = [];
      };
      for (const sourceLine of paragraph.split('\n')) {
        const line = sourceLine.trim();
        if (!line) continue;
        const speaker = speakerOf(line);
        if (!speaker) {
          flush();
          const note = document.createElement('p');
          note.className = 'messa-faithful-note';
          note.textContent = line;
          prayerReadonly.append(note);
          continue;
        }
        if (activeRole && activeRole !== speaker.label) flush();
        activeRole = speaker.label;
        activeLines.push(speaker.text);
      }
      flush();
    }
  }

  function gospelAcclamationFor(source, text) {
    const match = String(source || '').match(/^Dal Vangelo secondo\s+(.+?)(?:\s+\([^)]*\))?\.?$/i);
    if (!match) throw new Error('Non è stato possibile identificare l’autore del Vangelo.');
    const acclamation = String(text || '').replace(/\bsecondo N\.?/i, 'secondo ' + match[1].trim() + '.');
    if (acclamation === text) throw new Error('Il testo dell’acclamazione al Vangelo non contiene il segnaposto previsto.');
    return acclamation;
  }

  function renderRite(data, title) {
    const roleCounts = Object.create(null);
    let wordSection = null;
    for (const section of data.sections) {
      if (section.id === 'word') {
        wordSection = section;
        continue;
      }
      const id = riteContainers[section.id];
      if (!id) continue;
      const container = $(id);
      container.hidden = false;
      const article = document.createElement('article');
      article.className = 'messa-rite-section';
      const heading = document.createElement('h3');
      heading.textContent = section.title;
      const text = document.createElement('div');
      text.className = 'messa-rite-text';
      renderRiteText(text, section, roleCounts);
      article.append(heading, text);
      container.append(article);
      if (section.id === 'gloria')
        container.hidden = /\b(avvento|quaresima)\b/i.test(title);
    }
    return { roleCounts, wordAcclamations: extractWordAcclamations(wordSection) };
  }

  function sectionGroup(title) {
    const value = String(title || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('it');
    if (value.includes('antifona') && value.includes('ingresso')) return 'entrance';
    if (value === 'antifona') return 'entrance';
    if (value.includes('colletta')) return 'collect';
    if (value.includes('sulle offerte') || value.includes('offerte')) return 'offering';
    if (value.includes('prefazio')) return 'preface';
    if (value.includes('comunione') && value.includes('dopo')) return 'after';
    if (value.includes('comunione') && value.includes('antifona')) return 'communion';
    return 'word';
  }

  function makeCollectArticle(text) {
    const article = makeTextBlock('Orazione colletta', '', 'messa-daily-section');
    const [opening, ...alternatives] = String(text || '').split(/\s+Oppure\s*:\s*/i);
    const prayer = article.querySelector('p');
    prayer.className = 'messa-collect-prayer';
    prayer.textContent = opening.trim();
    for (const alternative of alternatives) {
      const label = document.createElement('p');
      label.className = 'messa-collect-option-label';
      label.textContent = 'Oppure';
      const text = document.createElement('p');
      text.className = 'messa-collect-alternative';
      text.textContent = alternative.trim();
      article.append(label, text);
    }
    return article;
  }

  function renderLiturgy(data, riteRendering) {
    clearContainers(dailyContainers);
    $('messa-liturgy-status').textContent = '';
    const readings = $('messa-word');
    for (const section of data.sections) {
      const group = sectionGroup(section.title);
      const target = dailyContainers[group] ? $(dailyContainers[group]) : readings;
      target.hidden = false;
      const title = group === 'entrance' ? 'Antifona d’ingresso' : section.title;
      const article = group === 'collect'
        ? makeCollectArticle(section.text)
        : makeTextBlock(title, section.text, 'messa-daily-section');
      const reading = group !== 'collect' ? prepareReadingArticle(article, section) : null;
      if (reading?.kind === 'gospel')
        appendReadingAcclamation(readings,
          gospelAcclamationFor(reading.source, riteRendering.wordAcclamations.gospelStart), riteRendering.roleCounts);
      if (/salmo responsoriale/i.test(section.title))
        renderPsalmResponse(article.lastElementChild, section.text);
      if (reading?.kind === 'reading')
        appendReadingAcclamation(article, riteRendering.wordAcclamations.readingEnd, riteRendering.roleCounts);
      if (reading?.kind === 'gospel') {
        appendReadingAcclamation(article, riteRendering.wordAcclamations.gospelEnd, riteRendering.roleCounts);
        appendReadingAcclamation(article, riteRendering.wordAcclamations.homily, riteRendering.roleCounts);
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
    const text = defaultPrayer();
    renderFaithfulPrayer(text);
    $('messa-faithful-status').textContent = 'Caricamento delle intenzioni condivise…';
    try {
      const response = await fetch(apiBase + '/api/liturgy/prayer?date=' + date.replace(/-/g, ''), {
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('Lettura delle intenzioni non riuscita (HTTP ' + response.status + ').');
      const data = await response.json();
      if (request !== prayerRequest) return;
      const text = data.text || defaultPrayer();
      renderFaithfulPrayer(text);
      $('messa-faithful-status').textContent = data.revision
        ? 'Intenzioni condivise per ' + formatDate(date) + '.'
        : 'Proposta di preghiera per questa domenica.';
    } catch (error) {
      if (request === prayerRequest) {
        renderFaithfulPrayer(defaultPrayer());
        $('messa-faithful-status').textContent = 'Impossibile caricare le intenzioni condivise: ' + error.message;
      }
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
      const riteRendering = renderRite(rite, liturgy.title);
      renderLiturgy(liturgy, riteRendering);
    } catch (error) {
      if (activeDate === date) {
        $('messa-liturgy-status').classList.remove('messa-status--quiet');
        $('messa-liturgy-status').textContent = 'Impossibile caricare i testi della Messa: ' + error.message;
      }
    }
  }

  function setReadingMenu(open) {
    readingMenu.hidden = !open;
    readingMenuToggle.setAttribute('aria-expanded', String(open));
    readingMenuToggle.setAttribute('aria-label', open ? 'Chiudi le opzioni di lettura' : 'Apri le opzioni di lettura');
  }

  function changeFontScale(amount) {
    fontScale = Math.min(1.4, Math.max(0.8, Math.round((fontScale + amount) * 10) / 10));
    content.style.setProperty('--messa-font-scale', String(fontScale));
    smallerTextButton.disabled = fontScale <= 0.8;
    largerTextButton.disabled = fontScale >= 1.4;
  }

  readingMenuToggle.addEventListener('click', () => setReadingMenu(readingMenu.hidden));
  smallerTextButton.addEventListener('click', () => changeFontScale(-0.1));
  largerTextButton.addEventListener('click', () => changeFontScale(0.1));
  document.addEventListener('click', event => {
    if (!readingTools.contains(event.target)) setReadingMenu(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !readingMenu.hidden) {
      setReadingMenu(false);
      readingMenuToggle.focus();
    }
  });

  function updateAccess() {
    const user = window.NAS?.user;
    const admin = !!user?.admin && !window.NAS?.viewAs;
    const available = admin || window.ACTIVITIES_MODEL.massWindow();
    if (!available) {
      content.hidden = true;
      readingTools.hidden = true;
      setReadingMenu(false);
      accessStatus.hidden = false;
      availabilityMessage.textContent =
        'La Messa sarà disponibile qui da sabato alle 17:00 a domenica a mezzanotte, ora italiana.';
      return;
    }
    accessStatus.hidden = true;
    readingTools.hidden = false;
    content.hidden = false;
    const next = window.ACTIVITIES_MODEL.nextSunday(window.ACTIVITIES_MODEL.clock().date);
    if (!next) {
      $('messa-liturgy-status').classList.remove('messa-status--quiet');
      $('messa-liturgy-status').textContent = 'Impossibile determinare la prossima domenica.';
      return;
    }
    if (!initialized || activeDate !== next) {
      initialized = true;
      loadMass(next);
    }
  }

  updateAccess();
  window.setInterval(updateAccess, 30000);
})();
