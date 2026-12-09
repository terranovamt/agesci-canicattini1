(function () {
  const paths = {
    more: "M4 12h.01M12 12h.01M20 12h.01",
    open: "M14 3h7v7m0-7L10 14M10 5H4v15h15v-6",
    edit: "m15 4 5 5M4 20l5-1L21 7l-4-4L5 15l-1 5Z",
    delete: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
    download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
    upload: "M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5",
    move: "M13 20H3V5h6l3 3h9v4m-7 5h8m-4-4 4 4-4 4",
    publish: "M14 21a9 9 0 1 1 7-9M3 9h18M3 15h10M12 3a18 18 0 0 0 0 18m0-18a18 18 0 0 1 3 9M18 15v6m-3-3h6",
    unpublish: "M14 21a9 9 0 1 1 7-9M3 9h18M3 15h10M12 3a18 18 0 0 0 0 18m0-18a18 18 0 0 1 3 9M15 18h6",
    folder: "M21 9v11H3V5h6l3 4h9ZM12 12v5m-2.5-2.5h5",
    add: "M14 3H5v18h14V8l-5-5Zm0 0v5h5M12 12v6m-3-3h6",
    reload: "M20 10a8 8 0 1 0-1 8M20 3v7h-7",
    search: "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 6 6",
  };
  let active = null, nextId = 0;

  function icon(element, name) {
    if (!paths[name]) throw new Error("Icona documento sconosciuta: " + name);
    const label = element.getAttribute("aria-label") || element.textContent.trim();
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    path.setAttribute("d", paths[name]);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", name === "more" ? "3" : "1.8");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    element.replaceChildren(svg);
    element.classList.add("document-icon-action");
    element.dataset.documentIcon = name;
    element.setAttribute("aria-label", label);
    element.title = label;
    return element;
  }

  function close(restoreFocus = false) {
    if (!active) return;
    const { trigger, popup } = active;
    active = null;
    popup.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    if (restoreFocus && trigger.isConnected) trigger.focus({ preventScroll: true });
  }

  function menu(label, actions) {
    const container = document.createElement("div");
    container.className = "document-menu-wrap";
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "document-menu-toggle";
    trigger.setAttribute("aria-label", "Azioni per " + label);
    icon(trigger, "more");
    const popup = document.createElement("div");
    popup.className = "document-action-menu";
    popup.id = "document-menu-" + ++nextId;
    popup.hidden = true;
    popup.setAttribute("role", "menu");
    popup.setAttribute("aria-label", "Azioni per " + label);
    popup.setAttribute("aria-orientation", "horizontal");
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-controls", popup.id);
    for (const action of actions) {
      action.setAttribute("role", "menuitem");
      action.tabIndex = -1;
      const run = action.onclick;
      action.onclick = async (event) => {
        close(true);
        if (run) await run(event);
        const focus = document.activeElement;
        if (trigger.isConnected && !trigger.disabled && (focus === document.body || focus.closest("dialog:not([open])")))
          trigger.focus({ preventScroll: true });
      };
      popup.append(action);
    }
    function show(last = false) {
      if (trigger.disabled) return;
      close();
      active = { trigger, popup, container };
      trigger.setAttribute("aria-expanded", "true");
      popup.hidden = false;
      const rect = trigger.getBoundingClientRect();
      const width = document.documentElement.clientWidth, height = document.documentElement.clientHeight;
      const top = rect.bottom + 4 + popup.offsetHeight <= height - 12
        ? rect.bottom + 4 : rect.top - popup.offsetHeight - 4;
      popup.style.left = Math.max(12, Math.min(rect.right - popup.offsetWidth, width - popup.offsetWidth - 12)) + "px";
      popup.style.top = Math.max(12, Math.min(top, height - popup.offsetHeight - 12)) + "px";
      (last ? actions.at(-1) : actions[0]).focus({ preventScroll: true });
    }
    trigger.onclick = () => active?.trigger === trigger ? close(true) : show();
    trigger.onkeydown = (event) => {
      if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
      event.preventDefault();
      show(event.key === "ArrowUp");
    };
    popup.onkeydown = (event) => {
      const index = actions.indexOf(document.activeElement);
      let next;
      if (["ArrowDown", "ArrowRight"].includes(event.key)) next = (index + 1) % actions.length;
      else if (["ArrowUp", "ArrowLeft"].includes(event.key)) next = (index - 1 + actions.length) % actions.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = actions.length - 1;
      else if (event.key === "Escape" || event.key === "Tab") {
        if (event.key === "Escape") event.preventDefault();
        close(true);
        return;
      } else return;
      event.preventDefault();
      actions[next].focus();
    };
    container.onfocusout = (event) => {
      if (active?.container === container && !container.contains(event.relatedTarget)) close();
    };
    container.append(trigger, popup);
    return container;
  }

  document.addEventListener("click", (event) => {
    if (active && !active.container.contains(event.target)) close();
  });
  addEventListener("resize", () => close());
  addEventListener("scroll", (event) => {
    if (active && !active.popup.contains(event.target)) close();
  }, true);
  document.querySelectorAll("[data-document-icon]").forEach(element => icon(element, element.dataset.documentIcon));
  window.DOCUMENT_ACTIONS = { icon, menu, close };
})();
