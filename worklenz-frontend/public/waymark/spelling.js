(() => {
  const fields = 'input[spellcheck="true"], textarea[spellcheck="true"]';
  const wordPattern = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;
  const latinWord = /^\p{Script=Latin}+(?:['’]\p{Script=Latin}+)*$/u;
  const menu = document.createElement("div");
  menu.className = "menu-panel spelling-menu";
  menu.setAttribute("popover", "auto");
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", "Spelling suggestions");
  menu.tabIndex = -1;
  let active;

  function closeMenu() {
    active?.request.abort();
    active = null;
    if (menu.matches(":popover-open")) menu.hidePopover();
  }

  function wordAt(value, offset) {
    for (const match of value.matchAll(wordPattern)) {
      const word = match[0];
      const from = match.index;
      const to = from + word.length;
      if (from > offset) break;
      if (offset <= to && word.length <= 45 && latinWord.test(word)) return { word, from, to };
    }
  }

  function placeMenu(x, y) {
    menu.style.left = `${Math.max(6, Math.min(x, innerWidth - menu.offsetWidth - 6))}px`;
    menu.style.top = `${Math.max(6, Math.min(y, innerHeight - menu.offsetHeight - 6))}px`;
  }

  function replaceWord(entry, suggestion) {
    const { field, original, from, to } = entry;
    closeMenu();
    if (!field.isConnected || field.value !== original) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(from, to);
    // Use the browser's edit history when supported. The input event saves inline notes.
    if (!document.execCommand("insertText", false, suggestion)) {
      field.setRangeText(suggestion, from, to, "end");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  async function openMenu(field, match, x, y, keyboard) {
    closeMenu();
    const request = new AbortController();
    const entry = { ...match, field, original: field.value, request };
    active = entry;
    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.textContent = "Checking spelling…";
    menu.replaceChildren(status);
    (field.closest("dialog") ?? document.body).append(menu);
    menu.showPopover();
    placeMenu(x, y);
    if (keyboard) menu.focus({ preventScroll: true });
    try {
      const response = await fetch("/api/spelling", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ word: match.word }),
        signal: request.signal,
      });
      if (!response.ok) throw new Error("Spelling lookup failed.");
      const { suggestions } = await response.json();
      if (active !== entry || !menu.matches(":popover-open")) return;
      const buttons = [];
      for (const suggestion of suggestions) {
        if (field.maxLength >= 0 && entry.original.length - match.word.length + suggestion.length > field.maxLength) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = suggestion;
        button.addEventListener("click", () => replaceWord(entry, suggestion));
        buttons.push(button);
      }
      if (buttons.length) {
        menu.replaceChildren(...buttons);
        if (keyboard && document.activeElement === menu) buttons[0].focus({ preventScroll: true });
      } else status.textContent = "No spelling suggestions.";
    } catch {
      if (active !== entry || !menu.matches(":popover-open")) return;
      status.textContent = "Spelling suggestions are unavailable.";
    }
    placeMenu(x, y);
  }

  document.addEventListener("contextmenu", (event) => {
    const field = event.target.closest(fields);
    if (!field || field.readOnly || field.disabled || event.shiftKey) return;
    const caret = document.caretPositionFromPoint?.(event.clientX, event.clientY);
    if (caret?.offsetNode !== field) return;
    const match = wordAt(field.value, caret.offset);
    if (!match) return;
    event.preventDefault();
    void openMenu(field, match, event.clientX, event.clientY, false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.matches(":popover-open")) {
      const field = active?.field;
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      field?.focus({ preventScroll: true });
      return;
    }
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    const field = event.target.closest(fields);
    if (!field || field.readOnly || field.disabled) return;
    const match = wordAt(field.value, field.selectionStart);
    if (!match) return;
    const rect = field.getBoundingClientRect();
    event.preventDefault();
    event.stopPropagation();
    void openMenu(field, match, rect.left, rect.bottom, true);
  }, true);

  document.addEventListener("input", (event) => {
    if (event.target === active?.field) closeMenu();
  });
  document.addEventListener("close", (event) => {
    if (event.target.contains(active?.field ?? null)) closeMenu();
  }, true);
  menu.addEventListener("toggle", () => {
    if (!menu.matches(":popover-open")) closeMenu();
  });
})();
