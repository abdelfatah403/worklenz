const $ = (id) => document.getElementById(id);
const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const { nodeWidth, nodeHeight, nodeSizeLimits, mediaSize, nodeDimensions, cardNoteLimit, types, statuses, outcomes, testingStates, testingState, setTestingState, researchText, readResearch, hasResearch, emptyBoard, readBoard, liveShowcaseUrl, freeSpot, connectionCurve, curveIntersectsBox, connectedRoutes, duplicateNodes, searchResults, sortResults, searchLimit, portfolioId, projectStatuses, readPriority, projectGroupBounds, portfolioDelta, makesDependencyCycle } = globalThis.WaymarkGraph;
const projectStore = globalThis.WaymarkProjects;
const panoramas = globalThis.WaymarkPanorama;
const params = new URLSearchParams(location.search);
const viewingProjects = params.get("view") === "projects";
const outcomeIcons = { unassessed: "flask", succeeded: "check", failed: "close", inconclusive: "question" };
const limitationsPlaceholder = "Write the limitations…";
const portY = 82;
const viewport = $("viewport");
const marquee = $("selection-box");
const routeLayer = $("route-groups");
const world = $("world");
const cards = $("cards");
const wires = $("wires");
const minimap = $("minimap");
const outline = $("outline-list");
const nodeEditor = $("node-editor");
const boardEditor = $("board-editor");
const groupEditor = $("group-editor");
const assignGroupEditor = $("assign-group-editor");
const deleteProjectEditor = $("delete-project-editor");
const projectMenu = $("project-context-menu");
const findEditor = $("find-editor");
const draftEditor = $("draft-editor");
const panoramaView = $("panorama-view");
const projectPicker = $("project-picker");
const workspace = document.querySelector(".workspace");
const svgNS = "http://www.w3.org/2000/svg";
const past = [];
const future = [];
const cardViews = new Map();
let nodeAuthors = {};
const edgeViews = new Map();
const wireCurves = new WeakMap();
const outlineViews = new Map();
const camera = { x: 0, y: 0, scale: 1 };
let board = emptyBoard("Roadmap");
let activeProject = null;
let projects = [];
let transitioning = false;
let refreshing = false;
let savePending = null;
let saveTimer;
let saving = null;
let saveError = false;
let recovery = null;
let selectedIds = new Set();
let gesture = null;
let armedPort = null;
let draft = null;
let panMode = false;
let spaceDown = false;
let editorState = null;
let newGroupSelection = null;
let assignGroupSelection = new Set();
let deleteTarget = null;
let miniProjection = null;
let viewportSize = null;
let toastTimer;
let cameraTimer;
let searchController;
let inlineNote = null;
let portfolioBase = null;
let portfolioNeedsRefresh = false;
let routeGroups = [];
let importingMedia = false;
let panoramaController;
let panoramaRenderer;
const inlinePanoramas = new Map();
const inlinePanoramaViews = new WeakMap();
let canvasPointer = null;
const clipboardType = "application/x-waymark-nodes";
const clipboardPrefix = "Waymark nodes\n";
const changedViews = new Map();

function svgElement(name, attributes = {}) {
  const element = document.createElementNS(svgNS, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function setSaveStatus(message, retry = false) {
  const status = $("save-status");
  status.classList.toggle("unsaved", retry);
  status.classList.toggle("saving", message === "Saving…");
  status.setAttribute("aria-disabled", String(!retry));
  status.tabIndex = retry ? 0 : -1;
  status.title = retry ? "Retry saving to the project store" : projectStore.shared ? "Boards are saved in this Worklenz project" : "Open Waymark from the Waymark tab of a project.";
  $("save-label").textContent = message;
}

function saveBoard(defer = false) {
  if (!activeProject) return;
  savePending = structuredClone(board);
  journalBoard(savePending);
  if (saveError) return;
  if (!defer) {
    startSave();
    return;
  }
  setSaveStatus("Saving…");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(startSave, 400);
}

function journalBoard(snapshot) {
  const draft = { projectId: activeProject.id, revision: activeProject.revision, board: snapshot, recovery, when: Date.now() };
  if (viewingProjects) draft.base = portfolioBase;
  return projectStore.rememberDraft(draft);
}

function clearHistory() {
  inlineNote = null;
  past.length = 0;
  future.length = 0;
  $("undo").disabled = true;
  $("redo").disabled = true;
}

function labelCopy(title, suffix) {
  return `${title.slice(0, 90 - suffix.length)}${suffix}`;
}

function rememberProject(record) {
  const summary = { id: record.id, title: record.board.title, revision: record.revision, updatedAt: record.updatedAt };
  const index = projects.findIndex((item) => item.id === record.id);
  if (index < 0) projects.push(summary);
  else projects[index] = summary;
  renderPicker();
}

async function saveRecovery(snapshot) {
  const title = labelCopy(snapshot.title, " (recovered)");
  const recoveredBoard = readBoard({ ...snapshot, title });
  const record = await projectStore.create(recoveredBoard, recovery.id);
  const matches = JSON.stringify(record.board) === JSON.stringify(recoveredBoard);
  if (record.revision > 1 && !matches) {
    // A previous request may have created a copy that another session already edited.
    recovery = { id: crypto.randomUUID() };
    savePending ??= snapshot;
    journalBoard(savePending);
    return null;
  }
  const followUp = savePending;
  savePending = followUp && followUp.title === snapshot.title ? { ...followUp, title } : followUp;
  if (board.title === snapshot.title) board.title = title;
  activeProject = { id: record.id, revision: record.revision };
  projectStore.active(record.id);
  rememberCamera();
  recovery = null;
  clearHistory();
  // An idempotent retry may find an already-created copy of an older draft.
  if (!savePending && !matches) savePending = recoveredBoard;
  $("board-title").textContent = board.title;
  document.title = `${board.title} · Waymark`;
  showToast("Your edits were saved in a recovered project. The newer original is still available.");
  return record;
}

async function drainSaves() {
  setSaveStatus("Saving…");
  while (savePending) {
    const snapshot = savePending;
    savePending = null;
    try {
      const saved = viewingProjects ? await projectStore.portfolio(portfolioDelta(portfolioBase, snapshot))
        : recovery ? await saveRecovery(snapshot) : await projectStore.save(activeProject.id, activeProject.revision, snapshot);
      if (!saved) continue;
      activeProject.revision = saved.revision;
      if (viewingProjects) {
        portfolioBase = snapshot;
        portfolioNeedsRefresh = JSON.stringify(saved.board) !== JSON.stringify(snapshot);
        activeProject.catalog = saved.catalog;
      } else { rememberProject(saved); showAuthors(saved.authors); }
      if (savePending) journalBoard(savePending);
      else projectStore.forgetDraft();
    } catch (error) {
      savePending ??= snapshot;
      if (!viewingProjects && error.status === 409 && !recovery) {
        recovery = { id: crypto.randomUUID() };
        journalBoard(savePending);
        continue;
      }
      saveError = true;
      const backedUp = journalBoard(savePending);
      setSaveStatus("Retry save", true);
      showToast(viewingProjects && error.status === 400 ? `${error.message} Undo the change, then retry saving.`
        : backedUp ? "Could not save to the project store. A draft is saved in this browser." : "Could not save this draft. Export a JSON copy to keep your edits.");
      return;
    }
  }
  setSaveStatus(projectStore.shared ? "Saved" : "Not connected");
}

function startSave() {
  clearTimeout(saveTimer);
  if (!saving && savePending) {
    saveError = false;
    saving = drainSaves().finally(() => { saving = null; });
  }
  return saving;
}

function renderPicker() {
  if (viewingProjects) return;
  const names = new Map();
  const values = projects.map(({ id, title }) => {
    const number = (names.get(title) ?? 0) + 1;
    names.set(title, number);
    return [id, number === 1 ? title : `${title} (${number})`];
  });
  const signature = JSON.stringify(values);
  if (projectPicker.dataset.signature !== signature) {
    projectPicker.replaceChildren(...values.map(([id, title]) => new Option(title, id)));
    projectPicker.dataset.signature = signature;
  }
  if (activeProject) projectPicker.value = activeProject.id;
  projectPicker.disabled = transitioning || !values.length;
  $("restore-draft").hidden = !projectStore.otherDrafts().length;
}

function blockedInteraction() {
  return transitioning || gesture || armedPort || !projectMenu.hidden || nodeEditor.open || boardEditor.open || groupEditor.open || assignGroupEditor.open || deleteProjectEditor.open || findEditor.open || draftEditor.open || panoramaView.open;
}

function showProject(record, { fit = true, preserveSelection = false } = {}) {
  activeProject = { id: record.id, revision: record.revision, catalog: record.catalog };
  if (viewingProjects) {
    record.board.groups ??= [];
    portfolioBase = structuredClone(record.board);
    portfolioNeedsRefresh = false;
    const last = record.board.nodes.find(({ id }) => id === projectStore.active()) ?? record.board.nodes[0];
    const link = $("workspace-link");
    link.hidden = !last;
    if (last) link.href = `?project=${encodeURIComponent(last.id)}`;
  } else {
    projectStore.active(record.id);
    if (params.has("project") && params.get("project") !== record.id) {
      const url = new URL(location.href);
      url.searchParams.set("project", record.id);
      history.replaceState(null, "", url.href);
    }
  }
  board = record.board;
  nodeAuthors = record.authors ?? {};
  clearHistory();
  cancelPort();
  if (preserveSelection) pruneSelection();
  else setSelection();
  if (!viewingProjects) rememberProject(record);
  renderBoard();
  if (fit) {
    const savedView = changedViews.get(record.id) ?? projectStore.view(record.id);
    if (savedView) {
      camera.scale = savedView.scale;
      focusPoint(savedView.x, savedView.y);
    } else fitBoard();
  }
}

function setProjectBusy(busy) {
  transitioning = busy;
  workspace.inert = busy || !activeProject;
  for (const id of ["add-project", "import-board", "add-node", "add-group"]) $(id).disabled = busy || !activeProject;
  $("export-board").disabled = !activeProject;
  projectPicker.disabled = busy || !activeProject;
}

async function transitionProject(load, viewOptions) {
  if (transitioning || gesture) return false;
  setProjectBusy(true);
  try {
    await startSave();
    if (savePending) throw new Error("Current edits are unsaved. Use Retry save, or Export to keep a copy.");
    showProject(await load(), viewOptions);
    return true;
  } catch (error) {
    showToast(error.message || "Could not open the project.");
    return false;
  } finally {
    setProjectBusy(false);
    renderPicker();
  }
}

async function refreshProjects() {
  const noteFocused = () => document.activeElement?.matches(".card-note, .priority-input");
  if (refreshing || blockedInteraction() || noteFocused() || saving || savePending || !activeProject) return;
  refreshing = true;
  const initial = activeProject;
  const revision = initial.revision;
  const canRefresh = () => activeProject === initial && activeProject.revision === revision && !blockedInteraction() && !noteFocused() && !saving && !savePending;
  try {
    if (viewingProjects) {
      const record = await projectStore.portfolio();
      if (canRefresh() && (portfolioNeedsRefresh || record.revision !== revision || record.catalog !== initial.catalog)) showProject(record, { fit: false, preserveSelection: true });
      return;
    }
    const latest = await projectStore.list();
    if (!canRefresh()) return;
    const current = latest.find((item) => item.id === initial.id);
    if (!current) {
      location.replace(latest.length ? `?project=${encodeURIComponent(latest[0].id)}` : "?view=projects");
    } else if (current.revision > revision) {
      const record = await projectStore.get(initial.id);
      if (!canRefresh()) return;
      projects = latest;
      showProject(record, { fit: false, preserveSelection: true });
      showToast("Project refreshed with edits from another session.");
    } else {
      projects = latest;
      renderPicker();
    }
  } catch {
    // Saving and switching projects surface actionable connection errors.
  } finally {
    refreshing = false;
  }
}

function checkpoint(before = structuredClone(board)) {
  past.push(before);
  if (past.length > 75) past.shift();
  future.length = 0;
}

function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3200);
}

function historyStep(backward) {
  const source = backward ? past : future;
  const destination = backward ? future : past;
  if (!source.length || gesture) return;
  destination.push(board);
  board = source.pop();
  pruneSelection();
  cancelPort();
  renderBoard();
  saveBoard();
}

function getNode(id) {
  return board.nodes.find((node) => node.id === id);
}

function setSelection(...ids) {
  const next = new Set(ids);
  for (const id of new Set([...selectedIds, ...next])) {
    const selected = next.has(id);
    if (selectedIds.has(id) === selected) continue;
    cardViews.get(id)?.classList.toggle("selected", selected);
    const wire = edgeViews.get(id);
    wire?.classList.toggle("selected", selected);
    wire?.setAttribute("aria-pressed", String(selected));
    outlineViews.get(id)?.setAttribute("aria-pressed", String(selected));
  }
  selectedIds = next;
  updateSelectionControls();
}

function pruneSelection() {
  const existing = new Set([...board.nodes, ...board.edges].map(({ id }) => id));
  setSelection(...[...selectedIds].filter((id) => existing.has(id)));
}

function updateSelectionControls() {
  const count = selectedIds.size;
  $("add-to-group").hidden = !viewingProjects || !board.groups?.length || ![...selectedIds].some((id) => cardViews.has(id));
  $("delete-selection").disabled = !count || (viewingProjects && ![...selectedIds].some((id) => edgeViews.has(id)));
  $("selection-count").textContent = count > 1 ? `${count} selected` : "";
}

function testingButtons(current) {
  return Object.entries(testingStates).map(([state, label]) => `<button type="button" data-testing="${state}" aria-pressed="${state === current}">${label}</button>`).join("");
}

function hasTestingControls(type) {
  return !["start", "showcase", "panorama", "limitations"].includes(type);
}

function projectTitles(nodes) {
  const totals = new Map();
  const order = new Map();
  for (const { title } of nodes) totals.set(title, (totals.get(title) ?? 0) + 1);
  return new Map(nodes.map(({ id, title }) => {
    const count = (order.get(title) ?? 0) + 1;
    order.set(title, count);
    return [id, totals.get(title) > 1 ? `${title} · ${count}` : title];
  }));
}

function projectsByPriority(nodes = board.nodes) {
  const groups = new Map();
  const order = [...nodes].sort((a, b) => ((a.priority ?? Infinity) - (b.priority ?? Infinity)) || a.title.localeCompare(b.title));
  for (const node of order) {
    if (!groups.has(node.priority)) groups.set(node.priority, []);
    groups.get(node.priority).push(node);
  }
  return groups;
}

function priorityLabel(value) {
  return value === null ? "Unassigned" : `Priority ${value}`;
}

const resizeHandle = `<button class="node-resize" type="button" aria-label="Resize node" aria-description="Use the arrow keys to resize this node." title="Drag to resize"></button>`;

function projectCard(node, title, incoming, outgoing) {
  const card = document.createElement("article");
  card.className = "node project-card";
  card.dataset.id = node.id;
  card.dataset.type = "project";
  card.dataset.projectStatus = node.status;
  card.classList.toggle("selected", selectedIds.has(node.id));
  card.tabIndex = 0;
  card.setAttribute("aria-label", title);
  card.setAttribute("aria-haspopup", "menu");
  card.setAttribute("aria-keyshortcuts", "Shift+F10");
  const statusButtons = Object.entries(projectStatuses).map(([status, label]) =>
    `<button type="button" data-project-status="${status}" aria-pressed="${status === node.status}">${label}</button>`).join("");
  card.innerHTML = `
    <div class="node-head"><span class="node-icon">${icon("board")}</span><span class="node-kind">Project</span></div>
    <div class="project-content"><h3 class="node-title"></h3><div class="project-controls"><a class="project-open" data-open-project>Open project</a><label class="priority-field">Priority <input class="priority-input" type="number" min="1" step="1" placeholder="Unassigned" title="1 is highest. Leave blank to clear."></label></div></div>
    <button type="button" class="port port-in${incoming ? " has-wire" : ""}" data-port="in" title="Depends on" aria-label="Depends on input"></button>
    <button type="button" class="port port-out${outgoing ? " has-wire" : ""}" data-port="out" title="Required by" aria-label="Required by output"></button>
    <div class="node-footer"><div class="testing-buttons project-status-buttons" role="group" aria-label="Project status">${statusButtons}</div></div>${resizeHandle}`;
  card.querySelector("h3").textContent = title;
  card.querySelector("h3").title = title;
  card.querySelector("a").href = `?project=${encodeURIComponent(node.id)}`;
  card.querySelector("input").value = node.priority ?? "";
  positionCard(card, node);
  return card;
}

const showcaseObserver = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting || !target.isConnected) continue;
    showcaseObserver.unobserve(target);
    void loadShowcase(target);
  }
}, { root: viewport, rootMargin: "100px" });

const panoramaObserver = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!target.isConnected) continue;
    if (isIntersecting) void openInlinePanorama(target);
    else closeInlinePanorama(target);
  }
}, { root: viewport, rootMargin: "160px" });

function makeCard(node, incoming, outgoing, previous) {
  const type = types[node.type];
  const card = document.createElement("article");
  card.className = "node";
  card.dataset.id = node.id;
  card.dataset.type = node.type;
  const outcome = node.research?.outcome ?? "unassessed";
  const outcomeLabel = outcomes[outcome];
  const isShowcase = node.type === "showcase";
  const isPanorama = node.type === "panorama";
  const isLimitations = node.type === "limitations";
  const isLiveWebsite = isShowcase && Boolean(node.showcaseUrl);
  const hasWebsite = isShowcase && (node.showcaseId || isLiveWebsite);
  const hasPanorama = isPanorama && node.panoramaId;
  const action = isShowcase ? (hasWebsite ? { name: "showcase", icon: "fit", label: "Fit website" } : null)
    : isPanorama ? (hasPanorama ? { name: "panorama", icon: "fit", label: "Enlarge" } : null)
    : isLimitations ? null
    : { name: "research", icon: outcomeIcons[outcome], label: outcome === "unassessed" ? "Outcome" : outcomeLabel };
  const actionLabel = action?.name === "research" ? `Research outcome ${outcomeLabel}` : action?.label;
  let footer = "";
  if (isShowcase || isPanorama) {
    const attached = hasWebsite || hasPanorama;
    const label = `${attached ? "Replace" : "Add"} ${isShowcase ? "link" : "image or file"}`;
    footer = `<button type="button" class="button media-attachment" data-action="attach-media">${icon(attached ? "edit" : "plus")}${label}</button>`;
    if (isLiveWebsite) footer += `<a class="button media-attachment" data-open-website target="_blank" rel="noopener noreferrer" title="Open website in a new window">${icon("web")}Open website</a>`;
  } else if (hasTestingControls(node.type)) {
    footer = `<div class="testing-buttons" role="group" aria-label="Testing status">${testingButtons(testingState(node))}</div>`;
  }
  card.dataset.outcome = outcome;
  card.classList.toggle("selected", selectedIds.has(node.id));
  card.tabIndex = 0;
  card.setAttribute("aria-label", node.title);
  card.innerHTML = `
    <div class="node-head"><span class="node-icon">${icon(type.icon)}</span><span class="node-kind">${type.label}</span>${action ? `<button type="button" class="node-result outcome-mark" data-action="${action.name}" title="${actionLabel}" aria-label="${actionLabel}">${icon(action.icon)}<span>${action.label}</span></button>` : ""}<button type="button" class="icon-button node-edit" data-action="edit" title="Edit node" aria-label="Edit node">${icon("edit")}</button></div>
    <div class="node-content"><div class="node-title-row"><h3 class="node-title"></h3><button type="button" class="branch" data-action="branch" title="Create a connected node">${icon("plus")}Branch</button></div><p class="node-notes"></p><p class="node-author"></p><textarea class="card-note" aria-label="${isLimitations ? type.label : "Card note"}" maxlength="${cardNoteLimit}" rows="1" spellcheck="true" placeholder="${isLimitations ? limitationsPlaceholder : "Add a note…"}"></textarea></div>
    ${hasWebsite ? `<div class="node-website"><div class="website-status"><p role="status">Loading website…</p><button type="button" class="button quiet" data-action="retry-showcase" hidden>Retry</button></div></div>` : ""}
    ${hasPanorama ? `<div class="node-panorama"><img alt="" draggable="false" hidden><canvas tabindex="0" aria-label="Interactive panorama. Use arrow keys to look around." hidden></canvas><div class="panorama-placeholder"><p role="status">Loading image…</p><button type="button" class="button quiet" data-action="retry-inline-panorama" hidden>Retry</button></div></div>` : ""}
    ${node.type === "start" ? "" : `<button type="button" class="port port-in${incoming ? " has-wire" : ""}" data-port="in" title="Input" aria-label="Input port"></button>`}
    <button type="button" class="port port-out${outgoing ? " has-wire" : ""}" data-port="out" title="Drag to connect or branch" aria-label="Output port"></button>
    ${footer ? `<div class="node-footer">${footer}</div>` : ""}${resizeHandle}`;
  card.querySelector("h3").textContent = node.title;
  const notes = card.querySelector(".node-notes");
  notes.textContent = node.body || node.research?.reason || node.research?.hypothesis || "";
  if (notes.textContent) notes.tabIndex = 0;
  card.querySelector("textarea").value = node.cardNote ?? "";
  card.querySelector(".node-author").textContent = authorText(node.id);
  if (isLiveWebsite) card.querySelector("[data-open-website]").href = node.showcaseUrl;
  if (hasWebsite || hasPanorama) {
    const mediaKey = isLiveWebsite ? "showcaseUrl" : hasWebsite ? "showcaseId" : "panoramaId";
    card.dataset[mediaKey] = node[mediaKey];
    if (hasPanorama) card.dataset.imageFormat = node.imageFormat ?? "";
    if (previous?.dataset[mediaKey] === node[mediaKey] && previous.dataset.imageFormat === card.dataset.imageFormat) {
      // Keep the mounted viewer attached while updating the board around it.
      const stage = previous.querySelector(hasWebsite ? ".node-website" : ".node-panorama");
      const [head, content, , ...controls] = card.children;
      for (const child of [...previous.children]) if (child !== stage) child.remove();
      previous.prepend(head, content);
      previous.append(...controls);
      previous.className = card.className;
      previous.dataset.outcome = outcome;
      previous.setAttribute("aria-label", node.title);
      stage.querySelector("iframe")?.setAttribute("title", node.title);
      stage.querySelector("img")?.setAttribute("alt", node.title);
      positionCard(previous, node);
      return previous;
    }
    if (hasWebsite) showcaseObserver.observe(card.querySelector(".node-website"));
    if (hasPanorama) {
      card.querySelector(".node-panorama img").alt = node.title;
      panoramaObserver.observe(card.querySelector(".node-panorama"));
    }
  }
  positionCard(card, node);
  return card;
}

function authorText(id) {
  const author = nodeAuthors[id];
  if (!author) return "";
  const added = author.createdBy ? `Added by ${authorLine(author.createdBy, author.createdAt)}` : "";
  const changed = author.updatedBy && author.updatedBy !== author.createdBy ? `changed by ${authorLine(author.updatedBy, author.updatedAt)}` : "";
  return [added, changed].filter(Boolean).join(" · ").replace(/^changed/, "Changed");
}

function showAuthors(authors) {
  if (!authors) return;
  nodeAuthors = authors;
  for (const [id, card] of cardViews) {
    const line = card.querySelector(".node-author");
    if (line) line.textContent = authorText(id);
  }
}

function positionCard(card, node) {
  const { width, height } = nodeDimensions(node);
  card.style.left = `${node.x}px`;
  card.style.top = `${node.y}px`;
  card.style.width = `${width}px`;
  card.style.height = `${height}px`;
}

function renderCards() {
  const retained = new Set(cardViews.values());
  for (const card of [...cards.children]) {
    if (retained.has(card)) continue;
    const website = card.querySelector(".node-website");
    if (website) showcaseObserver.unobserve(website);
    const panorama = card.querySelector(".node-panorama");
    if (panorama) {
      panoramaObserver.unobserve(panorama);
      closeInlinePanorama(panorama);
    }
    card.remove();
  }
  let next = cards.firstElementChild;
  for (const card of retained) {
    if (card === next) next = next.nextElementSibling;
    else if (card.parentElement === cards && cards.moveBefore) cards.moveBefore(card, next);
    else cards.insertBefore(card, next);
  }
}

function positionRouteGroups() {
  if (!routeGroups.length) return;
  const nodes = new Map(board.nodes.map((node) => [node.id, node]));
  for (const group of routeGroups) {
    const members = [...group.members].map((id) => nodes.get(id)).filter(Boolean);
    if (group.project) group.rect = projectGroupBounds(group.project, members);
    else {
      group.rect = {
        left: Math.min(...members.map(({ x }) => x)) - 24,
        top: Math.min(...members.map(({ y }) => y)) - 35,
        right: Math.max(...members.map((node) => node.x + nodeDimensions(node).width)) + 24,
        bottom: Math.max(...members.map((node) => node.y + nodeDimensions(node).height)) + 24,
      };
    }
    const { left, top, right, bottom } = group.rect;
    Object.assign(group.element.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
  }
}

function renderRouteGroups() {
  const groups = viewingProjects ? board.groups.map((project) => ({ project, members: new Set(board.nodes.filter(({ groupId }) => groupId === project.id).map(({ id }) => id)) }))
    : connectedRoutes(board.nodes, board.edges);
  groups.sort((a, b) => b.members.size - a.members.size);
  routeGroups = groups.map(({ start, project, members }) => {
    const element = document.createElement("div");
    element.className = "route-group";
    let label;
    if (project) {
      element.classList.add("project-group");
      element.dataset.group = project.id;
      label = document.createElement("button");
      label.type = "button";
      label.className = "project-group-title";
      label.title = `Edit group ${project.title}`;
      label.innerHTML = `<span></span>${icon("edit")}`;
      label.firstElementChild.textContent = project.title;
      label.addEventListener("click", () => openGroupEditor(project));
    } else {
      element.dataset.start = start.id;
      label = document.createElement("span");
      label.textContent = start.title;
    }
    element.append(label);
    return { element, members, project };
  });
  routeLayer.replaceChildren(...routeGroups.map(({ element }) => element));
  positionRouteGroups();
}

function renderBoard() {
  $("board-title").textContent = board.title;
  document.title = `${board.title} · Waymark`;
  const nodeCount = board.nodes.length;
  const edgeCount = board.edges.length;
  const nodesLabel = viewingProjects ? (nodeCount === 1 ? "project" : "projects") : (nodeCount === 1 ? "node" : "nodes");
  const edgesLabel = viewingProjects ? (edgeCount === 1 ? "dependency" : "dependencies") : (edgeCount === 1 ? "connection" : "connections");
  $("board-count").textContent = `${nodeCount} ${nodesLabel} · ${edgeCount} ${edgesLabel}`;
  $("empty-state").hidden = nodeCount > 0 || (viewingProjects && board.groups.length > 0);
  $("undo").disabled = !past.length;
  $("redo").disabled = !future.length;
  const previousCards = cards.dataset.board === activeProject?.id ? new Map(cardViews) : new Map();
  cards.dataset.board = activeProject?.id ?? "";
  cardViews.clear();
  edgeViews.clear();
  outlineViews.clear();
  const wireFragment = document.createDocumentFragment();
  const outlineFragment = document.createDocumentFragment();
  const nodeMap = new Map(board.nodes.map((node) => [node.id, node]));
  const titles = viewingProjects ? projectTitles(board.nodes) : null;
  const incoming = new Set(board.edges.map((edge) => edge.to));
  const outgoing = new Set(board.edges.map((edge) => edge.from));
  for (const node of board.nodes) {
    const title = titles?.get(node.id) ?? node.title;
    const card = viewingProjects ? projectCard(node, title, incoming.has(node.id), outgoing.has(node.id))
      : makeCard(node, incoming.has(node.id), outgoing.has(node.id), previousCards.get(node.id));
    cardViews.set(node.id, card);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "outline-item";
    button.dataset.id = node.id;
    button.dataset.type = node.type;
    button.innerHTML = `${icon(viewingProjects ? "board" : types[node.type].icon)}<span></span>`;
    button.lastElementChild.textContent = title;
    if (viewingProjects) button.title = title;
    button.setAttribute("aria-pressed", String(selectedIds.has(node.id)));
    outlineViews.set(node.id, button);
    if (!viewingProjects) outlineFragment.append(button);
  }
  if (viewingProjects) {
    const definitions = svgElement("defs");
    const arrow = svgElement("marker", { id: "dependency-arrow", viewBox: "0 0 10 10", refX: "13", refY: "5", markerWidth: "6", markerHeight: "6", orient: "auto" });
    arrow.append(svgElement("path", { d: "M 0 1 L 10 5 L 0 9 Z", fill: "#cebbfb" }));
    definitions.append(arrow);
    wireFragment.append(definitions);
    if (board.groups.length) {
      const heading = document.createElement("h3");
      heading.className = "priority-heading";
      heading.textContent = "Groups";
      outlineFragment.append(heading);
      for (const group of board.groups) {
        const shortcut = document.createElement("button");
        shortcut.type = "button";
        shortcut.className = "outline-item";
        shortcut.dataset.groupJump = group.id;
        shortcut.dataset.type = "project";
        shortcut.innerHTML = `${icon("board")}<span></span>`;
        shortcut.lastElementChild.textContent = group.title;
        shortcut.title = `Find group ${group.title}`;
        outlineFragment.append(shortcut);
      }
    }
    for (const [priority, group] of projectsByPriority()) {
      const heading = document.createElement("h3");
      heading.className = "priority-heading";
      heading.textContent = `${priorityLabel(priority)} · ${group.length}`;
      outlineFragment.append(heading);
      for (const node of group) outlineFragment.append(outlineViews.get(node.id));
    }
  }
  let priorityGaps = 0;
  for (const edge of board.edges) {
    const from = nodeMap.get(edge.from);
    const to = nodeMap.get(edge.to);
    const outcome = to.research?.outcome ?? "unassessed";
    const connection = `Connection from ${from.title} to ${to.title}`;
    const priorityGap = viewingProjects && from.priority !== null && to.priority !== null && from.priority > to.priority;
    if (priorityGap) priorityGaps++;
    const dependency = viewingProjects ? `${titles.get(to.id)} depends on ${titles.get(from.id)}` : "";
    const label = viewingProjects ? `${dependency}${priorityGap ? " · Prerequisite has lower priority" : ""}`
      : outcome === "unassessed" ? connection : `${connection} · Destination outcome ${outcomes[outcome]}`;
    const group = svgElement("g", { class: "wire-group", tabindex: "0", role: "button", "aria-label": label, "data-id": edge.id, "data-type": from.type, "data-outcome": outcome, "data-priority-gap": String(priorityGap) });
    group.classList.toggle("selected", selectedIds.has(edge.id));
    group.setAttribute("aria-pressed", String(selectedIds.has(edge.id)));
    const insertHint = "Double-click or press Enter to insert a node.";
    if (!viewingProjects) group.setAttribute("aria-description", insertHint);
    const tooltip = svgElement("title");
    tooltip.textContent = viewingProjects ? label : `${label}. ${insertHint}`;
    const stroke = svgElement("path", { class: "wire-stroke" });
    if (viewingProjects) stroke.setAttribute("marker-end", "url(#dependency-arrow)");
    group.append(tooltip, stroke, svgElement("path", { class: "wire-hit" }));
    placeWire(group, from, to);
    edgeViews.set(edge.id, group);
    wireFragment.append(group);
  }
  $("dependency-warning").hidden = !priorityGaps;
  if (!nodeCount) {
    const empty = document.createElement("span");
    empty.className = "outline-empty";
    empty.textContent = viewingProjects ? "No projects yet" : "No nodes yet";
    outlineFragment.append(empty);
  }
  renderCards();
  wires.replaceChildren(wireFragment);
  outline.replaceChildren(outlineFragment);
  renderRouteGroups();
  updateSelectionControls();
  draft = null;
  renderMinimap();
}

function curvePath([start, control1, control2, end]) {
  return `M ${start.x} ${start.y} C ${control1.x} ${control1.y}, ${control2.x} ${control2.y}, ${end.x} ${end.y}`;
}

function portPosition(node, side) {
  return { x: node.x + (side === "out" ? nodeDimensions(node).width : 0), y: node.y + portY };
}

function placeWire(group, from, to) {
  const curve = connectionCurve(portPosition(from, "out"), portPosition(to, "in"));
  wireCurves.set(group, curve);
  const path = curvePath(curve);
  for (const child of group.querySelectorAll("path")) child.setAttribute("d", path);
}

function bounds() {
  if (!board.nodes.length && !routeGroups.length) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const node of board.nodes) {
    left = Math.min(left, node.x);
    top = Math.min(top, node.y);
    const { width, height } = nodeDimensions(node);
    right = Math.max(right, node.x + width);
    bottom = Math.max(bottom, node.y + height);
  }
  for (const { rect } of routeGroups) {
    left = Math.min(left, rect.left);
    top = Math.min(top, rect.top);
    right = Math.max(right, rect.right);
    bottom = Math.max(bottom, rect.bottom);
  }
  return { left, top, right, bottom };
}

function renderMinimap() {
  const content = bounds();
  const screen = { left: -camera.x / camera.scale, top: -camera.y / camera.scale,
    right: (viewport.clientWidth - camera.x) / camera.scale, bottom: (viewport.clientHeight - camera.y) / camera.scale };
  const left = Math.min(screen.left, content?.left ?? Infinity);
  const top = Math.min(screen.top, content?.top ?? Infinity);
  const right = Math.max(screen.right, content?.right ?? -Infinity);
  const bottom = Math.max(screen.bottom, content?.bottom ?? -Infinity);
  const ratio = Math.min(150 / Math.max(1, right - left), 64 / Math.max(1, bottom - top));
  const offset = { x: (164 - (right - left) * ratio) / 2 - left * ratio, y: (78 - (bottom - top) * ratio) / 2 - top * ratio };
  const project = (point) => ({ x: offset.x + point.x * ratio, y: offset.y + point.y * ratio });
  miniProjection = { ratio, offset };
  const drawing = document.createDocumentFragment();
  if (viewingProjects) for (const { rect } of routeGroups) {
    const point = project({ x: rect.left, y: rect.top });
    drawing.append(svgElement("rect", { class: "minimap-group", x: point.x, y: point.y, width: (rect.right - rect.left) * ratio, height: (rect.bottom - rect.top) * ratio, rx: 2 }));
  }
  const nodeMap = new Map(board.nodes.map((node) => [node.id, node]));
  for (const edge of board.edges) {
    const target = nodeMap.get(edge.to);
    const from = project(portPosition(nodeMap.get(edge.from), "out"));
    const to = project(portPosition(target, "in"));
    drawing.append(svgElement("path", { class: "minimap-edge", "data-outcome": target.research?.outcome ?? "unassessed", d: `M ${from.x} ${from.y} L ${to.x} ${to.y}` }));
  }
  for (const node of board.nodes) {
    const point = project(node);
    const { width, height } = nodeDimensions(node);
    const mark = svgElement("rect", { class: "minimap-node", "data-type": node.type, "data-outcome": node.research?.outcome ?? "unassessed", x: point.x, y: point.y, width: width * ratio, height: height * ratio, rx: 1.7 });
    if (viewingProjects) mark.dataset.projectStatus = node.status;
    drawing.append(mark);
  }
  const corner = project({ x: screen.left, y: screen.top });
  drawing.append(svgElement("rect", { class: "minimap-view", x: corner.x, y: corner.y, width: (screen.right - screen.left) * ratio, height: (screen.bottom - screen.top) * ratio, rx: 2 }));
  minimap.replaceChildren(drawing);
}

function updateCamera() {
  closeProjectMenu();
  world.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`;
  const spacing = 22 * camera.scale;
  viewport.style.setProperty("--grid-size", `${spacing}px`);
  viewport.style.setProperty("--grid-x", `${camera.x % spacing}px`);
  viewport.style.setProperty("--grid-y", `${camera.y % spacing}px`);
  $("zoom-level").textContent = `${Math.round(camera.scale * 100)}%`;
  renderMinimap();
  rememberCamera();
}

function rememberCamera() {
  if (!activeProject) return;
  const center = toWorld({ x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 });
  changedViews.set(activeProject.id, { ...center, scale: camera.scale });
  clearTimeout(cameraTimer);
  cameraTimer = setTimeout(flushCameraViews, 180);
}

function flushCameraViews() {
  for (const [id, view] of changedViews) projectStore.view(id, view);
  changedViews.clear();
}

function focusPoint(x, y) {
  camera.x = viewport.clientWidth / 2 - x * camera.scale;
  camera.y = viewport.clientHeight / 2 - y * camera.scale;
  updateCamera();
}

function fitBoard() {
  const content = bounds();
  if (!content) {
    camera.scale = 1;
    focusPoint(0, 0);
    return;
  }
  const width = viewport.clientWidth;
  const height = viewport.clientHeight;
  const top = Math.min(100, height * .19);
  const bottom = width > 690 ? Math.min(143, height * .23) : 78;
  camera.scale = Math.max(.18, Math.min(1.08, (width - Math.min(96, width * .18)) / (content.right - content.left), (height - top - bottom) / (content.bottom - content.top)));
  camera.x = (width - (content.left + content.right) * camera.scale) / 2;
  camera.y = (height + top - bottom - (content.top + content.bottom) * camera.scale) / 2;
  updateCamera();
}

function eventPoint(event) {
  const rect = viewport.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function toWorld(point) {
  return { x: (point.x - camera.x) / camera.scale, y: (point.y - camera.y) / camera.scale };
}

function zoomAt(scale, point = { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 }) {
  const anchor = toWorld(point);
  camera.scale = Math.max(.18, Math.min(2.8, scale));
  camera.x = point.x - anchor.x * camera.scale;
  camera.y = point.y - anchor.y * camera.scale;
  updateCamera();
}

function ensureVisible(node) {
  const left = camera.x + node.x * camera.scale;
  const top = camera.y + node.y * camera.scale;
  const { width, height } = nodeDimensions(node);
  if (left < 12 || left + width * camera.scale > viewport.clientWidth - 12
      || top < 86 || top + height * camera.scale > viewport.clientHeight - 65) {
    focusPoint(node.x + width / 2, node.y + height / 2);
  }
}

function changeNodePanel(panel) {
  nodeEditor.dataset.panel = panel;
  for (const button of $("node-tabs").querySelectorAll("button")) {
    const selected = button.dataset.panel === panel;
    button.setAttribute("aria-selected", String(selected));
    button.tabIndex = selected ? 0 : -1;
    $(`panel-${button.dataset.panel}`).hidden = !selected;
  }
}

function syncEditorTesting() {
  $("editor-testing-field").hidden = !hasTestingControls($("node-type").value);
  const state = testingState({ status: editorState.status, research: { outcome: $("research-outcome").value } });
  for (const button of $("editor-testing").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.testing === state));
  }
}

function updateNodeFields() {
  const type = $("node-type").value;
  $("showcase-fields").hidden = type !== "showcase";
  $("panorama-fields").hidden = type !== "panorama";
  const isLimitations = type === "limitations";
  $("node-card-note-label").textContent = isLimitations ? types.limitations.label : "Card note";
  $("node-card-note").placeholder = isLimitations ? limitationsPlaceholder : "Add a note to show on the card…";
}

async function updatePanoramaFormat() {
  const format = $("panorama-format").value;
  $("panorama-single").hidden = format === "cube";
  $("panorama-faces").hidden = format !== "cube";
  const hint = $("panorama-import-hint");
  hint.textContent = {
    auto: "Waymark detects the format when you choose a file.",
    image: "Display the image flat on the canvas.",
    equirectangular: "Use a 2:1 image for a full 360° view.",
    cube: "Choose six square images of the same size.",
    atlas: "Use a 4×3 horizontal cross or a 6×1 strip ordered front, right, back, left, up, down.",
    homestyler: "Choose a 6×1 Homestyler/Corona strip with six mirrored faces, such as 9216 × 1536 pixels.",
  }[format];
  const [file] = $("panorama-image").files;
  if (format !== "auto" || !file) return;
  if (!imageFileTypes.has(file.type)) { hint.textContent = `This file is kept as it is (${formatBytes(file.size)}). People can download it from the node.`; return; }
  hint.textContent = "Detecting image format…";
  const isCurrent = () => !importingMedia && nodeEditor.open && $("panorama-format").value === "auto" && $("panorama-image").files[0] === file;
  try {
    const detected = await panoramas.resolveFormat("auto", [file]);
    if (isCurrent()) hint.textContent = `Detected: ${imageFormatLabel(detected)}.`;
  } catch (error) {
    if (isCurrent()) hint.textContent = error.message || "Could not read this image.";
  }
}

function imageFormatLabel(mode) {
  return $("panorama-format").querySelector(`option[value="${mode}"]`)?.textContent ?? "Image";
}

const imageArchivePath = (id) => projectStore.mediaUrl(`/panoramas/${encodeURIComponent(id)}`);

function mediaStatus(element, message) {
  element.hidden = !message;
  element.textContent = message;
}

const imageFileTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"]);

function formatBytes(size) {
  if (size < 1024) return `${size} B`;
  if (size < 1048576) return `${(size / 1024).toFixed(0)} KB`;
  return `${(size / 1048576).toFixed(1)} MB`;
}

function showFile(photo, archive, path) {
  const holder = photo.parentElement;
  holder.querySelector(".file-attachment")?.remove();
  const box = document.createElement("div");
  box.className = "file-attachment";
  const name = document.createElement("strong");
  name.textContent = archive.names?.[0] || "File";
  const size = document.createElement("span");
  size.textContent = formatBytes(archive.size ?? 0);
  const link = document.createElement("a");
  link.className = "button";
  link.href = `${path}/0`;
  link.download = archive.names?.[0] || "file";
  link.textContent = "Download";
  box.append(name, size, link);
  holder.append(box);
}

function base64Blob({ type, data }) {
  const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
  return new Blob([bytes], { type });
}

// Files of the nodes are kept on the Worklenz server, through the project's Waymark tab.
const maxUploadBytes = 3 * 1024 * 1024 * 1024;

function uploadProgress(feedback, label) {
  return (fraction) => mediaStatus(feedback, `${label} ${Math.round(fraction * 100)}%`);
}

async function requestMedia(path, data, signal, onProgress) {
  if (data) {
    return projectStore.createPanorama(data.mode, data.blobs ?? data.images.map(base64Blob), undefined, data.names, onProgress);
  }
  const timeout = AbortSignal.timeout(12000);
  const response = await fetch(path, { credentials: "include", signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
  const content = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(content.message || "Waymark could not read this media.");
  return content.body;
}

function authorLine(name, when) {
  if (!name) return "";
  const date = when ? new Date(when) : null;
  return date && !Number.isNaN(date.getTime()) ? `${name} · ${date.toLocaleDateString()}` : name;
}

function showUploader(stage, archive) {
  stage.querySelector(".media-uploader")?.remove();
  const text = authorLine(archive?.uploadedBy, archive?.uploadedAt);
  if (!text) return;
  const label = document.createElement("span");
  label.className = "media-uploader";
  label.textContent = `Uploaded by ${text}`;
  stage.append(label);
}

async function importNodeMedia(type, existing) {
  const website = type === "showcase" ? $("showcase-source").value.trim() : "";
  const siteFiles = type === "showcase" ? [...$("showcase-folder").files, ...$("showcase-page").files] : [];
  const mode = $("panorama-format").value;
  const photos = type === "panorama"
    ? mode === "cube" ? [...$("panorama-faces").querySelectorAll("input")].map((input) => input.files[0]) : [$("panorama-image").files[0]]
    : [];
  const addingImage = photos.some(Boolean);
  const formatChanged = !addingImage && type === "panorama" && existing?.panoramaId && mode !== (existing.imageFormat ?? "auto");
  if (!website && !siteFiles.length && !addingImage && !formatChanged) return {};
  const feedback = $(website || siteFiles.length ? "showcase-message" : "panorama-message");
  const controls = [...nodeEditor.querySelectorAll("button, textarea, select, input")].filter((item) => !item.disabled);
  mediaStatus(feedback, website ? "" : "Saving image…");
  importingMedia = true;
  for (const control of controls) control.disabled = true;
  try {
    if (siteFiles.length) {
      if (siteFiles.reduce((size, file) => size + file.size, 0) > maxUploadBytes) throw new Error("A website copy must be 3 GB or less.");
      const paths = siteFiles.map((file) => file.webkitRelativePath || file.name);
      mediaStatus(feedback, "Copying the website…");
      const { id } = await projectStore.createSite(siteFiles, paths, uploadProgress(feedback, "Copying the website…"));
      return { showcaseId: id };
    }
    if (website) {
      const url = liveShowcaseUrl(website);
      if (url) return url === existing?.showcaseUrl ? {} : { showcaseUrl: url };
      throw new Error("Worklenz cannot open an address on your computer. Choose the website's folder below to copy it.");
    }
    if (formatChanged) {
      if (mode === "auto") return { imageFormat: null };
      const path = imageArchivePath(existing.panoramaId);
      const saved = await requestMedia(path);
      if (mode === saved.mode) return { imageFormat: null };
      if (mode === "cube" || saved.mode === "cube") throw new Error("Choose replacement files to switch to or from a six-face cubemap.");
      const response = await fetch(`${path}/0`, { signal: AbortSignal.timeout(12000) });
      if (!response.ok) throw new Error("The saved image could not be opened.");
      await panoramas.resolveFormat(mode, [await response.blob()]);
      return { imageFormat: mode };
    }
    const [single] = photos;
    // Anything that is not a picture the viewer can open is kept as a file to download.
    const asFile = mode !== "cube" && single && !imageFileTypes.has(single.type);
    if (asFile && single.size > maxUploadBytes) throw new Error("A file must be 3 GB or less.");
    const upload = asFile ? { mode: "file", blobs: [single], names: [single.name] } : await panoramas.prepare(mode, photos);
    const { id } = await requestMedia("/panoramas", upload, undefined, uploadProgress(feedback, asFile ? "Uploading file…" : "Saving image…"));
    return { panoramaId: id, ...(asFile ? { imageFormat: null } : {}) };
  } catch (error) {
    mediaStatus(feedback, error.message);
    changeNodePanel("details");
    return null;
  } finally {
    importingMedia = false;
    for (const control of controls) control.disabled = false;
  }
}

async function loadShowcase(stage) {
  const card = stage.closest(".node");
  const status = stage.querySelector(".website-status");
  const message = status.querySelector("p");
  const retry = status.querySelector("button");
  retry.hidden = true;
  const liveUrl = card.dataset.showcaseUrl;
  message.textContent = liveUrl ? "Loading live website…" : "Loading saved website…";
  try {
    const saved = liveUrl ? null : await requestMedia(projectStore.mediaUrl(`/sites/${encodeURIComponent(card.dataset.showcaseId)}`));
    const url = liveUrl ?? projectStore.siteUrl(saved.url);
    if (!stage.isConnected) return;
    const frame = document.createElement("iframe");
    frame.title = card.getAttribute("aria-label");
    // A saved copy runs without the same origin: its scripts can never act as the signed-in user.
    frame.setAttribute("sandbox", liveUrl ? "allow-scripts allow-same-origin allow-forms" : "allow-scripts allow-forms allow-downloads allow-popups allow-pointer-lock allow-modals");
    if (saved) showUploader(stage, saved);
    frame.referrerPolicy = "no-referrer";
    frame.allowFullscreen = true;
    frame.addEventListener("load", () => {
      frame.style.removeProperty("visibility");
      status.hidden = true;
    }, { once: true });
    frame.style.visibility = "hidden";
    frame.src = url;
    stage.append(frame);
  } catch (error) {
    message.textContent = error.message;
    retry.hidden = false;
  }
}

function focusShowcase(node) {
  if (!node.showcaseId && !node.showcaseUrl) { editNode({ node, focusMedia: true }); return; }
  focusMediaCard(node);
}

function focusMediaCard(node) {
  const { width, height } = nodeDimensions(node);
  const top = 88;
  const bottom = 140;
  camera.scale = Math.max(.18, Math.min(1, (viewport.clientWidth - 60) / width, (viewport.clientHeight - top - bottom) / height));
  setSelection(node.id);
  focusPoint(node.x + width / 2, node.y + height / 2 + (bottom - top) / (2 * camera.scale));
}

function closeInlinePanorama(stage) {
  const state = inlinePanoramas.get(stage);
  if (!state) return;
  const { controller, renderer } = state;
  inlinePanoramas.delete(stage);
  controller.abort();
  const photo = stage.querySelector("img");
  photo.hidden = true;
  photo.removeAttribute("src");
  stage.querySelector(".file-attachment")?.remove();
  stage.querySelector(".media-uploader")?.remove();
  if (renderer) {
    inlinePanoramaViews.set(stage, renderer.getView());
    renderer.dispose({ releaseContext: true });
    const canvas = stage.querySelector("canvas");
    const placeholder = canvas.cloneNode(false);
    placeholder.hidden = true;
    canvas.replaceWith(placeholder);
  }
  stage.querySelector(".panorama-placeholder").hidden = false;
  stage.querySelector("button").hidden = true;
  mediaStatus(stage.querySelector("p"), "Loading image…");
}

async function displayImage(canvas, photo, id, format, signal, view) {
  const path = imageArchivePath(id);
  const archive = await requestMedia(path, null, signal);
  signal.throwIfAborted();
  showUploader(photo.parentElement, archive);
  if (archive.mode === "file") {
    showFile(photo, archive, path);
    return null;
  }
  const mode = format || archive.mode;
  if (mode === "image") {
    photo.src = `${path}/0`;
    await photo.decode();
    signal.throwIfAborted();
    photo.hidden = false;
    return null;
  }
  const renderer = await panoramas.mount(canvas, path, { ...archive, mode }, signal, view);
  if (signal.aborted) { renderer.dispose(); signal.throwIfAborted(); }
  canvas.hidden = false;
  return renderer;
}

async function openInlinePanorama(stage, focus = false) {
  if (inlinePanoramas.has(stage)) return;
  const card = stage.closest(".node");
  const canvas = stage.querySelector("canvas");
  const photo = stage.querySelector("img");
  const placeholder = stage.querySelector(".panorama-placeholder");
  const status = stage.querySelector("p");
  const button = stage.querySelector("button");
  const controller = new AbortController();
  const state = { controller, renderer: null };
  inlinePanoramas.set(stage, state);
  button.hidden = true;
  mediaStatus(status, "Opening image…");
  try {
    const renderer = await displayImage(canvas, photo, card.dataset.panoramaId, card.dataset.imageFormat, controller.signal, inlinePanoramaViews.get(stage));
    state.renderer = renderer;
    placeholder.hidden = true;
    if (renderer && focus && (document.activeElement === document.body || card.contains(document.activeElement))) {
      canvas.focus({ preventScroll: true });
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    closeInlinePanorama(stage);
    mediaStatus(status, error.message);
    button.hidden = false;
    if (focus && document.activeElement === document.body) button.focus({ preventScroll: true });
  }
}

async function openPanorama(node) {
  if (!node.panoramaId) { editNode({ node, focusMedia: true }); return; }
  const controller = new AbortController();
  panoramaController = controller;
  $("panorama-title").textContent = node.title;
  const canvas = $("panorama-canvas");
  const photo = $("panorama-photo");
  canvas.hidden = true;
  photo.hidden = true;
  photo.alt = node.title;
  $("panorama-reset").hidden = true;
  $("panorama-controls").hidden = true;
  mediaStatus($("panorama-loading"), "Opening image…");
  panoramaView.showModal();
  try {
    const renderer = await displayImage(canvas, photo, node.panoramaId, node.imageFormat, controller.signal);
    panoramaRenderer = renderer;
    mediaStatus($("panorama-loading"), "");
    $("panorama-reset").hidden = !renderer;
    $("panorama-controls").hidden = !renderer;
    if (renderer) canvas.focus({ preventScroll: true });
  } catch (error) {
    if (!controller.signal.aborted) mediaStatus($("panorama-loading"), error.message);
  }
}

function editNode({ node, type = "text", point, parent, connection, keepPosition = false, panel = type === "experiment" ? "research" : "details", focusMedia = false } = {}) {
  if (viewingProjects || !activeProject || transitioning || nodeEditor.open || boardEditor.open) return;
  cancelPort();
  const center = toWorld({ x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 });
  const start = point ?? { x: center.x - nodeWidth / 2, y: center.y - nodeHeight / 2 };
  editorState = { id: node?.id, parent, connection, status: node?.status ?? "unplanned", point: keepPosition || connection ? start : freeSpot(board.nodes, start), start, keepPosition };
  $("editor-heading").textContent = node ? "Edit node" : connection ? "Insert node" : parent ? "New branch" : "New node";
  $("save-node").textContent = node ? "Save changes" : connection ? "Insert node" : "Create node";
  $("node-title").value = node?.title ?? (["start", "limitations"].includes(type) ? types[type].label : "");
  $("node-title").setCustomValidity("");
  const startOption = $("node-type").querySelector('option[value="start"]');
  startOption.disabled = Boolean(parent || connection || (node && board.edges.some((edge) => edge.to === node.id)));
  startOption.textContent = startOption.disabled ? "Start (requires no incoming links)" : types.start.label;
  $("node-type").value = node?.type ?? type;
  $("node-body").value = node?.body ?? "";
  $("node-card-note").value = node?.cardNote ?? "";
  $("showcase-source").value = node?.showcaseUrl ?? "";
  $("showcase-folder").value = "";
  $("showcase-page").value = "";
  $("panorama-image").value = "";
  for (const input of $("panorama-faces").querySelectorAll("input")) input.value = "";
  $("panorama-format").value = node?.imageFormat ?? "auto";
  updateNodeFields();
  updatePanoramaFormat();
  mediaStatus($("showcase-message"), node?.showcaseId ? "A saved website copy is attached." : "");
  mediaStatus($("panorama-message"), node?.panoramaId ? "A saved image is attached." : "");
  const research = readResearch(node?.research);
  for (const [field, value] of Object.entries(research)) $(`research-${field}`).value = value;
  syncEditorTesting();
  changeNodePanel(panel);
  nodeEditor.scrollTop = 0;
  nodeEditor.showModal();
  if (node?.panoramaId) {
    const state = editorState;
    void requestMedia(imageArchivePath(node.panoramaId)).then(({ mode }) => {
      if (nodeEditor.open && editorState === state && !importingMedia && !$("panorama-image").files.length) {
        mediaStatus($("panorama-message"), `Saved format: ${imageFormatLabel(node.imageFormat ?? mode)}.`);
      }
    }).catch(() => {});
  }
  if (panel === "research" && node) $("research-outcome").focus();
  else if (focusMedia) $(node.type === "showcase" ? "showcase-source" : "panorama-format").focus();
  else $("node-title").select();
}

function uniqueId() {
  return globalThis.crypto.randomUUID();
}

function makeEdge(from, to) {
  return { id: uniqueId(), from, to };
}

function insertOnConnection(id, point) {
  const connection = board.edges.find((edge) => edge.id === id);
  if (!connection) return;
  if (!point) {
    const from = portPosition(getNode(connection.from), "out");
    const to = portPosition(getNode(connection.to), "in");
    point = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  }
  editNode({ connection, point });
}

function positionInsertedNode(node, { from, to }, point) {
  const source = getNode(from);
  const destination = getNode(to);
  const [left, right] = source.x <= destination.x ? [source, destination] : [destination, source];
  const size = nodeDimensions(node);
  const minX = left.x + nodeDimensions(left).width + 16;
  const maxX = right.x - size.width - 16;
  const centered = point.x - size.width / 2;
  const x = minX <= maxX ? Math.max(minX, Math.min(centered, maxX)) : centered;
  const y = source.y === destination.y ? source.y : Math.round(point.y - portY);
  return freeSpot(board.nodes, { x: Math.round(x), y, ...size });
}

function connect(from, to) {
  if (!getNode(from) || !getNode(to) || from === to) return;
  if (board.edges.some((edge) => edge.from === from && edge.to === to)) {
    showToast("These nodes are already connected.");
    return;
  }
  if (viewingProjects && makesDependencyCycle(board.edges, from, to)) {
    showToast("That dependency would create a loop.");
    return;
  }
  checkpoint();
  board.edges.push(makeEdge(from, to));
  setSelection(from);
  renderBoard();
  saveBoard();
}

function deleteSelection() {
  if (gesture || $("delete-selection").disabled) return;
  checkpoint();
  if (!viewingProjects) board.nodes = board.nodes.filter(({ id }) => !selectedIds.has(id));
  board.edges = board.edges.filter(({ id, from, to }) => !selectedIds.has(id)
    && (viewingProjects || (!selectedIds.has(from) && !selectedIds.has(to))));
  setSelection();
  cancelPort();
  renderBoard();
  saveBoard();
  viewport.focus({ preventScroll: true });
}

function closeProjectMenu(restoreFocus = false) {
  if (projectMenu.hidden) return;
  projectMenu.hidden = true;
  if (restoreFocus) cardViews.get(projectMenu.dataset.project)?.focus({ preventScroll: true });
  delete projectMenu.dataset.project;
}

function openProjectMenu(event, keyboard = false) {
  if (!viewingProjects) return;
  const card = event.target.closest(".project-card");
  if (!card) return;
  event.preventDefault();
  closeProjectMenu();
  cancelPort();
  if (blockedInteraction()) return;
  setSelection(card.dataset.id);
  projectMenu.dataset.project = card.dataset.id;
  projectMenu.hidden = false;
  const rect = card.getBoundingClientRect();
  const x = keyboard ? rect.left + Math.min(40, rect.width / 2) : event.clientX;
  const y = keyboard ? rect.top + Math.min(44, rect.height / 2) : event.clientY;
  projectMenu.style.left = `${Math.max(8, Math.min(x, innerWidth - projectMenu.offsetWidth - 8))}px`;
  projectMenu.style.top = `${Math.max(8, Math.min(y, innerHeight - projectMenu.offsetHeight - 8))}px`;
  projectMenu.querySelector("button").focus({ preventScroll: true });
}

async function openDeleteProject(node) {
  if (blockedInteraction()) return;
  const target = { id: node.id, title: node.title };
  deleteTarget = target;
  const confirm = $("confirm-delete-project");
  const message = $("delete-project-description");
  const format = () => `Delete “${target.title}” and its roadmap? This also removes its project dependencies.`;
  message.textContent = format();
  confirm.disabled = true;
  deleteProjectEditor.showModal();
  try {
    const project = (await projectStore.list()).find(({ id }) => id === target.id);
    if (!project) throw new Error("This project has already been deleted.");
    if (deleteTarget !== target || !deleteProjectEditor.open) return;
    Object.assign(target, project);
    message.textContent = format();
    confirm.disabled = false;
  } catch (error) {
    if (deleteTarget === target && deleteProjectEditor.open) message.textContent = error.message;
  }
}

function setPortHighlight(port, name, enabled) {
  cardViews.get(port?.id)?.querySelector(`[data-port="${port.side}"]`)?.classList.toggle(name, enabled);
}

function cancelPort() {
  setPortHighlight(armedPort, "active", false);
  armedPort = null;
  cards.querySelectorAll(".port.target").forEach((port) => port.classList.remove("target"));
  draft?.remove();
  draft = null;
}

function choosePort(port) {
  const start = armedPort;
  cancelPort();
  if (start && start.id !== port.id && start.side !== port.side) {
    connect(start.side === "out" ? start.id : port.id, start.side === "in" ? start.id : port.id);
    return;
  }
  if (start?.id === port.id && start.side === port.side) return;
  armedPort = port;
  setPortHighlight(port, "active", true);
}

function targetPort(event, start) {
  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest(".port");
  if (!target || target.dataset.port === start.side || target.closest(".node").dataset.id === start.id) return null;
  return { id: target.closest(".node").dataset.id, side: target.dataset.port };
}

function drawDraft(start, point, target) {
  cards.querySelectorAll(".port.target").forEach((port) => port.classList.remove("target"));
  setPortHighlight(target, "target", true);
  if (!draft) {
    draft = svgElement("path", { class: "wire-stroke wire-draft" });
    wires.append(draft);
  }
  const fixed = portPosition(getNode(start.id), start.side);
  const moving = target ? portPosition(getNode(target.id), target.side) : point;
  const curve = start.side === "out" ? connectionCurve(fixed, moving) : connectionCurve(moving, fixed);
  draft.setAttribute("d", curvePath(curve));
}

function updatePanMode() {
  viewport.classList.toggle("pannable", panMode || spaceDown);
  $("pan").setAttribute("aria-pressed", String(panMode));
}

function drawSelectionBox(start, end) {
  const left = Math.min(start.x, end.x);
  const top = Math.min(start.y, end.y);
  const right = Math.max(start.x, end.x);
  const bottom = Math.max(start.y, end.y);
  Object.assign(marquee.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
  marquee.hidden = false;

  const near = toWorld({ x: left, y: top });
  const far = toWorld({ x: right, y: bottom });
  const hits = board.nodes.filter((node) => {
    const { x, y } = node;
    const { width, height } = nodeDimensions(node);
    return x <= far.x && x + width >= near.x && y <= far.y && y + height >= near.y;
  });
  if (hits.length) {
    setSelection(...hits.map(({ id }) => id));
    return;
  }
  const box = { left: near.x, top: near.y, right: far.x, bottom: far.y };
  const connections = [];
  for (const [id, wire] of edgeViews) {
    if (curveIntersectsBox(wireCurves.get(wire), box)) connections.push(id);
  }
  setSelection(...connections);
}

function beginGesture(event) {
  if (gesture || (event.button !== 0 && event.button !== 1)) return;
  if (event.button === 0 && event.target.matches(".node-panorama canvas")) return;
  const start = eventPoint(event);
  const base = { pointerId: event.pointerId, start, moved: false };
  const card = event.target.closest(".node");
  const edge = event.target.closest(".wire-group");
  const port = event.target.closest(".port");
  const control = event.target.closest("a, button, input, textarea");
  if (event.button === 0 && (event.ctrlKey || event.metaKey) && !control) {
    cancelPort();
    viewport.focus({ preventScroll: true });
    gesture = { ...base, kind: "select", previous: [...selectedIds], clicked: (card ?? edge)?.dataset.id };
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add("selecting");
    event.preventDefault();
    return;
  }
  if (event.button === 1 || panMode || spaceDown) {
    cancelPort();
    gesture = { ...base, kind: "pan", origin: { x: camera.x, y: camera.y } };
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add("panning");
    event.preventDefault();
    return;
  }
  const handle = event.target.closest(".node-resize");
  if (handle) {
    const node = getNode(card.dataset.id);
    cancelPort();
    setSelection(node.id);
    handle.focus({ preventScroll: true });
    gesture = { ...base, kind: "resize", node, card, ...nodeDimensions(node) };
    viewport.setPointerCapture(event.pointerId);
    event.preventDefault();
    return;
  }
  if (port && card) {
    const endpoint = { id: card.dataset.id, side: port.dataset.port };
    gesture = { ...base, kind: "wire", endpoint };
    viewport.setPointerCapture(event.pointerId);
    event.preventDefault();
    return;
  }
  if (card) {
    if (control || event.target.closest(".node-notes")) return;
    cancelPort();
    const id = card.dataset.id;
    if (!selectedIds.has(id)) setSelection(id);
    card.focus({ preventScroll: true });
    const members = board.nodes.filter((node) => selectedIds.has(node.id))
      .map((node) => ({ node, card: cardViews.get(node.id), x: node.x, y: node.y }));
    gesture = { ...base, kind: "move", clicked: id, members, copy: event.shiftKey && !viewingProjects };
    return;
  }
  if (edge) {
    cancelPort();
    setSelection(edge.dataset.id);
    edge.focus({ preventScroll: true });
    return;
  }
  cancelPort();
  setSelection();
  gesture = { ...base, kind: "pan", origin: { x: camera.x, y: camera.y } };
}

function moveGesture(event) {
  if (!gesture) {
    if (armedPort && viewport.contains(event.target)) drawDraft(armedPort, toWorld(eventPoint(event)), targetPort(event, armedPort));
    return;
  }
  if (event.pointerId !== gesture.pointerId) return;
  const position = eventPoint(event);
  const dx = position.x - gesture.start.x;
  const dy = position.y - gesture.start.y;
  if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
  if (!gesture.moved) {
    gesture.moved = true;
    if (!viewport.hasPointerCapture(event.pointerId)) viewport.setPointerCapture(event.pointerId);
    if (gesture.kind === "move" || gesture.kind === "resize") gesture.before = structuredClone(board);
    if (gesture.kind === "move") {
      if (gesture.copy) {
        gesture.original = [...selectedIds];
        const cloned = duplicateNodes(board, selectedIds, uniqueId);
        board.nodes.push(...cloned.nodes);
        board.edges.push(...cloned.edges);
        setSelection(...cloned.nodes.map(({ id }) => id));
        renderBoard();
        gesture.members = cloned.nodes.map((node) => ({ node, card: cardViews.get(node.id), x: node.x, y: node.y }));
      }
      for (const { card } of gesture.members) card.classList.add("dragging");
    }
    if (gesture.kind === "wire") {
      cancelPort();
      setPortHighlight(gesture.endpoint, "active", true);
    }
  }
  if (gesture.kind === "select") {
    drawSelectionBox(gesture.start, position);
    return;
  }
  if (gesture.kind === "wire") {
    drawDraft(gesture.endpoint, toWorld(position), targetPort(event, gesture.endpoint));
    return;
  }
  if (gesture.kind === "pan") {
    viewport.classList.add("panning");
    camera.x = gesture.origin.x + dx;
    camera.y = gesture.origin.y + dy;
    updateCamera();
    return;
  }
  const movedIds = new Set();
  const offsetX = Math.round(dx / camera.scale);
  const offsetY = Math.round(dy / camera.scale);
  if (gesture.kind === "resize") {
    const { node, card, width, height } = gesture;
    resizeCard(node, card, width + offsetX, height + offsetY);
    return;
  }
  for (const { node, card, x, y } of gesture.members) {
    node.x = x + offsetX;
    node.y = y + offsetY;
    movedIds.add(node.id);
    positionCard(card, node);
  }
  redrawNodeGeometry(movedIds);
}

function resizeCard(node, card, width, height) {
  const { maxWidth, maxHeight } = nodeSizeLimits;
  const media = mediaSize(node);
  const { minWidth, minHeight } = media ?? nodeSizeLimits;
  width = Math.min(maxWidth, Math.max(minWidth, width));
  height = Math.min(maxHeight, Math.max(minHeight, height));
  const current = nodeDimensions(node);
  if (width === current.width && height === current.height) return false;
  if (width === (media?.width ?? nodeWidth)) delete node.width;
  else node.width = width;
  if (height === (media?.height ?? nodeHeight)) delete node.height;
  else node.height = height;
  positionCard(card, node);
  redrawNodeGeometry(new Set([node.id]));
  return true;
}

function redrawNodeGeometry(ids) {
  for (const edge of board.edges) {
    if (ids.has(edge.from) || ids.has(edge.to)) placeWire(edgeViews.get(edge.id), getNode(edge.from), getNode(edge.to));
  }
  positionRouteGroups();
  renderMinimap();
}

function commitGeometry(before) {
  checkpoint(before);
  $("undo").disabled = false;
  $("redo").disabled = true;
  saveBoard();
}

function finishGesture(event, cancelled = false) {
  if (!gesture || event.pointerId !== gesture.pointerId) return;
  const finished = gesture;
  gesture = null;
  if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
  viewport.classList.remove("panning");
  if (finished.kind === "select") {
    if (cancelled) setSelection(...finished.previous);
    else if (finished.moved) drawSelectionBox(finished.start, eventPoint(event));
    else if (finished.clicked) {
      const views = edgeViews.has(finished.clicked) ? edgeViews : cardViews;
      const next = new Set(finished.previous.filter((id) => views.has(id)));
      if (!next.delete(finished.clicked)) next.add(finished.clicked);
      setSelection(...next);
    } else setSelection();
    viewport.classList.remove("selecting");
    marquee.hidden = true;
    return;
  }
  if (finished.kind === "resize") {
    if (!finished.moved) return;
    const { node, card, width, height, before } = finished;
    if (cancelled) resizeCard(node, card, width, height);
    else if (width !== nodeDimensions(node).width || height !== nodeDimensions(node).height) commitGeometry(before);
    return;
  }
  if (finished.kind === "move") {
    if (finished.moved) {
      for (const { card } of finished.members) card.classList.remove("dragging");
      const changed = finished.members.some(({ node, x, y }) => node.x !== x || node.y !== y);
      if (cancelled || (finished.copy && !changed)) {
        board = finished.before;
        if (finished.copy) setSelection(...finished.original);
        renderBoard();
      } else if (changed) {
        commitGeometry(finished.before);
      }
    } else if (!cancelled) {
      setSelection(finished.clicked);
    }
    return;
  }
  if (finished.kind !== "wire") return;
  const start = finished.endpoint;
  if (!finished.moved && !cancelled) {
    choosePort(start);
    return;
  }
  const target = cancelled ? null : targetPort(event, start);
  const hit = cancelled ? null : document.elementFromPoint(event.clientX, event.clientY);
  setPortHighlight(start, "active", false);
  cancelPort();
  if (target) {
    connect(start.side === "out" ? start.id : target.id, start.side === "in" ? start.id : target.id);
  } else if (!viewingProjects && start.side === "out" && hit && viewport.contains(hit) && !hit.closest(".node, .wire-group")) {
    const point = toWorld(eventPoint(event));
    editNode({ parent: start.id, point: { x: Math.round(point.x), y: Math.round(point.y - portY) }, keepPosition: true });
  }
}

function buildPalette() {
  for (const [key, type] of Object.entries(types)) {
    $("node-type").add(new Option(type.label, key));
    const item = document.createElement("button");
    item.type = "button";
    item.className = "palette-item";
    item.dataset.type = key;
    item.draggable = true;
    item.innerHTML = `<span class="node-icon">${icon(type.icon)}</span><span class="palette-copy"><strong>${type.label}</strong><small>${type.detail}</small></span>${icon("grip")}`;
    item.addEventListener("click", () => editNode({ type: key }));
    item.addEventListener("dragstart", (event) => {
      event.dataTransfer.setData("application/x-waymark-node", key);
      event.dataTransfer.effectAllowed = "copy";
    });
    item.addEventListener("dragend", () => viewport.classList.remove("drop-ready"));
    $("node-library").append(item);
  }
  for (const [id, label] of Object.entries(outcomes)) {
    $("research-outcome").add(new Option(label, id));
    $("find-outcome").add(new Option(label, id));
  }
  for (const [field, limit] of Object.entries(researchText)) $(`research-${field}`).maxLength = limit;
  $("editor-testing").innerHTML = testingButtons("untested");
  $("node-card-note").maxLength = cardNoteLimit;
}

function openBoardEditor(action = "rename", project) {
  if (!activeProject || transitioning || (viewingProjects && action !== "new" && !project)) return;
  $("board-menu").open = false;
  boardEditor.dataset.action = action;
  boardEditor.dataset.project = project?.id ?? "";
  $("board-editor-heading").textContent = { new: "New project", duplicate: "Duplicate project", rename: "Rename project" }[action];
  $("board-title-input").value = { new: "", duplicate: labelCopy(board.title, " (copy)"), rename: project?.title ?? board.title }[action];
  $("board-title-input").setCustomValidity("");
  $("save-board-name").textContent = action === "rename" ? "Save name" : "Create project";
  boardEditor.showModal();
  $("board-title-input").select();
}

async function openCanvas(url) {
  if (transitioning || gesture) return;
  setProjectBusy(true);
  await startSave();
  if (savePending) {
    setProjectBusy(false);
    showToast("Save the current changes before switching views.");
    return;
  }
  flushCameraViews();
  location.assign(url);
}

function followCanvasLink(event, link) {
  if (event.button !== 0 || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  void openCanvas(link.href);
}

function placeProjectsByPriority(projects, x, positions) {
  for (const nodes of projectsByPriority(projects).values()) {
    let y = 0;
    let columnWidth = 0;
    for (const node of nodes) {
      positions.set(node.id, { x, y });
      y += (node.height ?? nodeHeight) + 62;
      columnWidth = Math.max(columnWidth, node.width ?? nodeWidth);
    }
    x += columnWidth + 84;
  }
  return x;
}

function arrangeProjects() {
  const positions = new Map();
  const groupPositions = new Map();
  let x = placeProjectsByPriority(board.nodes.filter(({ groupId }) => !groupId), 0, positions);
  for (const group of board.groups) {
    groupPositions.set(group.id, { x, y: 0 });
    const members = board.nodes.filter(({ groupId }) => groupId === group.id);
    x = members.length ? placeProjectsByPriority(members, x, positions) : x + nodeWidth + 84;
  }
  const moved = (items, placements) => items.some(({ id, x, y }) => x !== placements.get(id).x || y !== placements.get(id).y);
  if (!moved(board.nodes, positions) && !moved(board.groups, groupPositions)) {
    fitBoard();
    return;
  }
  checkpoint();
  for (const node of board.nodes) Object.assign(node, positions.get(node.id));
  for (const group of board.groups) Object.assign(group, groupPositions.get(group.id));
  renderBoard();
  fitBoard();
  saveBoard();
}

function focusProjectGroup(id) {
  const item = routeGroups.find(({ project }) => project?.id === id);
  if (!item) return;
  const { left, top, right, bottom } = item.rect;
  camera.scale = Math.max(.18, Math.min(1, (viewport.clientWidth - 64) / (right - left), (viewport.clientHeight - 170) / (bottom - top)));
  focusPoint((left + right) / 2, (top + bottom) / 2);
}

function openGroupEditor(group) {
  if (!viewingProjects || !activeProject) return;
  cancelPort();
  if (blockedInteraction()) return;
  const selectedProjects = group ? [] : board.nodes.filter(({ id }) => selectedIds.has(id));
  newGroupSelection = selectedProjects.length ? new Set(selectedProjects.map(({ id }) => id)) : null;
  groupEditor.dataset.group = group?.id ?? "";
  $("group-editor-heading").textContent = group ? "Edit group" : "New group";
  $("save-group").textContent = group ? "Save group" : "Create group";
  $("remove-group").hidden = !group;
  const name = $("group-title-input");
  name.value = group?.title ?? "";
  name.setCustomValidity("");
  const summary = $("group-selection-summary");
  summary.hidden = !newGroupSelection;
  summary.textContent = selectedProjects.length === 1 ? "1 selected project" : `${selectedProjects.length} selected projects`;
  $("group-members-field").hidden = Boolean(newGroupSelection) || !board.nodes.length;
  if (!newGroupSelection) {
    const titles = projectTitles(board.nodes);
    const options = [...projectsByPriority().values()].flat().map((project) => {
      const label = document.createElement("label");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.name = "project";
      checkbox.value = project.id;
      checkbox.checked = Boolean(group) && project.groupId === group.id;
      label.append(checkbox, titles.get(project.id));
      return label;
    });
    $("group-members-list").replaceChildren(...options);
  }
  groupEditor.showModal();
  name.select();
}

function openAssignGroupEditor() {
  if (!viewingProjects || !activeProject) return;
  cancelPort();
  if (blockedInteraction()) return;
  const members = board.nodes.filter(({ id }) => selectedIds.has(id));
  if (!members.length) return;
  const groups = board.groups.filter(({ id }) => members.some(({ groupId }) => groupId !== id));
  if (!groups.length) {
    showToast("The selection is already in the only group.");
    return;
  }
  assignGroupSelection = new Set(members.map(({ id }) => id));
  $("assign-group-summary").textContent = members.length === 1 ? "1 selected project" : `${members.length} selected projects`;
  const labels = projectTitles(board.groups);
  const options = groups.map(({ id }) => new Option(labels.get(id), id));
  $("assign-group-target").replaceChildren(...options);
  assignGroupEditor.showModal();
}

function addGroupMembers(group, members, current, occupied) {
  let y = current.length ? Math.max(...current.map((node) => node.y + nodeDimensions(node).height)) + 30 : group.y;
  for (let index = 0; index < members.length; index += 2) {
    let x = group.x;
    const row = members.slice(index, index + 2).map((node) => ({ node, ...nodeDimensions(node) }));
    const rowHeight = Math.max(...row.map(({ height }) => height));
    if (occupied) {
      const width = row.reduce((total, item) => total + item.width, 30 * (row.length - 1));
      y = freeSpot(occupied, { x, y, width, height: rowHeight }).y;
    }
    for (const { node, width } of row) {
      Object.assign(node, { groupId: group.id, x, y });
      x += width + 30;
    }
    y += rowHeight + 30;
  }
}

async function createVisibleProject(newBoard) {
  if (!viewingProjects) return transitionProject(() => projectStore.create(newBoard));
  let projectId;
  const opened = await transitionProject(async () => {
    projectId = (await projectStore.create(newBoard)).id;
    return projectStore.portfolio();
  });
  const node = getNode(projectId);
  if (opened && node) {
    ensureVisible(node);
    setSelection(node.id);
  }
  return opened;
}

function renderProjectFind() {
  const query = $("find-input").value.trim().toLowerCase();
  const results = $("find-results");
  const titles = projectTitles(board.nodes);
  const matches = [...projectsByPriority().values()].flat().filter((node) => titles.get(node.id).toLowerCase().includes(query));
  results.replaceChildren();
  for (const node of matches) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "find-result";
    item.dataset.type = "project";
    item.innerHTML = `<span class="node-icon">${icon("board")}</span><span class="result-content"><strong></strong></span><span class="project-priority"></span>`;
    item.querySelector("strong").textContent = titles.get(node.id);
    item.querySelector(".project-priority").textContent = priorityLabel(node.priority);
    item.addEventListener("click", () => {
      findEditor.close();
      camera.scale = Math.max(.85, camera.scale);
      focusPoint(node.x + (node.width ?? nodeWidth) / 2, node.y + (node.height ?? nodeHeight) / 2);
      cardViews.get(node.id).focus({ preventScroll: true });
    });
    results.append(item);
  }
  $("find-count").textContent = `${matches.length} ${matches.length === 1 ? "project" : "projects"}`;
}

function showFindResults(matches, total, error = false) {
  const filter = $("find-filter").value;
  const results = $("find-results");
  const scope = $("find-scope").value;
  const projectLabels = new Map(Array.from(projectPicker.options, (option) => [option.value, option.text]));
  results.replaceChildren();
  let group;
  for (const node of matches) {
    if (filter === "active" && group !== node.status) {
      group = node.status;
      const heading = document.createElement("h3");
      heading.textContent = statuses[group];
      results.append(heading);
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "find-result";
    button.dataset.type = node.type;
    button.dataset.project = node.projectId;
    const verdict = node.outcome === "unassessed" ? "" : `<span class="outcome-mark" data-outcome="${node.outcome}">${icon(outcomeIcons[node.outcome])}${outcomes[node.outcome]}</span>`;
    button.innerHTML = `<span class="node-icon">${icon(types[node.type].icon)}</span><span class="result-content"><strong></strong><small></small><span class="result-project"></span></span><span class="result-badges"><span class="result-status" data-status="${node.status}"><span class="workflow-dot"></span>${statuses[node.status]}</span>${verdict}</span>`;
    button.querySelector("strong").textContent = node.title;
    button.querySelector("small").textContent = node.preview || types[node.type].label;
    button.querySelector(".result-project").textContent = scope === "all" ? (projectLabels.get(node.projectId) ?? node.projectTitle) : "";
    button.addEventListener("click", () => void openResult(node));
    results.append(button);
  }
  if (!matches.length) {
    const empty = document.createElement("p");
    empty.textContent = filter === "active" && $("find-outcome").value === "all" && !$("find-input").value.trim()
      ? "Set a node to Next or In progress to see it here."
      : "No matching nodes.";
    results.append(empty);
  }
  const count = total > searchLimit ? `Showing ${searchLimit} of ${total} nodes` : `${total} ${total === 1 ? "node" : "nodes"}`;
  $("find-count").textContent = error ? `${count} in this project. Other projects are unavailable.` : count;
}

async function openResult(result) {
  const reviewResearch = result.outcome !== "unassessed" && !$("review-modes").hidden && $("review-results").getAttribute("aria-pressed") === "true";
  findEditor.close();
  if (result.projectId !== activeProject.id) {
    const opened = await transitionProject(() => projectStore.get(result.projectId));
    if (!opened) return;
  }
  const node = getNode(result.id);
  if (!node) {
    showToast("That node was removed from the project.");
    return;
  }
  camera.scale = Math.max(.85, camera.scale);
  focusPoint(node.x + (node.width ?? nodeWidth) / 2, node.y + (node.height ?? nodeHeight) / 2);
  cardViews.get(node.id).focus({ preventScroll: true });
  if (reviewResearch) editNode({ node, panel: "research" });
}

async function renderFind() {
  if (viewingProjects) {
    renderProjectFind();
    return;
  }
  searchController?.abort();
  const controller = new AbortController();
  searchController = controller;
  const query = $("find-input").value;
  const filter = $("find-filter").value;
  const outcome = $("find-outcome").value;
  const local = searchResults([{ id: activeProject.id, board }], query, filter, outcome);
  if ($("find-scope").value === "current") {
    showFindResults(local.matches, local.total);
    return;
  }
  $("find-count").textContent = "Searching projects…";
  $("find-results").replaceChildren();
  try {
    const others = await projectStore.search(query, filter, outcome, activeProject.id, controller.signal);
    if (controller.signal.aborted) return;
    const matches = sortResults([...local.matches, ...others.matches], filter).slice(0, searchLimit);
    showFindResults(matches, local.total + others.total);
  } catch {
    if (!controller.signal.aborted) showFindResults(local.matches, local.total, true);
  }
}

function openFind(review = false) {
  if (!activeProject || blockedInteraction()) return;
  $("find-heading").textContent = viewingProjects ? "Find projects" : review ? "Review projects" : "Find nodes";
  $("review-modes").hidden = !review;
  $("find-input").value = "";
  $("find-scope").value = "all";
  setReviewMode(false);
  findEditor.showModal();
  $("find-input").focus();
  void renderFind();
}

function setReviewMode(results) {
  $("review-upcoming").setAttribute("aria-pressed", String(!results));
  $("review-results").setAttribute("aria-pressed", String(results));
  $("find-filter").value = results || $("review-modes").hidden ? "all" : "active";
  $("find-outcome").value = results ? "evaluated" : "all";
}

function openDrafts() {
  $("board-menu").open = false;
  const results = $("draft-results");
  results.replaceChildren();
  for (const { key, draft } of projectStore.otherDrafts()) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "find-result";
    button.textContent = `${draft.board.title} · ${new Date(draft.when).toLocaleString()}`;
    button.addEventListener("click", async () => {
      draftEditor.close();
      const opened = await transitionProject(() => projectStore.create({ ...draft.board, title: labelCopy(draft.board.title, " (recovered)") }));
      if (opened) {
        projectStore.forgetDraft(key);
        renderPicker();
        showToast("Draft recovered as a separate project.");
      }
    });
    results.append(button);
  }
  if (!results.childElementCount) return;
  draftEditor.showModal();
}

function exportBoard() {
  const file = new Blob([JSON.stringify(board, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${board.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "roadmap"}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast("Roadmap exported.");
}

function requiredTitle(input) {
  const title = input.value.trim();
  if (!title) {
    input.setCustomValidity("Enter a title.");
    input.reportValidity();
  }
  return title;
}

function boardClipboardAvailable(event) {
  return !viewingProjects && activeProject && !blockedInteraction() && event.clipboardData
    && !event.target.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false])");
}

document.addEventListener("copy", (event) => {
  if (!boardClipboardAvailable(event) || !window.getSelection()?.isCollapsed) return;
  const nodes = board.nodes.filter(({ id }) => selectedIds.has(id));
  if (!nodes.length) return;
  const edges = board.edges.filter(({ from, to }) => selectedIds.has(from) && selectedIds.has(to));
  const payload = JSON.stringify({ version: 1, title: "Clipboard", nodes, edges });
  event.preventDefault();
  event.clipboardData.setData(clipboardType, payload);
  event.clipboardData.setData("text/plain", clipboardPrefix + payload);
  showToast(`${nodes.length} ${nodes.length === 1 ? "node" : "nodes"} copied.`);
});

document.addEventListener("paste", (event) => {
  if (!boardClipboardAvailable(event)) return;
  const text = event.clipboardData.getData("text/plain");
  const payload = event.clipboardData.getData(clipboardType) || (text.startsWith(clipboardPrefix) ? text.slice(clipboardPrefix.length) : "");
  if (!payload || payload.length > 5000000) return;
  event.preventDefault();
  let source;
  try { source = readBoard(JSON.parse(payload)); }
  catch { showToast("This clipboard data is not a Waymark node selection."); return; }
  if (!source.nodes.length) return;
  const copy = duplicateNodes(source, new Set(source.nodes.map(({ id }) => id)), uniqueId);
  const left = Math.min(...copy.nodes.map(({ x }) => x));
  const top = Math.min(...copy.nodes.map(({ y }) => y));
  const point = toWorld(canvasPointer ?? { x: viewport.clientWidth / 2 - 90, y: viewport.clientHeight / 2 - 55 });
  let offset = 0;
  while (copy.nodes.some((node) => board.nodes.some((other) => Math.abs(other.x - node.x - point.x + left - offset) < 16
    && Math.abs(other.y - node.y - point.y + top - offset) < 16))) offset += 30;
  for (const node of copy.nodes) {
    node.x += Math.round(point.x - left) + offset;
    node.y += Math.round(point.y - top) + offset;
  }
  checkpoint();
  board.nodes.push(...copy.nodes);
  board.edges.push(...copy.edges);
  setSelection(...copy.nodes.map(({ id }) => id));
  renderBoard();
  saveBoard();
  viewport.focus({ preventScroll: true });
});

$("node-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (importingMedia) return;
  const title = requiredTitle($("node-title"));
  if (!title) return;
  const state = editorState;
  const { id, parent, connection, point, start, keepPosition } = state;
  const existing = getNode(id);
  if ((id && !existing) || (parent && !getNode(parent))) {
    nodeEditor.close();
    showToast("That node has changed. Reopen it before saving.");
    return;
  }
  const type = $("node-type").value;
  const body = $("node-body").value;
  const cardNote = $("node-card-note").value;
  const status = state.status;
  const research = readResearch(Object.fromEntries(["outcome", ...Object.keys(researchText)].map((field) => [field, $(`research-${field}`).value])));
  const media = await importNodeMedia(type, existing);
  if (!media || editorState !== state || !nodeEditor.open) return;
  const connectionIndex = connection ? board.edges.indexOf(connection) : -1;
  if (connection && connectionIndex < 0) {
    nodeEditor.close();
    showToast("That connection has changed. Open the connection again to insert a node.");
    return;
  }
  const formatChanged = Object.hasOwn(media, "imageFormat") && media.imageFormat !== (existing?.imageFormat ?? null);
  const websiteChanged = Boolean(media.showcaseId || media.showcaseUrl);
  if (existing && existing.title === title && existing.type === type && existing.body === body && (existing.cardNote ?? "") === cardNote && (existing.status ?? "unplanned") === status
      && !websiteChanged && !media.panoramaId && !formatChanged && JSON.stringify(readResearch(existing.research)) === JSON.stringify(research)) {
    nodeEditor.close();
    return;
  }
  checkpoint();
  const node = existing ?? { id: uniqueId(), x: Math.round(point.x), y: Math.round(point.y) };
  Object.assign(node, { title, type, body, status });
  if (media.showcaseId) node.showcaseId = media.showcaseId;
  if (media.showcaseUrl) node.showcaseUrl = media.showcaseUrl;
  if (media.panoramaId) node.panoramaId = media.panoramaId;
  if (media.panoramaId || type !== "panorama" || media.imageFormat === null) delete node.imageFormat;
  if (media.imageFormat) node.imageFormat = media.imageFormat;
  if (type !== "showcase" || media.showcaseUrl) delete node.showcaseId;
  if (type !== "showcase" || media.showcaseId) delete node.showcaseUrl;
  if (type !== "panorama") delete node.panoramaId;
  if (cardNote) node.cardNote = cardNote;
  else delete node.cardNote;
  if (hasResearch(research)) node.research = research;
  else delete node.research;
  if (!existing) {
    if (connection) Object.assign(node, positionInsertedNode(node, connection, point));
    else if (mediaSize(node) && !keepPosition) {
      const spot = freeSpot(board.nodes, { ...start, ...nodeDimensions(node) });
      Object.assign(node, { x: Math.round(spot.x), y: Math.round(spot.y) });
    }
    board.nodes.push(node);
  }
  if (parent) board.edges.push(makeEdge(parent, node.id));
  if (connection) {
    // Keep the original position in the edge order used by Start groups.
    board.edges.splice(connectionIndex, 1, makeEdge(connection.from, node.id), makeEdge(node.id, connection.to));
  }
  setSelection(node.id);
  nodeEditor.close();
  renderBoard();
  if (websiteChanged || media.panoramaId || formatChanged) focusMediaCard(node);
  else ensureVisible(node);
  saveBoard();
  const card = cardViews.get(node.id);
  card.focus({ preventScroll: true });
  if (media.skipped) showToast(`Site copy saved. ${media.skipped} referenced resources could not be captured.`);
});

$("board-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const title = requiredTitle($("board-title-input"));
  if (!title) return;
  const { action, project: projectId } = boardEditor.dataset;
  boardEditor.close();
  if (action === "new") {
    void createVisibleProject(emptyBoard(title));
  } else if (action === "duplicate") {
    void transitionProject(() => projectStore.create({ ...board, title }));
  } else if (projectId) {
    if (title === getNode(projectId)?.title) return;
    void transitionProject(async () => {
      const project = await projectStore.get(projectId);
      if (title !== project.board.title) await projectStore.save(projectId, project.revision, { ...project.board, title });
      return projectStore.portfolio();
    }, { fit: false, preserveSelection: true }).then((renamed) => {
      if (renamed) cardViews.get(projectId)?.focus({ preventScroll: true });
    });
  } else if (title !== board.title) {
    checkpoint();
    board.title = title;
    renderBoard();
    saveBoard();
  }
});

$("group-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const title = requiredTitle($("group-title-input"));
  if (!title) return;
  if (newGroupSelection) {
    const members = board.nodes.filter(({ id }) => newGroupSelection.has(id));
    groupEditor.close();
    if (!members.length) return;
    checkpoint();
    const id = uniqueId();
    const x = Math.min(...members.map((node) => node.x));
    const y = Math.min(...members.map((node) => node.y));
    board.groups.push({ id, title, x, y });
    for (const node of members) node.groupId = id;
    renderBoard();
    saveBoard();
    return;
  }
  const groupId = groupEditor.dataset.group;
  const existing = board.groups.find(({ id }) => id === groupId);
  const picked = new Set(new FormData(event.target).getAll("project"));
  const added = board.nodes.filter(({ id, groupId: current }) => picked.has(id) && (!existing || current !== groupId));
  const removed = existing ? board.nodes.filter(({ id, groupId: current }) => current === groupId && !picked.has(id)) : [];
  groupEditor.close();
  if (existing?.title === title && !added.length && !removed.length) return;
  checkpoint();
  const content = bounds();
  const center = toWorld({ x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 });
  const group = existing ?? {
    id: uniqueId(), title,
    x: Math.round(content ? content.right + 80 : center.x - nodeWidth / 2),
    y: Math.round(content ? content.top + 46 : center.y),
  };
  group.title = title;
  if (!existing) board.groups.push(group);
  const rect = routeGroups.find(({ project }) => project?.id === group.id)?.rect;
  if (rect && (added.length || removed.length)) {
    group.x = rect.left + 24;
    group.y = rect.top + 46;
  }
  const remaining = board.nodes.filter(({ groupId: current, id }) => current === group.id && picked.has(id));
  addGroupMembers(group, added, remaining);
  const ungroupedX = projectGroupBounds(group, [...remaining, ...added]).right + 42;
  for (const node of removed) {
    delete node.groupId;
    const { width, height } = nodeDimensions(node);
    Object.assign(node, freeSpot(board.nodes.filter((other) => other !== node), { x: ungroupedX, y: node.y, width, height }));
  }
  renderBoard();
  focusProjectGroup(group.id);
  saveBoard();
});

$("assign-group-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const id = $("assign-group-target").value;
  const group = board.groups.find((item) => item.id === id);
  const added = board.nodes.filter((node) => assignGroupSelection.has(node.id) && node.groupId !== id);
  assignGroupEditor.close();
  if (!group || !added.length) return;
  checkpoint();
  const current = board.nodes.filter(({ groupId }) => groupId === id);
  const { left, top } = projectGroupBounds(group, current);
  Object.assign(group, { x: left + 24, y: top + 46 });
  const moving = new Set(added);
  const occupied = board.nodes.filter((node) => !moving.has(node) && node.groupId !== id);
  addGroupMembers(group, added, current, occupied);
  renderBoard();
  focusProjectGroup(id);
  saveBoard();
});

$("remove-group").addEventListener("click", () => {
  const id = groupEditor.dataset.group;
  if (!board.groups.some((group) => group.id === id)) return;
  checkpoint();
  groupEditor.close();
  board.groups = board.groups.filter((group) => group.id !== id);
  for (const node of board.nodes) if (node.groupId === id) delete node.groupId;
  renderBoard();
  saveBoard();
});

$("delete-project-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const target = deleteTarget;
  if (!target?.revision || transitioning) return;
  deleteProjectEditor.close();
  const deleted = await transitionProject(async () => {
    await projectStore.remove(target.id, target.revision);
    return projectStore.portfolio();
  });
  if (deleted) showToast(`Deleted “${target.title}”.`);
});

for (const input of [$("node-title"), $("board-title-input"), $("group-title-input")]) input.addEventListener("input", () => input.setCustomValidity(""));
for (const button of document.querySelectorAll(".close-dialog")) button.addEventListener("click", () => button.closest("dialog").close());
$("board-title").addEventListener("click", () => openBoardEditor());
$("rename-board").addEventListener("click", () => openBoardEditor());
$("add-project").addEventListener("click", () => openBoardEditor("new"));
$("workspace-link").addEventListener("click", (event) => followCanvasLink(event, $("workspace-link")));
$("arrange-projects").addEventListener("click", arrangeProjects);
$("add-to-group").addEventListener("click", openAssignGroupEditor);
$("add-group").addEventListener("click", () => openGroupEditor());
$("duplicate-board").addEventListener("click", () => openBoardEditor("duplicate"));
$("restore-draft").addEventListener("click", openDrafts);
$("board-menu").addEventListener("toggle", () => {
  if ($("board-menu").open) $("restore-draft").hidden = !projectStore.otherDrafts().length;
});
projectPicker.addEventListener("change", () => {
  const id = projectPicker.value;
  if (id && id !== activeProject?.id) void transitionProject(() => projectStore.get(id));
});
$("save-status").addEventListener("click", () => {
  if (saveError) startSave();
  else if (!activeProject && !transitioning) void initializeProjects();
});
$("canvas-search").addEventListener("click", () => openFind());
$("sidebar-search").addEventListener("click", () => openFind());
$("review-work").addEventListener("click", () => openFind(true));
for (const [id, results] of [["review-upcoming", false], ["review-results", true]]) {
  $(id).addEventListener("click", () => { setReviewMode(results); void renderFind(); });
}
$("find-input").addEventListener("input", () => void renderFind());
$("find-scope").addEventListener("change", () => void renderFind());
$("find-filter").addEventListener("change", () => void renderFind());
$("find-outcome").addEventListener("change", () => void renderFind());
findEditor.addEventListener("close", () => searchController?.abort());
$("find-input").addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown") $("find-results").querySelector("button")?.focus();
  if (event.key === "Enter") $("find-results").querySelector("button")?.click();
});
$("delete-selection").addEventListener("click", deleteSelection);
$("node-tabs").addEventListener("click", (event) => {
  const tab = event.target.closest("button[data-panel]");
  if (tab) changeNodePanel(tab.dataset.panel);
});
$("node-tabs").addEventListener("keydown", (event) => {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const panel = event.key === "Home" ? "details" : event.key === "End" ? "research"
    : nodeEditor.dataset.panel === "details" ? "research" : "details";
  changeNodePanel(panel);
  $(`tab-${panel}`).focus();
});
$("editor-testing").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-testing]");
  if (!button || button.getAttribute("aria-pressed") === "true") return;
  const updated = { status: editorState.status, research: { outcome: $("research-outcome").value } };
  setTestingState(updated, button.dataset.testing);
  editorState.status = updated.status;
  $("research-outcome").value = updated.research?.outcome ?? "unassessed";
  syncEditorTesting();
});
$("research-outcome").addEventListener("change", syncEditorTesting);
$("node-type").addEventListener("change", syncEditorTesting);
$("node-type").addEventListener("change", updateNodeFields);
$("panorama-format").addEventListener("change", updatePanoramaFormat);
$("panorama-image").addEventListener("change", updatePanoramaFormat);
nodeEditor.addEventListener("cancel", (event) => { if (importingMedia) event.preventDefault(); });
panoramaView.addEventListener("close", () => {
  panoramaController?.abort();
  panoramaRenderer?.dispose();
  panoramaRenderer = null;
  $("panorama-photo").removeAttribute("src");
});
$("panorama-reset").addEventListener("click", () => panoramaRenderer?.reset());
document.addEventListener("pointerdown", (event) => {
  if (!event.target.closest(".board-menu")) $("board-menu").open = false;
  if (!projectMenu.contains(event.target)) closeProjectMenu();
});

$("add-node").addEventListener("click", () => viewingProjects ? openBoardEditor("new") : editNode());
$("first-node").addEventListener("click", () => viewingProjects ? openBoardEditor("new") : editNode({ type: "start" }));
$("export-board").addEventListener("click", exportBoard);
$("import-board").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", async (event) => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  try {
    if (file.size > 5000000) throw new Error("Choose a Waymark roadmap file under 5 MB.");
    const imported = readBoard(JSON.parse(await file.text()));
    const opened = await createVisibleProject(imported);
    if (opened) showToast("Roadmap imported as a separate project.");
  } catch (error) {
    showToast(error instanceof SyntaxError ? "This file is not valid JSON." : error.message);
  }
});

$("undo").addEventListener("click", () => historyStep(true));
$("redo").addEventListener("click", () => historyStep(false));
$("fit").addEventListener("click", fitBoard);
$("zoom-in").addEventListener("click", () => zoomAt(camera.scale * 1.17));
$("zoom-out").addEventListener("click", () => zoomAt(camera.scale / 1.17));
$("zoom-level").addEventListener("click", () => zoomAt(1));
$("pan").addEventListener("click", () => { panMode = !panMode; cancelPort(); updatePanMode(); });
viewport.addEventListener("wheel", (event) => {
  if (event.defaultPrevented || event.target.matches(".card-note:focus")) return;
  const notes = event.target.closest(".node-notes");
  if (notes && notes.scrollHeight > notes.clientHeight) return;
  event.preventDefault();
  if (!gesture) zoomAt(camera.scale * Math.exp(-event.deltaY * (event.deltaMode === 1 ? .037 : .0013)), eventPoint(event));
}, { passive: false });

minimap.addEventListener("click", (event) => {
  if (!miniProjection) return;
  const rect = minimap.getBoundingClientRect();
  const { ratio, offset } = miniProjection;
  focusPoint(((event.clientX - rect.left) * 164 / rect.width - offset.x) / ratio,
    ((event.clientY - rect.top) * 78 / rect.height - offset.y) / ratio);
});

outline.addEventListener("click", (event) => {
  const item = event.target.closest(".outline-item");
  if (!item) return;
  if (item.dataset.groupJump) { focusProjectGroup(item.dataset.groupJump); return; }
  const node = getNode(item.dataset.id);
  cancelPort();
  setSelection(node.id);
  if (node.showcaseId || node.showcaseUrl) focusShowcase(node);
  else ensureVisible(node);
});

cards.addEventListener("contextmenu", (event) => openProjectMenu(event));
cards.addEventListener("keydown", (event) => {
  if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) openProjectMenu(event, true);
});
projectMenu.addEventListener("click", (event) => {
  const action = event.target.closest("button")?.dataset.action;
  if (!action) return;
  const project = getNode(projectMenu.dataset.project);
  closeProjectMenu(true);
  if (!project) return;
  if (action === "rename") openBoardEditor("rename", project);
  else if (action === "delete") void openDeleteProject(project);
});
projectMenu.addEventListener("keydown", (event) => {
  event.stopPropagation();
  if (event.key === "Escape" || event.key === "Tab") {
    if (event.key === "Escape") event.preventDefault();
    closeProjectMenu(true);
  } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
    event.preventDefault();
    const [first, last] = projectMenu.querySelectorAll("button");
    const next = event.key === "Home" ? first : event.key === "End" ? last : document.activeElement === first ? last : first;
    next.focus();
  }
});

cards.addEventListener("click", (event) => {
  const link = event.target.closest("a[data-open-project]");
  if (link) {
    followCanvasLink(event, link);
    return;
  }
  const card = event.target.closest(".node");
  const button = event.target.closest("button");
  if (!card || !button) return;
  const node = getNode(card.dataset.id);
  const projectStatus = button.dataset.projectStatus;
  if (projectStatus) {
    if (projectStatus === node.status) return;
    checkpoint();
    node.status = projectStatus;
    renderBoard();
    saveBoard();
    cardViews.get(node.id).querySelector(`[data-project-status="${projectStatus}"]`).focus({ preventScroll: true });
    return;
  }
  const state = button.dataset.testing;
  if (state && state !== testingState(node)) {
    checkpoint();
    setTestingState(node, state);
    renderBoard();
    saveBoard();
    cardViews.get(node.id).querySelector(`[data-testing="${state}"]`).focus({ preventScroll: true });
    return;
  }
  if (button.dataset.port && event.detail === 0) choosePort({ id: node.id, side: button.dataset.port });
  if (button.dataset.action === "edit") editNode({ node });
  if (button.dataset.action === "attach-media") editNode({ node, focusMedia: true });
  if (button.dataset.action === "research") editNode({ node, panel: "research" });
  if (button.dataset.action === "showcase") focusShowcase(node);
  if (button.dataset.action === "retry-showcase") void loadShowcase(button.closest(".node-website"));
  if (button.dataset.action === "panorama") void openPanorama(node);
  if (button.dataset.action === "retry-inline-panorama") void openInlinePanorama(button.closest(".node-panorama"), true);
  if (button.dataset.action === "branch") editNode({ parent: node.id, point: { x: node.x + nodeDimensions(node).width + 92, y: node.y } });
});
function commitPriority(input, keepFocus) {
  const node = getNode(input.closest(".node").dataset.id);
  let priority;
  try { priority = readPriority(input.value === "" && !input.validity.badInput ? null : input.valueAsNumber); }
  catch (error) { input.value = node.priority ?? ""; showToast(error.message); return; }
  if (priority === node.priority) return;
  checkpoint();
  node.priority = priority;
  renderBoard();
  saveBoard();
  if (keepFocus) cardViews.get(node.id).querySelector(".priority-input").focus({ preventScroll: true });
}
cards.addEventListener("change", (event) => {
  if (event.target.matches(".priority-input")) commitPriority(event.target, document.activeElement === event.target);
});
cards.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target.matches(".priority-input")) {
    event.preventDefault();
    commitPriority(event.target, false);
    event.target.blur();
  }
});
cards.addEventListener("focusin", (event) => {
  const card = event.target.closest(".node");
  if (card && (event.target !== card || !selectedIds.has(card.dataset.id))) setSelection(card.dataset.id);
});
cards.addEventListener("input", (event) => {
  const input = event.target.closest(".card-note");
  if (!input) return;
  const node = getNode(input.closest(".node").dataset.id);
  if ((node.cardNote ?? "") === input.value) return;
  if (inlineNote !== input) {
    checkpoint();
    inlineNote = input;
    $("undo").disabled = false;
    $("redo").disabled = true;
  }
  if (input.value) node.cardNote = input.value;
  else delete node.cardNote;
  saveBoard(true);
});
cards.addEventListener("focusout", (event) => {
  if (event.target !== inlineNote) return;
  inlineNote = null;
  if (!saveError) startSave();
});
wires.addEventListener("focusin", (event) => {
  const edge = event.target.closest(".wire-group");
  if (edge) setSelection(edge.dataset.id);
});

viewport.addEventListener("dblclick", (event) => {
  if (panMode || spaceDown || event.ctrlKey || event.metaKey || event.target.closest("a, button, input, textarea, .node-notes, .node-panorama canvas")) return;
  const card = event.target.closest(".node");
  if (viewingProjects) {
    if (card) followCanvasLink(event, card.querySelector("[data-open-project]"));
    return;
  }
  const wire = event.target.closest(".wire-group");
  if (wire) insertOnConnection(wire.dataset.id, toWorld(eventPoint(event)));
  else if (card && card.dataset.type === "showcase") focusShowcase(getNode(card.dataset.id));
  else if (card) editNode({ node: getNode(card.dataset.id) });
  else {
    const point = toWorld(eventPoint(event));
    editNode({ point: { x: point.x - nodeWidth / 2, y: point.y - nodeHeight / 2 } });
  }
});
viewport.addEventListener("pointerdown", beginGesture);
viewport.addEventListener("keydown", (event) => {
  if (!event.target.matches(".node-resize") || blockedInteraction() || event.ctrlKey || event.metaKey || event.altKey) return;
  const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
  if (!delta) return;
  event.preventDefault();
  const card = event.target.closest(".node");
  const node = getNode(card.dataset.id);
  const { width, height } = nodeDimensions(node);
  const step = event.shiftKey ? 40 : 10;
  const before = structuredClone(board);
  if (resizeCard(node, card, width + delta[0] * step, height + delta[1] * step)) {
    setSelection(node.id);
    commitGeometry(before);
  }
});
viewport.addEventListener("pointermove", (event) => { canvasPointer = eventPoint(event); });
viewport.addEventListener("pointerleave", () => { canvasPointer = null; });
window.addEventListener("pointermove", moveGesture);
window.addEventListener("pointerup", finishGesture);
window.addEventListener("pointercancel", (event) => finishGesture(event, true));
viewport.addEventListener("lostpointercapture", (event) => finishGesture(event, true));
viewport.addEventListener("dragover", (event) => {
  if (!event.dataTransfer.types.includes("application/x-waymark-node")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
  viewport.classList.add("drop-ready");
});
viewport.addEventListener("dragleave", (event) => {
  if (!viewport.contains(event.relatedTarget)) viewport.classList.remove("drop-ready");
});
viewport.addEventListener("drop", (event) => {
  const type = event.dataTransfer.getData("application/x-waymark-node");
  if (!Object.hasOwn(types, type)) return;
  event.preventDefault();
  viewport.classList.remove("drop-ready");
  const point = toWorld(eventPoint(event));
  editNode({ type, point: { x: point.x - nodeWidth / 2, y: point.y - nodeHeight / 2 }, keepPosition: true });
});

document.addEventListener("keydown", (event) => {
  if (!activeProject || transitioning || nodeEditor.open || boardEditor.open || groupEditor.open || assignGroupEditor.open || deleteProjectEditor.open || findEditor.open || draftEditor.open || panoramaView.open
      || event.target.closest("input, textarea, select, .node-panorama canvas")) return;
  const key = event.key.toLowerCase();
  if ((event.ctrlKey || event.metaKey) && (key === "z" || key === "y")) {
    event.preventDefault();
    historyStep(key === "z" && !event.shiftKey);
  } else if (!event.ctrlKey && !event.metaKey && !event.altKey && key === "n" && !gesture) {
    event.preventDefault();
    if (viewingProjects) openBoardEditor("new");
    else editNode();
  } else if (key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    openFind();
  } else if (key === "delete") {
    event.preventDefault();
    deleteSelection();
  } else if (key === " " && !event.target.closest("button, summary, .node-notes")) {
    event.preventDefault();
    spaceDown = true;
    updatePanMode();
  } else if (key === "escape") {
    $("board-menu").open = false;
    if (gesture) finishGesture({ pointerId: gesture.pointerId }, true);
    else {
      cancelPort();
      setSelection();
    }
  } else if (key === "enter" && !viewingProjects && event.target.matches(".wire-group")) {
    event.preventDefault();
    insertOnConnection(event.target.dataset.id);
  } else if (key === "enter" && event.target.classList.contains("node")) {
    event.preventDefault();
    if (viewingProjects) void openCanvas(event.target.querySelector("a").href);
    else if (event.target.dataset.type === "showcase") focusShowcase(getNode(event.target.dataset.id));
    else editNode({ node: getNode(event.target.dataset.id) });
  }
});
window.addEventListener("keyup", (event) => {
  if (event.key === " " && spaceDown) { spaceDown = false; updatePanMode(); }
});
window.addEventListener("blur", () => {
  closeProjectMenu();
  if (gesture) finishGesture({ pointerId: gesture.pointerId }, true);
  spaceDown = false;
  updatePanMode();
});

async function initializeProjects() {
  setProjectBusy(true);
  setSaveStatus("Loading projects…");
  try {
    const migrated = await projectStore.migrate();
    const draft = projectStore.recoverableDraft();
    let record;
    if (viewingProjects) {
      record = await projectStore.portfolio();
    } else {
      projects = await projectStore.list();
      if (!projects.length) { location.replace("?view=projects"); return; }
      const previous = draft?.projectId === portfolioId ? null : draft?.projectId;
      const preferred = previous ?? params.get("project") ?? migrated ?? projectStore.active();
      const available = projects.find(({ id }) => id === preferred) ?? projects[0];
      record = await projectStore.get(available.id);
    }
    showProject(record);
    if (draft?.projectId === record.id) {
      board = draft.board;
      if (viewingProjects) portfolioBase = draft.base;
      else {
        activeProject.revision = draft.revision;
        recovery = draft.recovery;
      }
      renderBoard();
      fitBoard();
      savePending = structuredClone(board);
      if (journalBoard(savePending)) projectStore.forgetDraft(projectStore.previousDraftKey);
      startSave();
    } else {
      setSaveStatus(projectStore.shared ? "Saved" : "Not connected");
    }
  } catch (error) {
    setSaveStatus("Retry loading", true);
    showToast(error.message || "Could not open the project store.");
  } finally {
    setProjectBusy(false);
  }
}

function configureProjectsCanvas() {
  document.body.classList.add("projects-view");
  $("workspace-link").querySelector("span").textContent = "Back to project";
  $("workspace-link").title = "Back to project";
  $("workspace-link").href = "?";
  $("add-node").querySelector("span").textContent = "New project";
  $("add-node").setAttribute("aria-label", "New project");
  $("outline-heading").textContent = "Projects by priority";
  $("shortcut-add").textContent = "New project";
  $("dependency-hint").hidden = false;
  $("arrange-projects").hidden = false;
  $("add-group").hidden = false;
  routeLayer.removeAttribute("aria-hidden");
  $("review-work").hidden = true;
  $("board-title").hidden = true;
  $("portfolio-title").hidden = false;
  $("board-menu").hidden = true;
  $("catalog-controls").hidden = true;
  $("find-input").placeholder = "Find a project by name…";
  $("find-input").previousElementSibling.textContent = "Search projects";
  $("board").setAttribute("aria-label", "Projects canvas");
  viewport.setAttribute("aria-label", "Projects canvas. Press N to create a project.");
  for (const id of ["canvas-search", "sidebar-search"]) {
    $(id).setAttribute("aria-label", "Find projects");
    $(id).title = "Find projects (/)";
  }
  $("delete-selection").setAttribute("aria-label", "Remove dependency");
  $("delete-selection").title = "Remove dependency (Del)";
  $("empty-state").querySelector("h2").textContent = "Add your first project";
  $("first-node").lastChild.textContent = "New project";
}

window.addEventListener("beforeunload", (event) => {
  if (savePending || saving) event.preventDefault();
});
window.addEventListener("pagehide", flushCameraViews);
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    setProjectBusy(false);
    void refreshProjects();
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void refreshProjects();
});
setInterval(() => { if (!document.hidden) void refreshProjects(); }, 1800);
if (viewingProjects) configureProjectsCanvas();
for (const face of panoramas.faces) {
  const group = document.createElement("div");
  const id = `panorama-${face.toLowerCase()}`;
  group.innerHTML = `<label for="${id}">${face}</label><input id="${id}" type="file" accept="image/jpeg,image/png,image/webp,image/avif">`;
  $("panorama-faces").append(group);
}
buildPalette();
void initializeProjects();
viewportSize = { width: viewport.clientWidth, height: viewport.clientHeight };
new ResizeObserver(() => {
  const width = viewport.clientWidth;
  const height = viewport.clientHeight;
  camera.x += (width - viewportSize.width) / 2;
  camera.y += (height - viewportSize.height) / 2;
  viewportSize = { width, height };
  updateCamera();
}).observe(viewport);
