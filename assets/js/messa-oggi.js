(function () {
  'use strict';
  const user = window.NAS?.user;
  const authorized = !!user && (user.admin || ['L/C', 'E/G', 'R/S'].includes(user.serviceBranch));
  if (!authorized) {
    document.getElementById('messa-access-status').textContent =
      'Accedi all’area riservata con una branca di servizio assegnata.';
    return;
  }
  if (!user.admin && !window.ACTIVITIES_MODEL.massWindow()) {
    document.getElementById('messa-access-status').textContent =
      'La guida Messa oggi è disponibile da sabato alle 17:00 a domenica a mezzanotte, ora italiana.';
    return;
  }
  document.getElementById('messa-access-status').hidden = true;
  document.getElementById('reserved-content').hidden = false;
  const now = new Date();
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map(part => [part.type, part.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const formatted = new Intl.DateTimeFormat('it-IT', {
    timeZone: 'Europe/Rome', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(now);
  document.getElementById('messa-today-date').textContent =
    formatted.charAt(0).toLocaleUpperCase('it') + formatted.slice(1);
  document.getElementById('messa-cei-link').href =
    `https://www.chiesacattolica.it/liturgia-del-giorno/?data-liturgia=${date.replace(/-/g, '')}`;
})();
