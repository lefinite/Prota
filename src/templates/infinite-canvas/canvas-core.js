(function(root) {
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const uid = () => "n_" + crypto.randomUUID().replaceAll("-", "");
  const descendants = (nodes, ids) => {
    const result = new Set(ids);
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of nodes) if (result.has(n.parentId) && !result.has(n.id)) {
        result.add(n.id);
        grew = true;
      }
    }
    return result;
  };
  const roots = (nodes, ids) => {
    const set = new Set(ids), map = new Map(nodes.map((n) => [n.id, n]));
    return nodes.filter((n) => {
      if (!set.has(n.id)) return false;
      let p = map.get(n.parentId);
      const seen = /* @__PURE__ */ new Set();
      while (p && !seen.has(p.id)) {
        if (set.has(p.id)) return false;
        seen.add(p.id);
        p = map.get(p.parentId);
      }
      return true;
    });
  };
  const locked = (nodes, node, index = null) => {
    const seen = /* @__PURE__ */ new Set();
    while (node && !seen.has(node.id)) {
      if (node.locked) return true;
      seen.add(node.id);
      node = index ? index.byId.get(node.parentId) : nodes.find((n) => n.id === node.parentId);
    }
    return false;
  };
  const bounds = (nodes) => {
    if (!nodes.length) return null;
    const x = Math.min(...nodes.map((n) => n.x)), y = Math.min(...nodes.map((n) => n.y));
    return { x, y, width: Math.max(...nodes.map((n) => n.x + n.width)) - x, height: Math.max(...nodes.map((n) => n.y + n.height)) - y };
  };
  const duplicate = (nodes, ids, offset = 32) => {
    const rootNodes = roots(nodes, ids), all = descendants(nodes, rootNodes.map((n) => n.id)), mapping = new Map([...all].map((id) => [id, uid()]));
    const copies = nodes.filter((n) => all.has(n.id)).map((n) => {
      const c = { ...copy(n), id: mapping.get(n.id), x: n.x + offset, y: n.y + offset, locked: false };
      c.parentId = mapping.get(n.parentId) || n.parentId || null;
      if (rootNodes.includes(n)) c.name += " 副本";
      if (c.type === "board" && c.boardId) {
        c.originBoardId = c.boardId;
        c.boardId = "b_" + crypto.randomUUID().replaceAll("-", "");
        c.boardRevisionId = null;
        delete c.boardVersionId;
      }
      if (c.type === "board" && c.src) {
        c.cloneFrom = c.src;
        c.src = `boards/${c.id}/index.html`;
      }
      return c;
    });
    return { nodes: copies, selected: rootNodes.map((n) => mapping.get(n.id)), mapping: Object.fromEntries(mapping) };
  };
  function duplicateEdges(edges, mapping, offset = {x:32,y:32}) {
    return edges.filter(e => Object.hasOwn(mapping,e.fromInstanceId) && Object.hasOwn(mapping,e.toInstanceId)).map(e => ({...copy(e), id: "e_" + crypto.randomUUID().replaceAll("-", ""), fromInstanceId: mapping[e.fromInstanceId], toInstanceId: mapping[e.toInstanceId], ...(e.manualRoute ? {manualRoute:e.manualRoute.map(p=>({x:p.x+offset.x,y:p.y+offset.y}))} : {})}));
  }
  function reparent(nodes, ids, parentId) {
    const parents = nodes.filter((n) => n.id === parentId && ["board", "group"].includes(n.type));
    if (parentId && !parents.length) throw Error("只能移入画板或分组");
    if (descendants(nodes, ids).has(parentId)) throw Error("不能将对象移入自己的子级");
    for (const n of roots(nodes, ids)) if (!locked(nodes, n)) n.parentId = parentId || null;
  }
  function validate(state) {
    if (root.CanvasDomain) return root.CanvasDomain.validate(state);
    if (!state || state.schemaVersion !== 1 || !Array.isArray(state.nodes) || state.nodes.length > 1e3) throw Error("画布格式不正确");
    if (!state.viewport || !["x", "y", "zoom"].every((key) => Number.isFinite(state.viewport[key])) || state.viewport.zoom < 0.05 || state.viewport.zoom > 4) throw Error("画布视角无效");
    const map = /* @__PURE__ */ new Map();
    for (const n of state.nodes) {
      if (!n || typeof n.id !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(n.id) || map.has(n.id) || !["group", "board", "text", "note", "rect", "ellipse", "image"].includes(n.type)) throw Error("画布对象无效");
      map.set(n.id, n);
      for (const key of ["x", "y", "width", "height"]) if (!Number.isFinite(n[key]) || Math.abs(n[key]) > 1e7) throw Error("画布坐标无效");
      if (n.width < 16 || n.height < 16) throw Error("画布尺寸无效");
      // Same flowchart contract as CanvasDomain, for runtimes that start without it.
      if ("flowShape" in n && (n.type !== "rect" || !(root.CanvasFlowShapes?.KINDS || []).includes(n.flowShape))) throw Error("流程图形状无效");
      if ("strokeColor" in n && !(typeof n.strokeColor === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(n.strokeColor))) throw Error("描边颜色无效");
      if ("strokeWidth" in n && !(Number.isFinite(n.strokeWidth) && n.strokeWidth >= 0.5 && n.strokeWidth <= 10)) throw Error("描边宽度无效");
    }
    for (const n of state.nodes) {
      let p = n;
      const seen = /* @__PURE__ */ new Set();
      while (p.parentId) {
        if (seen.has(p.id)) throw Error("画布层级存在循环");
        seen.add(p.id);
        p = map.get(p.parentId);
        if (!p || !["board", "group"].includes(p.type)) throw Error("画布容器无效");
      }
    }
    return state;
  }
  function resizeSelection(base, items, handle, dx, dy, keepRatio = false) {
    if (!base || !items.length || base.width <= 0 || base.height <= 0) throw Error("选区尺寸无效");
    let sx = handle.includes("e") ? 1 + dx / base.width : handle.includes("w") ? 1 - dx / base.width : 1;
    let sy = handle.includes("s") ? 1 + dy / base.height : handle.includes("n") ? 1 - dy / base.height : 1;
    const minX = Math.max(...items.map((n) => 16 / n.width));
    const minY = Math.max(...items.map((n) => 16 / n.height));
    if (keepRatio) {
      const scale = handle.length === 1 ? ["e", "w"].includes(handle) ? sx : sy : Math.abs(sx - 1) >= Math.abs(sy - 1) ? sx : sy;
      sx = sy = Math.max(minX, minY, scale);
    } else {
      sx = Math.max(minX, sx);
      sy = Math.max(minY, sy);
    }
    const width = base.width * sx, height = base.height * sy;
    const x = handle.includes("w") ? base.x + base.width - width : handle.includes("e") ? base.x : base.x + (base.width - width) / 2;
    const y = handle.includes("n") ? base.y + base.height - height : handle.includes("s") ? base.y : base.y + (base.height - height) / 2;
    return items.map((n) => ({ id: n.id, x: x + (n.x - base.x) * sx, y: y + (n.y - base.y) * sy, width: n.width * sx, height: n.height * sy }));
  }
  // Snap only the edges controlled by the resize handle; the opposite anchor stays fixed.
  function snapResize(base, items, handle, dx, dy, targets, { zoom = 1, keepRatio = false, widthOnly = false } = {}) {
    const resize = (x, y) => resizeSelection(base, items, handle, x, y, keepRatio);
    let nodes = resize(dx, dy);
    const box = bounds(nodes), limit = 6 / zoom;
    const edgeX = handle.includes("w") ? "w" : handle.includes("e") ? "e" : null;
    const edgeY = widthOnly ? null : handle.includes("n") ? "n" : handle.includes("s") ? "s" : null;
    const edge = (b, axis) => axis === "x" ? b.x + (edgeX === "e" ? b.width : 0) : b.y + (edgeY === "s" ? b.height : 0);
    const candidates = {};
    for (const axis of ["x", "y"]) {
      if (!(axis === "x" ? edgeX : edgeY)) continue;
      let best = limit;
      const size = axis === "x" ? "width" : "height";
      for (const target of targets) {
        for (const value of [target[axis], target[axis] + target[size] / 2, target[axis] + target[size]]) {
          const distance = Math.abs(value - edge(box, axis));
          if (distance >= best) continue;
          let x = dx, y = dy;
          if (axis === "x") x = value - (edgeX === "w" ? base.x : base.x + base.width);
          else y = value - (edgeY === "n" ? base.y : base.y + base.height);
          if (keepRatio) {
            const scale = axis === "x" ? 1 + x / base.width * (edgeX === "w" ? -1 : 1) : 1 + y / base.height * (edgeY === "n" ? -1 : 1);
            x = (scale - 1) * base.width * (edgeX === "w" ? -1 : 1);
            y = (scale - 1) * base.height * (edgeY === "n" ? -1 : 1);
          }
          const next = resize(x, y);
          // A minimum-size clamp must not display a guide the edge cannot reach.
          if (Math.abs(edge(bounds(next), axis) - value) > 0.001) continue;
          best = distance;
          candidates[axis] = { x, y, value, distance, nodes: next };
        }
      }
    }
    if (keepRatio) {
      const nearest = Object.values(candidates).sort((a, b) => a.distance - b.distance)[0];
      if (nearest) nodes = nearest.nodes;
    } else nodes = resize(candidates.x?.x ?? dx, candidates.y?.y ?? dy);
    const finalBox = bounds(nodes);
    const guides = Object.entries(candidates).filter(([axis, candidate]) => Math.abs(edge(finalBox, axis) - candidate.value) < 0.001).map(([axis, candidate]) => [axis, candidate.value]);
    return { nodes, guides };
  }
  function placeOverlay({ anchor, width, height, viewport, obstacles = [], placement = "toolbar", margin = 12, gap = 18, adjacent = false }) {
    const limitX = Math.max(margin, viewport.width - width - margin), limitY = Math.max(margin, viewport.height - height - margin);
    const clamp = (x, y) => ({ x: Math.max(margin, Math.min(limitX, x)), y: Math.max(margin, Math.min(limitY, y)), width, height });
    const cx = anchor.x + (anchor.width - width) / 2, cy = anchor.y + (anchor.height - height) / 2;
    const candidates = { above: clamp(cx, anchor.y - height - gap - 20), below: clamp(cx, anchor.y + anchor.height + gap), left: clamp(anchor.x - width - gap, cy), right: clamp(anchor.x + anchor.width + gap, cy) };
    const overlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    const padded = { x: anchor.x - 7, y: anchor.y - 25, width: anchor.width + 14, height: anchor.height + 32 };
    let best = null, score = Infinity;
    for (const name of adjacent ? ["above", "below"] : placement === "popover" ? ["right", "left", "below", "above"] : ["above", "below", "left", "right"]) {
      const rect = candidates[name], cost = overlap(rect, padded) * 3 + obstacles.reduce((sum, item) => {
        const area = overlap(rect, item);
        return sum + (area ? 1e9 + area : 0);
      }, 0);
      if (cost < score) {
        score = cost;
        best = { ...rect, placement: name };
      }
      if (cost === 0) break;
    }
    if (score > 0 && !adjacent) {
      const xs = [margin, (viewport.width - width) / 2, limitX];
      const ys = [margin, 70, (viewport.height - height) / 2, viewport.height - height - 92, ...obstacles.flatMap((o) => [o.y - height - gap, o.y + o.height + gap])];
      for (const x of xs) for (const y of ys) {
        const rect = clamp(x, y), cost = overlap(rect, padded) * 3 + obstacles.reduce((sum, item) => {
          const area = overlap(rect, item);
          return sum + (area ? 1e9 + area : 0);
        }, 0);
        if (cost < score) {
          score = cost;
          best = { ...rect, placement: "viewport" };
        }
      }
    }
    return best;
  }
  // Shared click-to-apply palette for all canvas color controls.
  const COLOR_PRESETS = ['#71829b','#3b4a63','#1f2937','#3e63dd','#0ea5e9','#12a594','#bd7327','#f5a524','#e5484d','#d6409f','#8e4ec6'];
  function colorGrid({ label, value, presets = COLOR_PRESETS, onInput, onCommit }) {
    const grid = document.createElement('div'); grid.className = 'color-grid';
    for (const color of presets) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'color-swatch';
      button.dataset.color = color; button.style.setProperty('--swatch', color);
      button.setAttribute('aria-label', label + ' ' + color); button.setAttribute('aria-pressed', String(value === color));
      button.onclick = () => onCommit(color); grid.append(button);
    }
    const custom = document.createElement('label'); custom.className = 'color-swatch color-custom'; custom.title = '自定义颜色';
    custom.classList.toggle('is-active', !presets.includes(value));
    const input = document.createElement('input'); input.type = 'color'; input.value = value || '#ffffff'; input.setAttribute('aria-label', '自定义' + label);
    input.oninput = () => onInput(input.value); input.onchange = () => onCommit(input.value);
    custom.append(input); grid.append(custom); return grid;
  }
  function mergeDocuments(base, local, remote) {
    const conflicts = new Set();
    const normalize = value => Array.isArray(value) ? value.map(normalize) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map(key => [key, normalize(value[key])])) : value;
    const equal = (a, b) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
    const duplicateValue = value => value === undefined ? undefined : copy(value);
    const own = (object, key) => object && Object.hasOwn(object, key) ? object[key] : undefined;
    function mergeValue(before, ours, theirs, conflictId, atomic = false) {
      if (equal(ours, before)) return duplicateValue(theirs);
      if (equal(theirs, before) || equal(ours, theirs)) return duplicateValue(ours);
      if (!atomic && ours && theirs && typeof ours === "object" && typeof theirs === "object" && !Array.isArray(ours) && !Array.isArray(theirs)) {
        const result = Object.create(null);
        for (const key of new Set([...Object.keys(before || {}), ...Object.keys(ours), ...Object.keys(theirs)])) {
          const value = mergeValue(own(before, key), own(ours, key), own(theirs, key), conflictId, key === 'pinnedState');
          if (value !== undefined) result[key] = value;
        }
        return result;
      }
      conflicts.add(conflictId);
      return duplicateValue(ours);
    }
    function collection(key, prefix = "") {
      const byId = doc => new Map((doc[key] || []).map(item => [item.id, item]));
      const b = byId(base), l = byId(local), r = byId(remote), merged = new Map();
      for (const id of new Set([...r.keys(), ...l.keys(), ...b.keys()])) {
        const next = mergeValue(b.get(id), l.get(id), r.get(id), prefix + id);
        if (next) merged.set(id, next);
      }
      const order = equal((local[key] || []).map(n => n.id), (base[key] || []).map(n => n.id)) ? remote[key] || [] : local[key] || [];
      return [...new Set([...order.map(n => n.id), ...merged.keys()])].filter(id => merged.has(id)).map(id => merged.get(id));
    }
    const result = { ...copy(remote) };
    for (const key of new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])) {
      if (["nodes", "edges", "viewport", "revision", "schemaVersion"].includes(key)) continue;
      const value = mergeValue(own(base, key), own(local, key), own(remote, key), "document:" + key);
      if (value === undefined) delete result[key];
      else Object.defineProperty(result, key, { value, writable: true, enumerable: true, configurable: true });
    }
    result.nodes = collection("nodes");
    const ids = new Set(result.nodes.map(n => n.id));
    for (const n of result.nodes) if (n.parentId && !ids.has(n.parentId)) n.parentId = null;
    if (local.schemaVersion === 2 || remote.schemaVersion === 2) result.schemaVersion = 2;
    if ("edges" in base || "edges" in local || "edges" in remote || result.schemaVersion === 2) result.edges = collection("edges", "edge:");
    result.viewport = copy(local.viewport);
    validate(result);
    return { state: result, conflicts: [...conflicts] };
  }
  const api = { copy, uid, descendants, roots, locked, bounds, duplicate, duplicateEdges, reparent, validate, resizeSelection, snapResize, placeOverlay, colorGrid, COLOR_PRESETS, mergeDocuments };
  root.CanvasCore = api;
  if (typeof module !== "undefined") module.exports = api;
})(globalThis);
