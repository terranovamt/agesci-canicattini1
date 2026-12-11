(function () {
  'use strict';
  const links = document.querySelectorAll('[data-messa-link]');
  const activities = window.ACTIVITIES_MODEL;
  if (!activities) throw new Error('Modello attività non caricato per la voce Messa');

  function updateVisibility() {
    const admin = !!window.NAS?.user?.admin && !window.NAS?.viewAs;
    const visible = admin || activities.massWindow();
    for (const link of links) link.hidden = !visible;
  }

  updateVisibility();
  window.addEventListener('nas:identitychange', updateVisibility);
  window.setInterval(updateVisibility, 30000);
})();
