(function () {
  'use strict';
  function mount(nav) {
    const buttons = [...nav.querySelectorAll('[data-section-target]')];
    const panels = buttons.map(button => document.getElementById(button.dataset.sectionTarget));
    const media = nav.hasAttribute('data-section-mobile') ? matchMedia(nav.getAttribute('data-section-mobile') || '(max-width: 760px)') : null;
    let selected = 0;
    function syncBottomNav() {
      if (!nav.classList.contains('section-nav--dock')) return;
      const activeId = panels[selected].id;
      for (const button of document.querySelectorAll('.reserved-bottom-nav [data-section-target]')) {
        const active = button.dataset.sectionTarget === activeId;
        button.setAttribute('aria-controls', button.dataset.sectionTarget);
        button.setAttribute('aria-pressed', String(active));
        if (active) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
      }
    }
    function select(index, focus = false, writeHash = true) {
      selected = index;
      buttons.forEach((button, i) => {
        button.setAttribute('aria-pressed', String(i === selected));
        button.setAttribute('aria-controls', panels[i].id);
        panels[i].hidden = (!media || media.matches) && i !== selected;
      });
      syncBottomNav();
      if (writeHash && nav.classList.contains('section-nav--dock') &&
          location.hash !== '#' + panels[selected].id) {
        if (location.protocol === 'about:') location.hash = panels[selected].id;
        else history.replaceState(history.state, '', location.pathname + location.search + '#' + panels[selected].id);
      }
      if (focus) buttons[selected].focus();
    }
    buttons.forEach((button, index) => {
      button.onclick = () => {
        select(index);
        if (nav.classList.contains('section-nav--dock') &&
            getComputedStyle(nav).position === 'fixed' && panels[index].getBoundingClientRect().top < 0)
          window.scrollTo(0, 0);
      };
    });
    let revealingInvalid = false;
    panels.forEach((panel, index) => {
      panel.addEventListener('invalid', () => {
        if (revealingInvalid) return;
        revealingInvalid = true;
        queueMicrotask(() => { revealingInvalid = false; });
        select(index);
      }, true);
    });
    if (media) media.addEventListener('change', () => select(selected));
    const hashTarget = location.hash.slice(1);
    const hashIndex = buttons.findIndex((button, index) =>
      !button.hidden && panels[index].id === hashTarget);
    select(hashIndex >= 0 ? hashIndex : 0, false, false);
    nav.hidden = false;
    nav.addEventListener('section-select', event => {
      const index = buttons.findIndex((button, i) =>
        !button.hidden && panels[i].id === event.detail);
      if (index >= 0) select(index);
    });
    window.addEventListener('hashchange', () => {
      const index = buttons.findIndex((button, i) =>
        !button.hidden && panels[i].id === location.hash.slice(1));
      if (index >= 0) select(index, false, false);
    });
  }
  document.querySelectorAll('[data-section-nav]').forEach(mount);
})();
