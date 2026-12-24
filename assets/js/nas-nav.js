document.addEventListener('DOMContentLoaded', () => {
  if (document.querySelector('#stage') ||
      new URLSearchParams(location.search).has('embed')) return;
  const header = document.querySelector('.reserved-header, .setup-header, .hd');
  if (!header || header.classList.contains('reserved-navbar')) return;
  const base = window.LIVE?.basePath ?? location.pathname.split('/area-riservata/')[0];
  const homePath = base + '/area-riservata/';
  const content = document.querySelector('#reserved-content') || document.querySelector('main');
  const isDashboard = document.body.classList.contains('dashboard-page') ||
    content?.classList.contains('dashboard-page');
  const pageHeading = isDashboard ? null : content?.querySelector('h1');
  const branchVisuals = {
    'L/C': { label: 'Branca L/C', icon: 'branca-lc-cappellino.svg' },
    'E/G': { label: 'Branca E/G', icon: 'branca-eg-tenda.svg' },
    'R/S': { label: 'Branca R/S', icon: 'branca-rs-forcola.svg' },
  };
  const normalize = pathname => pathname.replace(/index\.html$/, '').replace(/\/$/, '');
  const normalizeLinkPath = path => {
    const pathname = /^[a-z][a-z\d+.-]*:\/\//i.test(path)
      ? new URL(path).pathname
      : path.split(/[?#]/, 1)[0];
    return normalize(pathname);
  };
  const currentPath = normalize(new URL(location.protocol === 'about:' ? document.baseURI : location.href).pathname);
  const linkTo = (path, label) => {
    const link = document.createElement('a');
    link.href = path;
    link.textContent = label;
    return link;
  };
  const brand = linkTo(homePath, '');
  brand.className = 'reserved-brand';
  brand.setAttribute('aria-label', 'Home capi · Canicattini 1');
  const logo = document.createElement('img');
  logo.src = header.querySelector('img')?.src || base + '/assets/img/emblema-2colori-canicattini1.webp';
  logo.alt = '';
  const heading = document.createElement('div');
  const name = document.createElement('strong');
  name.textContent = 'Canicattini 1';
  const title = header.querySelector('h1') || document.createElement('span');
  if (!title.textContent) title.textContent = document.title.split(/[·—]/)[0].trim();
  title.className = 'reserved-title';
  const branchMarker = document.createElement('div');
  branchMarker.className = 'branch-identity-marker';
  branchMarker.hidden = true;
  const branchIcon = document.createElement('img');
  branchIcon.alt = '';
  const branchLabel = document.createElement('span');
  branchMarker.append(branchIcon, branchLabel);
  const branchHeading = document.createElement('div');
  branchHeading.className = 'branch-heading-title';
  if (pageHeading) {
    pageHeading.before(branchHeading);
    branchHeading.append(pageHeading, branchMarker);
    heading.append(name, title);
  } else if (isDashboard) {
    content?.prepend(branchMarker);
    heading.append(name, title);
  } else {
    branchHeading.classList.add('branch-heading-brand-title');
    branchHeading.append(title, branchMarker);
    heading.append(name, branchHeading);
  }
  brand.append(logo, heading);
  function updateBranchIdentity() {
    const user = window.NAS?.user;
    const branch = window.NAS?.viewAs?.target?.serviceBranch ||
      (user?.admin ? '' : user?.serviceBranch);
    const visual = branchVisuals[branch];
    if (!content || !visual) {
      if (content) delete content.dataset.branch;
      delete branchMarker.dataset.branch;
      branchMarker.hidden = true;
      return;
    }
    content.dataset.branch = branch;
    branchMarker.dataset.branch = branch;
    branchMarker.hidden = isDashboard;
    if (branchMarker.hidden) return;
    branchIcon.src = base + '/assets/img/' + visual.icon;
    branchLabel.textContent = visual.label;
  }
  updateBranchIdentity();
  window.addEventListener('nas:identitychange', updateBranchIdentity);

  const toggle = document.createElement('button');
  toggle.id = 'reserved-menu-toggle';
  toggle.className = 'reserved-menu-toggle';
  toggle.type = 'button';
  toggle.setAttribute('aria-controls', 'reserved-menu');
  toggle.innerHTML = '<span class="reserved-menu-icon" aria-hidden="true"><span></span><span></span><span></span></span><span class="reserved-menu-toggle-label">Menu</span>';
  const menu = document.createElement('div');
  menu.id = 'reserved-menu';
  menu.className = 'reserved-menu';
  const links = document.createElement('nav');
  links.className = 'reserved-links';
  links.setAttribute('aria-label', 'Navigazione area riservata');
  for (const [file, label] of [
    ['', 'Home capi'],
    ['attivita.html', 'Attività'],
    ['soci.html', 'Soci'],
    ['documenti.html', 'Documenti'],
    ['canzoniere.html', 'Canzoniere'],
  ]) {
    const link = linkTo(homePath + file, label);
    if (currentPath === normalize(link.pathname)) link.setAttribute('aria-current', 'page');
    links.append(link);
  }
  const actions = document.createElement('div');
  actions.className = 'reserved-actions';
  // Move the existing controls, not copies: authentication and page handlers keep their nodes.
  for (const child of [...header.children]) {
    if (child.matches('.brand, img, b, .sp')) continue;
    if (child.matches('.view-as-active')) continue;
    const nodes = child.matches('nav') ? [...child.children] : [child];
    for (const node of nodes) {
      if (node.matches('a') && normalize(node.pathname) === normalize(homePath)) continue;
      actions.append(node);
    }
  }
  const logout = document.querySelector('.dashboard-intro #esci');
  if (logout) actions.append(logout);
  const publicLink = [...actions.querySelectorAll('a')].find(link => normalize(link.pathname) === normalize(base + '/'));
  if (publicLink) publicLink.textContent = 'Sito pubblico';
  else actions.append(linkTo(base + '/', 'Sito pubblico'));
  const activeView = header.querySelector('.view-as-active');
  menu.append(links, actions);
  header.replaceChildren(brand, toggle, menu);
  if (activeView) header.append(activeView);
  header.classList.add('reserved-navbar');

  const compact = matchMedia('(max-width: 1024px)');
  const bottomNavBreakpoint = matchMedia('(max-width: 899px)');
  const activitiesPage = !!document.querySelector('#activities-app') ||
    currentPath === normalize(homePath + 'attivita.html');
  const membersPage = !!document.querySelector('#members-app') ||
    currentPath === normalize(homePath + 'soci.html');
  const documentsPage = !!document.querySelector('#documents-app') ||
    currentPath === normalize(homePath + 'documenti.html');
  const activitiesSectionNav = document.querySelector('#activities-app > .section-nav--dock');
  const membersSectionNav = document.querySelector('#members-section-nav-row > .section-nav--dock');
  const documentsSectionNav = document.querySelector('#documents-section-nav.section-nav--dock');
  const primaryNav = document.createElement('nav');
  primaryNav.className = 'reserved-bottom-nav';
  primaryNav.setAttribute('aria-label', 'Navigazione principale');
  primaryNav.dataset.mobileNav = 'true';
  const createIcon = name => {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.classList.add('area-icon');
    icon.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', base + '/assets/img/area-icons.svg#' + name);
    icon.append(use);
    return icon;
  };
  const more = document.createElement('details');
  more.className = 'reserved-bottom-more';
  more.dataset.navKey = 'other';
  const moreSummary = document.createElement('summary');
  moreSummary.append(createIcon('settings'), Object.assign(document.createElement('span'), { textContent: 'Altro' }));
  moreSummary.setAttribute('aria-controls', 'reserved-bottom-more-panel');
  more.append(moreSummary);
  const morePanel = document.createElement('div');
  morePanel.id = 'reserved-bottom-more-panel';
  morePanel.className = 'reserved-bottom-more-panel';
  more.append(morePanel);
  const iconForTarget = {
    'events-panel': 'calendar',
    'paths-panel': 'map',
    'tournament-panel': 'trophy',
    'members-search-panel': 'people',
    'members-units-panel': 'flag',
    'members-transfer-panel': 'transfer',
    'members-settings-panel': 'settings',
    'documents-library-panel': 'file',
    'documents-edit-panel': 'upload',
    'shared-archive-panel': 'folder',
  };
  const sourceButton = (nav, target) =>
    nav && [...nav.querySelectorAll('[data-section-target]')].find(button => button.dataset.sectionTarget === target);
  function makeSectionButton(source, target, label, section, key, iconName) {
    if (!source || source.hidden) return null;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'reserved-bottom-nav-link reserved-bottom-nav-section';
    button.dataset.navKey = key;
    button.dataset.sectionTarget = target;
    if (section) button.dataset.navSection = section;
    button.setAttribute('aria-controls', source.getAttribute('aria-controls') || target);
    button.setAttribute('aria-pressed', source.getAttribute('aria-pressed') === 'true' ? 'true' : 'false');
    button.setAttribute('aria-label', source.textContent.trim() || label);
    button.append(createIcon(iconName || iconForTarget[target] || 'settings'),
      Object.assign(document.createElement('span'), { textContent: label }));
    button.classList.add(section && key === section ? 'section' : 'sub');
    if (source.getAttribute('aria-pressed') === 'true') button.setAttribute('aria-current', 'page');
    button.addEventListener('click', () => {
      source.closest('[data-section-nav]')?.dispatchEvent(
        new CustomEvent('section-select', { detail: target }));
      more.open = false;
    });
    return button;
  }
  const pageLink = (path, label, icon, key, section) => {
    const link = linkTo(path, '');
    link.className = 'reserved-bottom-nav-link';
    link.dataset.navKey = key;
    if (section) {
      link.dataset.navSection = section;
      link.classList.add('section');
    }
    link.append(createIcon(icon), Object.assign(document.createElement('span'), { textContent: label }));
    if (currentPath === normalizeLinkPath(path)) link.setAttribute('aria-current', 'page');
    return link;
  };
  const makeGroup = (title, className = '') => {
    const group = document.createElement('div');
    group.className = 'reserved-bottom-nav-group' + (className ? ' ' + className : '');
    const heading = document.createElement('h2');
    heading.textContent = title;
    group.append(heading);
    return group;
  };
  const addGroupLinks = (group, items) => {
    for (const [path, label, icon] of items) {
      const link = linkTo(path, '');
      link.className = 'reserved-bottom-nav-link';
      link.dataset.navKey = label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      link.append(createIcon(icon), Object.assign(document.createElement('span'), { textContent: label }));
      if (currentPath === normalizeLinkPath(path)) {
        link.setAttribute('aria-current', 'page');
        more.dataset.current = 'true';
      }
      group.append(link);
    }
  };
  let managementGroup;
  function renderBottomNav() {
    const wasOpen = more.open;
    morePanel.replaceChildren();
    more.dataset.current = 'false';
    const items = [];
    const specialActivities = activitiesPage && activitiesSectionNav && !activitiesSectionNav.hidden;
    const specialMembers = membersPage && membersSectionNav && !membersSectionNav.hidden;
    const specialDocuments = documentsPage && documentsSectionNav && !documentsSectionNav.hidden;
    let includeMore = !specialActivities && !specialMembers;
    const primaryTargets = new Set();
    const addSection = (nav, target, label, section, key) => {
      const source = sourceButton(nav, target);
      const button = makeSectionButton(source, target, label, section, key,
        iconForTarget[target]);
      if (button) {
        items.push(button);
        primaryTargets.add(target);
      }
    };

    items.push(pageLink(homePath, 'Home', 'flag', 'home'));
    if (specialActivities) {
      addSection(activitiesSectionNav, 'events-panel', 'Attività', 'attivita', 'attivita');
      addSection(activitiesSectionNav, 'paths-panel', 'Percorsi', 'attivita', 'percorsi');
      const tournament = sourceButton(activitiesSectionNav, 'tournament-panel');
      if (tournament && !tournament.hidden)
        addSection(activitiesSectionNav, 'tournament-panel',
          tournament.querySelector('span')?.textContent.trim() || 'Olimpiadi',
          'attivita', 'olimpiadi');
      else includeMore = true;
      items.push(pageLink(homePath + 'soci.html', 'Soci', 'people', 'soci'));
    } else if (specialMembers) {
      const transfers = sourceButton(membersSectionNav, 'members-transfer-panel');
      if (transfers && !transfers.hidden) {
        addSection(membersSectionNav, 'members-search-panel', 'Soci', 'soci', 'soci');
        addSection(membersSectionNav, 'members-units-panel', 'Squadriglie', 'soci', 'squadriglie');
        addSection(membersSectionNav, 'members-transfer-panel', 'Passaggi', 'soci', 'passaggi');
        addSection(membersSectionNav, 'members-settings-panel', 'Campi', 'soci', 'campi');
      } else {
        items.push(pageLink(homePath + 'attivita.html', 'Attività', 'calendar', 'attivita'));
        addSection(membersSectionNav, 'members-search-panel', 'Soci', 'soci', 'soci');
        addSection(membersSectionNav, 'members-units-panel', 'Squadriglie', 'soci', 'squadriglie');
        addSection(membersSectionNav, 'members-settings-panel', 'Campi', 'soci', 'campi');
      }
    } else if (specialDocuments) {
      addSection(documentsSectionNav, 'documents-library-panel',
        'Documenti', 'documenti', 'documenti');
      addSection(documentsSectionNav, 'documents-edit-panel',
        'Carica / modifica', 'documenti', 'carica-modifica');
      const sharedArchive = sourceButton(documentsSectionNav, 'shared-archive-panel');
      if (sharedArchive && !sharedArchive.hidden)
        addSection(documentsSectionNav, 'shared-archive-panel',
          'Condivisi', 'documenti', 'documenti-condivisi');
    } else {
      items.push(pageLink(homePath + 'attivita.html', 'Attività', 'calendar', 'attivita'));
      items.push(pageLink(homePath + 'soci.html', 'Soci', 'people', 'soci'));
      const documentLibrary = documentsPage && sourceButton(
        document.querySelector('.section-nav--dock[data-section-nav]'), 'documents-library-panel');
      if (documentLibrary) {
        addSection(documentLibrary.closest('[data-section-nav]'), 'documents-library-panel',
          'Documenti', 'documenti', 'documenti');
      } else {
        items.push(pageLink(homePath + 'documenti.html', 'Documenti', 'file', 'documenti'));
      }
    }

    const sectionNavs = [...document.querySelectorAll('.section-nav--dock[data-section-nav]')]
      .filter(nav => !nav.hidden);
    if (!specialActivities && !specialMembers && !specialDocuments) {
      const pageSections = makeGroup('Sezioni della pagina', 'reserved-bottom-nav-page-sections');
      for (const nav of sectionNavs) {
        for (const source of nav.querySelectorAll('[data-section-target]')) {
          const target = source.dataset.sectionTarget;
          if (source.hidden || primaryTargets.has(target)) continue;
          const label = source.querySelector('span')?.textContent.trim() || source.textContent.trim();
          const button = makeSectionButton(source, target, label, '', 'page-' + target);
          if (button) pageSections.append(button);
        }
      }
      if (pageSections.children.length > 1) morePanel.append(pageSections);
    }

    if (specialDocuments) {
      const pagesGroup = makeGroup('Pagine');
      addGroupLinks(pagesGroup, [
        [homePath + 'attivita.html', 'Attività', 'calendar'],
        [homePath + 'soci.html', 'Soci', 'people'],
      ]);
      morePanel.append(pagesGroup);
    }

    const canManage = !!window.NAS?.user?.admin && !window.NAS?.viewAs?.target;
    const contentGroup = makeGroup('Contenuti');
    addGroupLinks(contentGroup, [
      ...(canManage ? [[base + '/messa', 'Messa', 'calendar']] : []),
      [homePath + 'canzoniere.html', 'Canzoniere', 'music'],
    ]);
    morePanel.append(contentGroup);
    managementGroup = makeGroup('Gestione', 'reserved-bottom-nav-management');
    addGroupLinks(managementGroup, [
      [homePath + 'assemblea/setup.html', 'Assemblea', 'people'],
      [homePath + 'foto.html', 'Album foto', 'photo'],
      [homePath + 'persone.html', 'Accessi capi', 'settings'],
      [homePath + 'statistiche.html', 'Sito e server', 'settings'],
    ]);
    morePanel.append(managementGroup);
    updateManagementAccess();

    const moreSummary = more.querySelector('summary');
    if (more.dataset.current === 'true') moreSummary.setAttribute('aria-current', 'page');
    else moreSummary.removeAttribute('aria-current');
    const canShowCanzoniereDirectly = !canManage && includeMore &&
      [...morePanel.children].filter(group => !group.hidden).length === 1 &&
      contentGroup.querySelectorAll('a').length === 1;
    if (includeMore) {
      if (canShowCanzoniereDirectly)
        items.push(pageLink(homePath + 'canzoniere.html', 'Canzoniere', 'music', 'canzoniere'));
      else items.push(more);
    }

    primaryNav.classList.toggle('reserved-bottom-nav--documents', specialDocuments);
    if (specialDocuments)
      primaryNav.style.setProperty('--reserved-bottom-nav-count', String(items.length));
    else primaryNav.style.removeProperty('--reserved-bottom-nav-count');
    const oldPositions = new Map([...primaryNav.children].map(item =>
      [item.dataset.navKey, item.getBoundingClientRect().left]));
    primaryNav.replaceChildren(...items);
    more.open = wasOpen;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (const item of items) {
        const oldLeft = oldPositions.get(item.dataset.navKey);
        const from = oldLeft === undefined
          ? { opacity: 0, transform: 'translateY(12px)' }
          : { transform: `translateX(${oldLeft - item.getBoundingClientRect().left}px)` };
        item.animate([from, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'ease-out' });
      }
    }
  }
  function updateManagementAccess() {
    const canManage = !!window.NAS?.user?.admin && !window.NAS?.viewAs?.target;
    if (managementGroup) managementGroup.hidden = !canManage;
    for (const link of document.querySelectorAll('.dashboard-navigation [data-admin-only]'))
      link.hidden = !canManage;
    for (const nav of document.querySelectorAll('.dashboard-navigation-mobile'))
      nav.classList.toggle('dashboard-navigation-mobile--compact', !canManage);
  }
  document.body.append(primaryNav);
  renderBottomNav();
  updateManagementAccess();
  window.addEventListener('nas:identitychange', renderBottomNav);
  const sectionNavObserver = new MutationObserver(renderBottomNav);
  for (const nav of document.querySelectorAll('.section-nav--dock[data-section-nav]'))
    sectionNavObserver.observe(nav, {
      attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true, subtree: true,
    });

  function updateToggleLabel() {
    const label = toggle.querySelector('.reserved-menu-toggle-label');
    const mobileActions = bottomNavBreakpoint.matches && !isDashboard;
    label.textContent = mobileActions ? 'Azioni' : 'Menu';
    toggle.setAttribute('aria-label', mobileActions ? 'Apri le azioni' : 'Apri il menu');
  }
  updateToggleLabel();
  bottomNavBreakpoint.addEventListener('change', updateToggleLabel);

  function setOpen(open, restoreFocus = false) {
    const expanded = compact.matches && open;
    toggle.setAttribute('aria-expanded', String(expanded));
    const mobileActions = bottomNavBreakpoint.matches && !isDashboard;
    toggle.setAttribute('aria-label', expanded
      ? mobileActions ? 'Chiudi le azioni' : 'Chiudi il menu'
      : mobileActions ? 'Apri le azioni' : 'Apri il menu');
    header.classList.toggle('reserved-menu-open', expanded);
    if (restoreFocus) toggle.focus();
  }
  toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'));
  menu.addEventListener('click', event => {
    if (event.target.closest('a')) setOpen(false, compact.matches);
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || toggle.getAttribute('aria-expanded') !== 'true') return;
    // Nested disclosures consume Escape first (for example "Visualizza come").
    if (event.defaultPrevented) return;
    setOpen(false, true);
  });
  document.addEventListener('click', event => {
    if (!header.contains(event.target)) setOpen(false, menu.contains(document.activeElement));
  });
  header.addEventListener('focusout', event => {
    if (event.relatedTarget && !header.contains(event.relatedTarget)) setOpen(false);
  });
  compact.addEventListener('change', () => {
    const focused = document.activeElement;
    setOpen(false, compact.matches && menu.contains(focused));
    if (!compact.matches && focused === toggle) brand.focus();
  });
  setOpen(false);
});
