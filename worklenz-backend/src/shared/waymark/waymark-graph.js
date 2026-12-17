(function exposeGraph() {
  const nodeWidth = 246;
  const nodeHeight = 174;
  const nodeSizeLimits = { minWidth: 230, minHeight: 158, maxWidth: 1600, maxHeight: 1200 };
  const websiteSize = { width: 640, height: 480, minWidth: 360, minHeight: 310 };
  const panoramaSize = { width: 480, height: 365, minWidth: 300, minHeight: 260 };
  const cardNoteLimit = 4000;
  const portfolioId = "portfolio";
  const legacyPriorities = { high: 1, medium: 2, low: 3, none: null };
  const projectStatuses = { "not-started": "Not started", "in-progress": "In progress", failed: "Failed", succeeded: "Succeeded" };
  const types = {
    start: { label: "Start", detail: "Roadmap starting point", icon: "start" },
    experiment: { label: "Experiment", detail: "Tests and findings", icon: "flask" },
    limitations: { label: "Limitations", detail: "Constraints and known limits", icon: "limitations" },
    showcase: { label: "Web Showcase", detail: "Live links and website copies", icon: "web" },
    panorama: { label: "Image", detail: "Photos, panoramas and cubemaps", icon: "image" },
    text: { label: "Text node", detail: "Notes and details", icon: "text" },
    milestone: { label: "Milestone", detail: "Phases and goals", icon: "flag" },
    idea: { label: "Idea", detail: "Brainstorming", icon: "idea" },
  };
  const statuses = {
    unplanned: "Unplanned",
    next: "Next",
    "in-progress": "In progress",
    done: "Done",
  };
  const outcomes = {
    unassessed: "Not evaluated",
    succeeded: "Succeeded",
    failed: "Failed",
    inconclusive: "Inconclusive",
  };
  const testingStates = {
    untested: "Untested",
    testing: "In testing",
    succeeded: "Succeeded",
    failed: "Failed",
  };
  const researchText = {
    hypothesis: 3000,
    criteria: 3000,
    reason: 6000,
    evidence: 6000,
    nextStep: 3000,
  };

  function readResearch(value = {}) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("This node contains an invalid research record.");
    const outcome = value.outcome ?? "unassessed";
    if (typeof outcome !== "string" || !Object.hasOwn(outcomes, outcome)) throw new Error("This node contains an unknown research outcome.");
    const research = { outcome };
    for (const [field, limit] of Object.entries(researchText)) {
      const text = value[field] ?? "";
      if (typeof text !== "string") throw new Error("Research notes must be text.");
      research[field] = text.trim().slice(0, limit);
    }
    return research;
  }

  function hasResearch(research) {
    return research.outcome !== "unassessed" || Object.keys(researchText).some((field) => research[field]);
  }

  function testingState(node) {
    const outcome = node.research?.outcome;
    if (outcome === "succeeded" || outcome === "failed") return outcome;
    return node.status === "in-progress" || outcome === "inconclusive" ? "testing" : "untested";
  }

  function setTestingState(node, state) {
    const finished = state === "succeeded" || state === "failed";
    node.status = finished ? "done" : state === "testing" ? "in-progress" : "unplanned";
    const research = readResearch({ ...node.research, outcome: finished ? state : "unassessed" });
    if (hasResearch(research)) node.research = research;
    else delete node.research;
  }

  const sample = {
    version: 1,
    title: "Product roadmap",
    nodes: [
      { id: "direction", type: "text", x: 0, y: 135, title: "Product direction", body: "Define the goal, who we’re building for, and what success looks like.", status: "in-progress" },
      { id: "discovery", type: "milestone", x: 338, y: 0, title: "Discovery", body: "Talk to users and identify the problems worth solving first.", status: "next" },
      { id: "ideas", type: "idea", x: 338, y: 270, title: "Feature ideas", body: "Capture experiments, alternative approaches, and open questions.", status: "unplanned" },
      { id: "prototype", type: "milestone", x: 676, y: 0, title: "Prototype", body: "Test the core flow and use feedback to decide what to build.", status: "next" },
      { id: "release", type: "text", x: 676, y: 270, title: "Release plan", body: "Choose a first release, sketch the rollout, and decide what to measure.", status: "unplanned" },
    ],
    edges: [
      { id: "direction-discovery", from: "direction", to: "discovery" },
      { id: "direction-ideas", from: "direction", to: "ideas" },
      { id: "discovery-prototype", from: "discovery", to: "prototype" },
      { id: "ideas-release", from: "ideas", to: "release" },
    ],
  };

  function emptyBoard(title) {
    return { version: 1, title, nodes: [], edges: [] };
  }

  function mediaSize(node) {
    if (node.type === "showcase" && (node.showcaseId || node.showcaseUrl)) return websiteSize;
    if (node.type === "panorama" && node.panoramaId) return panoramaSize;
    return null;
  }

  function nodeDimensions(node) {
    const media = mediaSize(node);
    if (media) {
      return {
        width: Math.max(media.minWidth, node.width ?? media.width),
        height: Math.max(media.minHeight, node.height ?? media.height),
      };
    }
    return { width: node.width ?? nodeWidth, height: node.height ?? nodeHeight };
  }

  function readNodeSize({ width, height }) {
    const { minWidth, minHeight, maxWidth, maxHeight } = nodeSizeLimits;
    if ((width !== undefined && (!Number.isInteger(width) || width < minWidth || width > maxWidth))
        || (height !== undefined && (!Number.isInteger(height) || height < minHeight || height > maxHeight))) {
      throw new Error("This node has invalid dimensions.");
    }
    const size = {};
    if (width !== undefined && width !== nodeWidth) size.width = width;
    if (height !== undefined && height !== nodeHeight) size.height = height;
    return size;
  }

  function isLocalShowcaseHost(host) {
    return ["localhost", "127.0.0.1", "[::1]"].includes(host);
  }

  function liveShowcaseUrl(source) {
    const invalid = () => new Error("Enter a valid HTTP or HTTPS website link without a username or password.");
    if (typeof source !== "string" || source.length > 4096) throw invalid();
    const value = source.trim().replace(/^"(.*)"$/, "$1");
    if (!/^https?:/i.test(value)) return null;
    let url;
    try { url = new URL(value); } catch { throw invalid(); }
    if (url.username || url.password || url.href.length > 4096) throw invalid();
    return isLocalShowcaseHost(url.hostname) ? null : url.href;
  }

  function readBoard(data) {
    if (!data || data.version !== 1 || typeof data.title !== "string" || !data.title.trim()
        || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) {
      throw new Error("This file is not a Waymark roadmap.");
    }
    const ids = new Set();
    const starts = new Set();
    const nodes = data.nodes.map((node) => {
      if (!node || typeof node.id !== "string" || !node.id || ids.has(node.id)
          || !Object.hasOwn(types, node.type) || !Number.isFinite(node.x) || !Number.isFinite(node.y)
          || Math.abs(node.x) > 1000000 || Math.abs(node.y) > 1000000
          || typeof node.title !== "string" || !node.title.trim() || typeof node.body !== "string"
          || (node.status !== undefined && !Object.hasOwn(statuses, node.status))
          || (node.cardNote !== undefined && typeof node.cardNote !== "string")) {
        throw new Error("This roadmap contains an invalid node.");
      }
      ids.add(node.id);
      if (node.type === "start") starts.add(node.id);
      const record = { id: node.id, type: node.type, x: node.x, y: node.y, title: node.title.trim().slice(0, 150), body: node.body.slice(0, 12000), status: node.status ?? "unplanned" };
      Object.assign(record, readNodeSize(node));
      if (node.cardNote) record.cardNote = node.cardNote.slice(0, cardNoteLimit);
      if (node.type === "showcase" && node.showcaseId !== undefined) {
        if (typeof node.showcaseId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(node.showcaseId)) throw new Error("This node contains an invalid showcase ID.");
        record.showcaseId = node.showcaseId;
      }
      if (node.type === "showcase" && node.showcaseUrl !== undefined) {
        const website = liveShowcaseUrl(node.showcaseUrl);
        if (!website || record.showcaseId) throw new Error("This node contains an invalid live website attachment.");
        record.showcaseUrl = website;
      }
      if (node.type === "panorama" && node.panoramaId !== undefined) {
        if (typeof node.panoramaId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(node.panoramaId)) throw new Error("This node contains an invalid panorama ID.");
        record.panoramaId = node.panoramaId;
        if (node.imageFormat !== undefined) {
          if (!["image", "equirectangular", "atlas", "homestyler"].includes(node.imageFormat)) throw new Error("This node has an invalid image format.");
          record.imageFormat = node.imageFormat;
        }
      }
      const research = readResearch(node.research);
      if (hasResearch(research)) record.research = research;
      return record;
    });
    const pairs = new Map();
    const edgeIds = new Set();
    const edges = data.edges.map((edge) => {
      if (!edge || typeof edge.id !== "string" || !edge.id || ids.has(edge.id) || edgeIds.has(edge.id) || edge.from === edge.to
          || !ids.has(edge.from) || !ids.has(edge.to) || pairs.get(edge.from)?.has(edge.to)) {
        throw new Error("This roadmap contains an invalid connection.");
      }
      if (starts.has(edge.to)) throw new Error("Start nodes only accept outgoing connections.");
      edgeIds.add(edge.id);
      if (!pairs.has(edge.from)) pairs.set(edge.from, new Set());
      pairs.get(edge.from).add(edge.to);
      return { id: edge.id, from: edge.from, to: edge.to };
    });
    return { version: 1, title: data.title.trim().slice(0, 90), nodes, edges };
  }

  function freeSpot(nodes, start) {
    const point = { ...start };
    while (nodes.some((node) => overlapsCard(node, point, 16))) {
      point.y += (point.height ?? nodeHeight) + 32;
    }
    return { x: point.x, y: point.y };
  }

  function overlapsCard(node, point, gap) {
    const { x, y } = node;
    const { width, height } = nodeDimensions(node);
    return x < point.x + (point.width ?? nodeWidth) + gap && x + width + gap > point.x
      && y < point.y + (point.height ?? nodeHeight) + gap && y + height + gap > point.y;
  }

  function connectionCurve(start, end) {
    const bend = Math.max(46, Math.min(220, Math.abs(end.x - start.x) * .51 + Math.abs(end.y - start.y) * .12));
    return [start, { x: start.x + bend, y: start.y }, { x: end.x - bend, y: end.y }, end];
  }

  function curveIntersectsBox([start, control1, control2, end], box) {
    const { left, top, right, bottom } = box;
    const minX = Math.min(start.x, control1.x, control2.x, end.x);
    const maxX = Math.max(start.x, control1.x, control2.x, end.x);
    const minY = Math.min(start.y, control1.y, control2.y, end.y);
    const maxY = Math.max(start.y, control1.y, control2.y, end.y);
    if (maxX < left || minX > right || maxY < top || minY > bottom) return false;
    const inside = ({ x, y }) => x >= left && x <= right && y >= top && y <= bottom;
    if (inside(start) || inside(end)) return true;
    // Subdivide until the curve touches the box or its remaining bounds are subpixel.
    if (maxX - minX <= .25 && maxY - minY <= .25) return true;
    const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const a = midpoint(start, control1);
    const b = midpoint(control1, control2);
    const c = midpoint(control2, end);
    const d = midpoint(a, b);
    const e = midpoint(b, c);
    const center = midpoint(d, e);
    return curveIntersectsBox([start, a, d, center], box) || curveIntersectsBox([center, e, c, end], box);
  }

  function connectedRoutes(nodes, edges) {
    const next = new Map(nodes.map(({ id }) => [id, []]));
    const routes = nodes.filter(({ type }) => type === "start").map((start) => ({
      start, members: new Set([start.id]),
    }));
    const owners = new Map(routes.map((route) => [route.start.id, route]));

    // Connections are saved in creation order. Only ungrouped nodes can join a route.
    for (const { from, to } of edges) {
      next.get(from)?.push(to);
      const route = owners.get(from);
      if (!route || owners.has(to)) continue;
      const pending = [to];
      while (pending.length) {
        const id = pending.pop();
        if (owners.has(id)) continue;
        owners.set(id, route);
        route.members.add(id);
        for (const target of next.get(id) ?? []) pending.push(target);
      }
    }
    return routes;
  }

  function duplicateNodes(board, ids, createId) {
    const copies = new Map();
    for (const node of board.nodes) {
      if (ids.has(node.id)) copies.set(node.id, { ...structuredClone(node), id: createId() });
    }
    const edges = board.edges.filter(({ from, to }) => copies.has(from) || copies.has(to)).map(({ from, to }) => ({
      id: createId(), from: copies.get(from)?.id ?? from, to: copies.get(to)?.id ?? to,
    }));
    return { nodes: [...copies.values()], edges };
  }

  function readPriority(value = null) {
    if (typeof value === "string" && Object.hasOwn(legacyPriorities, value)) return legacyPriorities[value];
    if (value === null || (Number.isSafeInteger(value) && value >= 1)) return value;
    throw new Error("Enter a positive whole number for project priority, or leave it blank.");
  }

  function readPortfolioGroup(group) {
    if (typeof group?.id !== "string" || !group.id || typeof group.title !== "string" || !group.title.trim()
        || ![group.x, group.y].every((value) => Number.isFinite(value) && Math.abs(value) <= 1000000)) {
      throw new Error("Choose a group name and valid canvas position.");
    }
    return { id: group.id, title: group.title.trim().slice(0, 90), x: group.x, y: group.y };
  }

  function projectGroupBounds(group, members) {
    let left = group.x, top = group.y, right = group.x + nodeWidth, bottom = group.y + 74;
    if (members.length) {
      left = Math.min(...members.map((member) => member.x));
      top = Math.min(...members.map((member) => member.y));
      right = Math.max(...members.map((member) => member.x + nodeDimensions(member).width));
      bottom = Math.max(...members.map((member) => member.y + nodeDimensions(member).height));
    }
    return { left: left - 24, top: top - 46, right: right + 24, bottom: bottom + 24 };
  }

  function portfolioRecord(projects, layout = { revision: 0, nodes: [], edges: [] }) {
    const known = new Map(layout.nodes.map((node) => [node.id, node]));
    const groups = (layout.groups ?? []).map(readPortfolioGroup);
    const groupIds = new Set(groups.map(({ id }) => id));
    const ids = new Set(projects.map(({ id }) => id));
    const occupied = layout.nodes.filter((node) => ids.has(node.id));
    const reserved = groups.map((group) => {
      const box = projectGroupBounds(group, occupied.filter(({ groupId }) => groupId === group.id));
      return { x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top };
    });
    occupied.push(...reserved);
    let grid = 0;
    const nodes = projects.map(({ id, title }) => {
      let placement = known.get(id);
      if (!placement) {
        do {
          placement = { id, x: grid % 3 * 330, y: Math.floor(grid / 3) * 236, priority: null };
          grid++;
        } while (occupied.some((node) => overlapsCard(node, placement, 24)));
        occupied.push(placement);
      }
      const status = Object.hasOwn(projectStatuses, placement.status) ? placement.status : "not-started";
      const node = { id, type: "project", title, x: placement.x, y: placement.y, priority: readPriority(placement.priority), status, ...readNodeSize(placement) };
      if (groupIds.has(placement.groupId)) node.groupId = placement.groupId;
      return node;
    });
    const edges = layout.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to));
    const catalog = JSON.stringify(projects.map(({ id, title }) => [id, title]));
    return { id: portfolioId, revision: layout.revision ?? 0, catalog, board: { version: 1, title: "Projects", nodes, edges, groups } };
  }

  function portfolioDelta(base, target) {
    const priorNodes = new Map(base.nodes.map((node) => [node.id, node]));
    const before = new Set(base.edges.map(({ id }) => id));
    const after = new Set(target.edges.map(({ id }) => id));
    const nodes = [];
    for (const current of target.nodes) {
      const prior = priorNodes.get(current.id);
      if (!prior) continue;
      const patch = { id: current.id };
      if (prior.x !== current.x || prior.y !== current.y) Object.assign(patch, { x: current.x, y: current.y });
      if (prior.priority !== current.priority) patch.priority = current.priority;
      if (prior.status !== current.status) patch.status = current.status;
      if (prior.width !== current.width) patch.width = current.width ?? nodeWidth;
      if (prior.height !== current.height) patch.height = current.height ?? nodeHeight;
      if (prior.groupId !== current.groupId) patch.groupId = current.groupId ?? null;
      if (Object.keys(patch).length > 1) nodes.push(patch);
    }
    const formerGroups = new Map((base.groups ?? []).map((group) => [group.id, group]));
    const groups = [];
    for (const group of target.groups ?? []) {
      const former = formerGroups.get(group.id);
      formerGroups.delete(group.id);
      if (!former) groups.push(group);
      else {
        const changes = { id: group.id };
        for (const field of ["title", "x", "y"]) if (group[field] !== former[field]) changes[field] = group[field];
        if (Object.keys(changes).length > 1) groups.push(changes);
      }
    }
    return { nodes, groups, removeGroups: [...formerGroups.keys()], add: target.edges.filter(({ id }) => !before.has(id)), remove: base.edges.filter(({ id }) => !after.has(id)).map(({ id }) => id) };
  }

  function makesDependencyCycle(edges, from, to) {
    const outgoing = new Map();
    for (const edge of edges) {
      if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
      outgoing.get(edge.from).push(edge.to);
    }
    const seen = new Set();
    const pending = [to];
    while (pending.length) {
      const next = pending.pop();
      if (next === from) return true;
      if (seen.has(next)) continue;
      seen.add(next);
      for (const target of outgoing.get(next) ?? []) pending.push(target);
    }
    return false;
  }

  function patchPortfolio(record, changes) {
    const { board, revision } = record;
    const { nodes = [], add = [], remove = [], groups = [], removeGroups = [] } = changes;
    if (![nodes, add, remove, groups, removeGroups].every(Array.isArray) || ![...remove, ...removeGroups].every((id) => typeof id === "string")) throw new Error("Invalid project canvas changes.");
    const groupMap = new Map((board.groups ?? []).map((group) => [group.id, group]));
    for (const change of groups) {
      const group = readPortfolioGroup({ ...groupMap.get(change?.id), ...change });
      groupMap.set(group.id, group);
    }
    for (const id of removeGroups) groupMap.delete(id);
    const positions = new Map(board.nodes.map(({ id, x, y, priority, status, width, height, groupId }) => {
      const placement = { id, x, y, priority, status, ...readNodeSize({ width, height }) };
      if (groupMap.has(groupId)) placement.groupId = groupId;
      return [id, placement];
    }));
    for (const change of nodes) {
      const node = positions.get(change?.id);
      if (!node) throw new Error("A project in the canvas update could not be found.");
      if (change.x !== undefined || change.y !== undefined) {
        if (![change.x, change.y].every((coordinate) => Number.isFinite(coordinate) && Math.abs(coordinate) <= 1000000)) throw new Error("Enter valid canvas coordinates.");
        Object.assign(node, { x: change.x, y: change.y });
      }
      if (change.priority !== undefined) {
        node.priority = readPriority(change.priority);
      }
      if (change.groupId !== undefined) {
        if (change.groupId === null) delete node.groupId;
        else if (groupMap.has(change.groupId)) node.groupId = change.groupId;
        else throw new Error("That project group no longer exists.");
      }
      if (change.status !== undefined) {
        if (typeof change.status !== "string" || !Object.hasOwn(projectStatuses, change.status)) throw new Error("Choose a valid project status.");
        node.status = change.status;
      }
      if (change.width !== undefined || change.height !== undefined) {
        const size = readNodeSize({ width: change.width === undefined ? node.width : change.width, height: change.height === undefined ? node.height : change.height });
        delete node.width;
        delete node.height;
        Object.assign(node, size);
      }
    }
    const deleted = new Set(remove);
    const edges = board.edges.filter(({ id }) => !deleted.has(id));
    for (const edge of add) {
      if (!edge || typeof edge.id !== "string" || !edge.id || !positions.has(edge.from) || !positions.has(edge.to)) throw new Error("Choose two projects to link.");
      if (edges.some((item) => item.from === edge.from && item.to === edge.to)) continue;
      if (edges.some((item) => item.id === edge.id)) throw new Error("This dependency already has an ID.");
      if (makesDependencyCycle(edges, edge.from, edge.to)) throw new Error("That dependency would create a loop.");
      edges.push({ id: edge.id, from: edge.from, to: edge.to });
    }
    const layoutNodes = [...positions.values()];
    const layoutGroups = [...groupMap.values()];
    const modified = layoutNodes.some((node, index) => ["x", "y", "priority", "status", "width", "height", "groupId"].some((key) => node[key] !== board.nodes[index][key]))
      || edges.length !== board.edges.length || edges.some((edge, index) => edge.id !== board.edges[index]?.id)
      || JSON.stringify(layoutGroups) !== JSON.stringify(board.groups ?? []);
    return { revision: revision + Number(modified), nodes: layoutNodes, edges, groups: layoutGroups };
  }

  function readPortfolioDraft(board) {
    const projects = board.nodes.map(({ id, title }) => ({ id, title }));
    return portfolioRecord(projects, board).board;
  }

  const searchLimit = 100;
  const workOrder = { "in-progress": 0, next: 1, unplanned: 2, done: 3 };

  function searchResults(projects, query, filter, outcomeFilter = "all") {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = [];
    for (const project of projects) {
      for (const node of project.board.nodes) {
        const status = node.status ?? "unplanned";
        if (filter === "active" && workOrder[status] > 1) continue;
        if (filter !== "all" && filter !== "active" && status !== filter) continue;
        const research = node.research ?? {};
        const outcome = research.outcome ?? "unassessed";
        const matchesOutcome = outcomeFilter === "all" || outcomeFilter === outcome || (outcomeFilter === "evaluated" && outcome !== "unassessed");
        if (!matchesOutcome) continue;
        const title = node.title.toLowerCase();
        const notes = [research.reason, research.evidence, research.hypothesis, research.criteria, research.nextStep, node.cardNote, node.body].filter(Boolean);
        const category = `${types[node.type].label} ${statuses[status]} ${outcomes[outcome]} ${testingStates[testingState(node)]} ${project.board.title}`.toLowerCase();
        const contents = notes.join("\n").toLowerCase();
        if (!terms.every((term) => title.includes(term) || contents.includes(term) || category.includes(term))) continue;
        const body = notes.find((part) => terms.some((term) => part.toLowerCase().includes(term))) ?? (research.reason || node.cardNote || node.body || notes[0] || "");
        const lowerBody = body.toLowerCase();
        const firstHit = terms.map((term) => lowerBody.indexOf(term)).find((index) => index >= 0) ?? 0;
        const first = Math.max(0, firstHit - 28);
        const note = body.slice(first, first + 145).replace(/\s+/g, " ").trim();
        const preview = `${first ? "…" : ""}${note}${first + 145 < body.length ? "…" : ""}`;
        const rank = terms.reduce((score, term) => score + (title.startsWith(term) ? 4 : title.includes(term) ? 2 : 0), 0);
        matches.push({ projectId: project.id, projectTitle: project.board.title, id: node.id, title: node.title, type: node.type, status, outcome, preview, rank });
      }
    }
    return { matches: sortResults(matches, filter).slice(0, searchLimit), total: matches.length };
  }

  function sortResults(matches, filter) {
    return matches.sort((a, b) => (filter === "active" ? workOrder[a.status] - workOrder[b.status] : 0)
      || b.rank - a.rank || a.projectTitle.localeCompare(b.projectTitle) || a.title.localeCompare(b.title));
  }

  const graph = { nodeWidth, nodeHeight, nodeSizeLimits, websiteSize, mediaSize, nodeDimensions, cardNoteLimit, types, statuses, outcomes, testingStates, testingState, setTestingState, researchText, readResearch, hasResearch, sample, emptyBoard, readBoard, liveShowcaseUrl, isLocalShowcaseHost, freeSpot, connectionCurve, curveIntersectsBox, connectedRoutes, duplicateNodes, searchLimit, searchResults, sortResults, portfolioId, projectStatuses, readPriority, projectGroupBounds, portfolioRecord, portfolioDelta, patchPortfolio, readPortfolioDraft, makesDependencyCycle };
  if (typeof module === "object") module.exports = graph;
  else globalThis.WaymarkGraph = graph;
})();
