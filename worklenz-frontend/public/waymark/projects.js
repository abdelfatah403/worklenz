(function exposeProjects() {
  const { readBoard, emptyBoard, sample, searchResults, portfolioId, portfolioRecord, patchPortfolio, readPortfolioDraft } = globalThis.WaymarkGraph;
  const keys = {
    legacy: "waymark-roadmap-v1",
    local: "waymark-projects-v1",
    active: "waymark-active-project",
    migration: "waymark-legacy-project-id",
    journal: "waymark-draft:",
    draftKey: "waymark-active-draft",
    view: "waymark-view:",
    portfolio: "waymark-portfolio-v1",
  };
  // Waymark runs inside the project's Waymark tab. The tab (parent page) owns the session, the CSRF
  // token and the Worklenz project id, so every request goes through it.
  const bridge = (() => { try { return window.parent !== window ? window.parent.__waymarkBridge : null; } catch { return null; } })();
  const shared = Boolean(bridge);
  const scope = bridge ? `${bridge.projectId}:` : "";
  for (const name of Object.keys(keys)) keys[name] = scope + keys[name];

  function read(storage, key) {
    try { return storage.getItem(key); } catch { return null; }
  }

  function write(storage, key, value) {
    try {
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
      return true;
    } catch { return false; }
  }

  function legacyBoard() {
    try { return readBoard(JSON.parse(read(localStorage, keys.legacy))); } catch { return null; }
  }

  function localList() {
    const saved = read(localStorage, keys.local);
    if (saved) return JSON.parse(saved);
    if (initialLocal) return initialLocal;
    initialLocal = [newRecord(crypto.randomUUID(), 1, legacyBoard() ?? structuredClone(sample))];
    write(localStorage, keys.local, JSON.stringify(initialLocal));
    return initialLocal;
  }

  let initialLocal;
  function newRecord(id, revision, board) {
    return { id, revision, updatedAt: new Date().toISOString(), board };
  }

  function conflict() {
    return Object.assign(new Error("This project has a newer revision."), { status: 409 });
  }

  async function request(path, method = "GET", body) {
    if (!bridge) throw new Error("Open Waymark from the Waymark tab of a project.");
    return bridge.request(method, path, body);
  }

  function localSummary({ id, revision, updatedAt, board }) {
    return { id, revision, updatedAt, title: board.title };
  }

  async function list() {
    if (!shared) return localList().map(localSummary);
    const { projects } = await request("");
    // A project's first visit opens straight onto a board named after it (its id is the board's id, so
    // two people opening it at once end up with the same board).
    if (!projects.length && bridge.projectName) {
      const record = await create(emptyBoard(bridge.projectName), bridge.projectId);
      return [localSummary(record)];
    }
    return projects;
  }

  async function get(id) {
    if (shared) return request(`/${id}`);
    const record = localList().find((project) => project.id === id);
    if (!record) throw new Error("Project not found.");
    return { ...record, board: readBoard(record.board) };
  }

  function writeLocal(projects) {
    if (!write(localStorage, keys.local, JSON.stringify(projects))) throw new Error("Browser storage is unavailable.");
    initialLocal = projects;
  }

  async function create(board, id = crypto.randomUUID()) {
    if (shared) return request("", "POST", { id, board });
    const projects = localList();
    const previous = projects.find((project) => project.id === id);
    if (previous) return structuredClone(previous);
    const record = newRecord(id, 1, board);
    writeLocal([...projects, record]);
    return structuredClone(record);
  }

  async function save(id, revision, board) {
    if (shared) return request(`/${id}`, "PUT", { revision, board });
    const projects = localList();
    const previous = projects.find((project) => project.id === id);
    if (!previous || previous.revision !== revision) throw conflict();
    const record = newRecord(id, revision + 1, board);
    writeLocal(projects.map((project) => project.id === id ? record : project));
    return structuredClone(record);
  }

  async function remove(id, revision) {
    if (shared) await request(`/${id}`, "DELETE", { revision });
    else {
      const projects = localList();
      const previous = projects.find((project) => project.id === id);
      if (previous && previous.revision !== revision) throw conflict();
      if (previous) writeLocal(projects.filter((project) => project.id !== id));
    }
    if (active() === id) write(localStorage, keys.active, null);
    write(localStorage, keys.view + id, null);
  }

  async function portfolio(changes) {
    if (shared) return changes ? request("/canvas", "PATCH", changes) : request("/canvas");
    const catalog = localList().map(localSummary);
    const layout = JSON.parse(read(localStorage, keys.portfolio)) ?? undefined;
    const current = portfolioRecord(catalog, layout);
    if (!changes) return current;
    const updated = patchPortfolio(current, changes);
    if (updated.revision !== current.revision && !write(localStorage, keys.portfolio, JSON.stringify(updated))) throw new Error("Browser storage is unavailable.");
    return portfolioRecord(catalog, updated);
  }

  async function migrate() {
    return null;
    const legacy = legacyBoard();
    const legacySample = { ...sample, nodes: sample.nodes.map((node) => ({ ...node, status: "unplanned" })) };
    if (!legacy || JSON.stringify(legacy) === JSON.stringify(legacySample) || read(localStorage, keys.migration) === "done") return null;
    const id = read(localStorage, keys.migration) ?? crypto.randomUUID();
    if (!write(localStorage, keys.migration, id)) return null;
    const record = await create(legacy, id);
    write(localStorage, keys.migration, "done");
    return record.id;
  }

  function active(id) {
    if (id) write(localStorage, keys.active, id);
    return read(localStorage, keys.active);
  }

  function view(id, camera) {
    const key = keys.view + id;
    if (camera) return write(localStorage, key, JSON.stringify(camera));
    try {
      const data = JSON.parse(read(localStorage, key));
      return data && Number.isFinite(data.x) && Number.isFinite(data.y) && data.scale >= .18 && data.scale <= 2.8 ? data : null;
    } catch { return null; }
  }

  async function search(query, filter, outcome, exclude, signal) {
    if (!shared) return searchResults(localList().filter(({ id }) => id !== exclude), query, filter, outcome);
    const parameters = new URLSearchParams({ query, filter, outcome, exclude });
    return bridge.request("GET", `/search?${parameters}`, undefined, signal);
  }

  const previousDraftKey = read(sessionStorage, keys.draftKey);
  const currentDraftKey = keys.journal + crypto.randomUUID();
  function rememberDraft(draft) {
    const written = write(localStorage, currentDraftKey, JSON.stringify(draft));
    if (written) write(sessionStorage, keys.draftKey, currentDraftKey);
    return written;
  }

  function forgetDraft(key = currentDraftKey) {
    write(localStorage, key, null);
    if (read(sessionStorage, keys.draftKey) === key) write(sessionStorage, keys.draftKey, null);
  }

  function readDraft(key) {
    try {
      const saved = JSON.parse(read(localStorage, key));
      if (saved?.projectId === portfolioId) return { ...saved, board: readPortfolioDraft(saved.board), base: readPortfolioDraft(saved.base) };
      return saved && { ...saved, board: readBoard(saved.board) };
    } catch { return null; }
  }

  function recoverableDraft() {
    return previousDraftKey && readDraft(previousDraftKey);
  }

  function otherDrafts() {
    try {
      return Object.keys(localStorage).filter((key) => key.startsWith(keys.journal) && key !== currentDraftKey)
        .map((key) => ({ key, draft: readDraft(key) }))
        .filter(({ draft }) => draft && draft.projectId !== portfolioId && Date.now() - draft.when > 15000);
    } catch { return []; }
  }

  // Images of the nodes: kept on the Worklenz server, through the tab (session and CSRF token).
  function mediaUrl(path) {
    if (!bridge?.mediaUrl) throw new Error("Open Waymark from the Waymark tab of a project.");
    return bridge.mediaUrl(path);
  }

  async function createPanorama(mode, blobs, signal, names, onProgress) {
    if (!bridge?.createPanorama) throw new Error("Open Waymark from the Waymark tab of a project.");
    return bridge.createPanorama(mode, blobs, signal, names, onProgress);
  }

  // A copy of a website from the user's computer: its files and their paths inside the folder.
  async function createSite(files, paths, onProgress) {
    if (!bridge?.createSite) throw new Error("Open Waymark from the Waymark tab of a project.");
    return bridge.createSite(files, paths, onProgress);
  }

  // Address of a saved website copy (the server gives its path).
  function siteUrl(path) {
    if (!bridge?.siteUrl) throw new Error("Open Waymark from the Waymark tab of a project.");
    return bridge.siteUrl(path);
  }

  globalThis.WaymarkProjects = {
    mediaUrl, createPanorama, createSite, siteUrl, shared, list, get, create, save, remove, portfolio, migrate, active, view, search, rememberDraft, forgetDraft,
    recoverableDraft, previousDraftKey, otherDrafts,
  };
})();
