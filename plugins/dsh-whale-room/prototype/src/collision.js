/**
 * 晴海小岛 · 物件碰撞（纯数据，不依赖 three.js，可在 Node 里直接单测）。
 *
 * 碰撞体定义在 scenes.js 的物件上（局部坐标，随物件 position / rotation / scale 变换）：
 *   colliders: [{ type: 'box', x, z, hw, hd, rot? } | { type: 'circle', x, z, r }]
 * 场景级静态碰撞（椰树干等）：def.staticColliders: [{ x, z, r }]
 *
 * 提供：
 *   - createCollision(def, objects, terrainConstrain) → { blockedAt, nearestFree, overlapsAt, entryShapes, ... }
 *   - isEntryActive(entry)：工位折叠 / 隐藏时碰撞体一并失效
 */

/** 角色碰撞半径（与 chibi 角色体宽匹配，留一点余量） */
export const COLLISION_RADIUS = 0.24;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 物件局部碰撞体 → 世界坐标 */
export function localToWorldShape(objX, objZ, objRot, objScale, c) {
  const c0 = Math.cos(objRot);
  const s0 = Math.sin(objRot);
  const lx = c.x ?? 0;
  const lz = c.z ?? 0;
  const wx = objX + (lx * c0 + lz * s0) * objScale;
  const wz = objZ + (-lx * s0 + lz * c0) * objScale;
  if (c.type === 'circle') return { type: 'circle', x: wx, z: wz, r: c.r * objScale };
  return {
    type: 'box',
    x: wx,
    z: wz,
    rot: objRot + (c.rot ?? 0),
    hw: c.hw * objScale,
    hd: c.hd * objScale,
  };
}

/** 点是否在碰撞体内（radius 为点自身的碰撞半径，0 表示只测几何内部） */
export function shapeHitsPoint(s, x, z, radius = 0) {
  const dx = x - s.x;
  const dz = z - s.z;
  if (s.type === 'circle') {
    const rr = s.r + radius;
    return dx * dx + dz * dz < rr * rr;
  }
  const c = Math.cos(s.rot);
  const sn = Math.sin(s.rot);
  const lx = dx * c - dz * sn;
  const lz = dx * sn + dz * c;
  const qx = clamp(lx, -s.hw, s.hw);
  const qz = clamp(lz, -s.hd, s.hd);
  const ex = lx - qx;
  const ez = lz - qz;
  return ex * ex + ez * ez < radius * radius;
}

/** 两个碰撞体是否相交（不含额外 padding） */
export function shapesOverlap(a, b) {
  if (a.type === 'circle' && b.type === 'circle') {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const rr = a.r + b.r;
    return dx * dx + dz * dz < rr * rr;
  }
  if (a.type === 'circle') return shapeHitsPoint(b, a.x, a.z, a.r);
  if (b.type === 'circle') return shapeHitsPoint(a, b.x, b.z, b.r);

  // box - box：分离轴（两个矩形的各两条法线）
  const ca = Math.cos(a.rot);
  const sa = Math.sin(a.rot);
  const cb = Math.cos(b.rot);
  const sb = Math.sin(b.rot);
  // 局部 x 轴世界方向 = (cos, -sin)，局部 z 轴世界方向 = (sin, cos)
  const axes = [
    [ca, -sa],
    [sa, ca],
    [cb, -sb],
    [sb, cb],
  ];
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  for (const [ux, uz] of axes) {
    const ra = a.hw * Math.abs(ca * ux + -sa * uz) + a.hd * Math.abs(sa * ux + ca * uz);
    const rb = b.hw * Math.abs(cb * ux + -sb * uz) + b.hd * Math.abs(sb * ux + cb * uz);
    if (Math.abs(dx * ux + dz * uz) >= ra + rb) return false;
  }
  return true;
}

/** 物件当前是否参与碰撞：隐藏 / 工位折叠过半时失效 */
export function isEntryActive(entry) {
  return !!entry && entry.group?.visible !== false && (entry.fold ?? 1) > 0.5;
}

export function createCollision(def, objects, terrainConstrain = null) {
  const staticShapes = (def?.staticColliders ?? []).map((c) => ({ type: 'circle', x: c.x, z: c.z, r: c.r }));
  const entries = [];
  for (const entry of objects ?? []) {
    const cs = entry.def?.colliders;
    if (Array.isArray(cs) && cs.length) entries.push(entry);
  }

  function shapesOfEntry(entry, override = null) {
    const d = entry.def;
    const x = override?.x ?? d.position[0];
    const z = override?.z ?? d.position[2];
    const rot = override?.rotation ?? d.rotation ?? 0;
    const sc = override?.scale ?? d.scale ?? 1;
    return d.colliders.map((c) => localToWorldShape(x, z, rot, sc, c));
  }

  function blockedAt(x, z, radius = COLLISION_RADIUS, skipId = null) {
    for (const s of staticShapes) {
      if (shapeHitsPoint(s, x, z, radius)) return true;
    }
    for (const entry of entries) {
      if (entry.def.id === skipId || !isEntryActive(entry)) continue;
      for (const s of shapesOfEntry(entry)) {
        if (shapeHitsPoint(s, x, z, radius)) return true;
      }
    }
    return false;
  }

  /** 找离 (x,z) 最近的可行走空位（点击落在物件上 / 被物件卡住时用）；找不到返回 null */
  function nearestFree(x, z, { radius = COLLISION_RADIUS, maxR = 2.4, bounds = null } = {}) {
    const inBounds = (px, pz) => {
      if (!bounds) return true;
      if (px < bounds.minX || px > bounds.maxX || pz < bounds.minZ || pz > bounds.maxZ) return false;
      return true;
    };
    const free = (px, pz) => {
      if (!inBounds(px, pz)) return false;
      if (terrainConstrain && !terrainConstrain(px, pz)) return false;
      return !blockedAt(px, pz, radius);
    };
    if (free(x, z)) return { x, z };
    const dirs = 16;
    for (let r = 0.12; r <= maxR + 1e-6; r += 0.1) {
      for (let k = 0; k < dirs; k++) {
        const a = (k / dirs) * Math.PI * 2;
        const px = x + Math.cos(a) * r;
        const pz = z + Math.sin(a) * r;
        if (free(px, pz)) return { x: px, z: pz };
      }
    }
    return null;
  }

  /** 把 entry 挪到 (x,z) 后是否与其它可见物件碰撞，返回第一个冲突物件 id 或 null */
  function overlapsAt(entry, x, z) {
    const mine = shapesOfEntry(entry, { x, z });
    for (const other of entries) {
      if (other === entry || !isEntryActive(other)) continue;
      const theirs = shapesOfEntry(other);
      for (const a of mine) {
        for (const b of theirs) {
          if (shapesOverlap(a, b)) return other.def.id;
        }
      }
    }
    return null;
  }

  /** 与地形约束合并的 constrain（返回 {x,z} 或 null，与 SCENES.bounds.constrain 同约定） */
  function constrain(x, z) {
    if (terrainConstrain && !terrainConstrain(x, z)) return null;
    if (blockedAt(x, z)) return null;
    return { x, z };
  }

  /**
   * 障碍感知寻路（网格 A* + 视线拉直）：把水线、栈桥、物件碰撞体一起当障碍，返回途经点（不含起点、含终点）。
   * 终点落在碰撞体里时先吸附到最近空位；走不到返回 null。仅在需要时计算（点击寻路 / 空闲自主活动）。
   */
  function route(from, to, bounds, opts = {}) {
    if (!bounds) return null;
    const cx = to.x;
    const cz = to.z;
    if (!Number.isFinite(cx) || !Number.isFinite(cz)) return null;
    const goal = nearestFree(cx, cz, { bounds });
    if (!goal) return null;
    const start = { x: from.x, z: from.z };
    if (Math.hypot(goal.x - start.x, goal.z - start.z) < 1e-4) return [goal];

    const cell = opts.cell ?? 0.22;
    const minX = bounds.minX;
    const minZ = bounds.minZ;
    const cols = Math.floor((bounds.maxX - minX) / cell) + 1;
    const rows = Math.floor((bounds.maxZ - minZ) / cell) + 1;
    const nodeX = (i) => minX + i * cell;
    const nodeZ = (j) => minZ + j * cell;
    const freeCache = new Int8Array(cols * rows); // 0 未知 / 1 可走 / -1 不可走
    const cellFree = (i, j) => {
      if (i < 0 || j < 0 || i >= cols || j >= rows) return false;
      const k = j * cols + i;
      if (freeCache[k] === 0) freeCache[k] = constrain(nodeX(i), nodeZ(j)) ? 1 : -1;
      return freeCache[k] === 1;
    };
    const nearestCell = (x, z) => {
      const ci = clamp(Math.round((x - minX) / cell), 0, cols - 1);
      const cj = clamp(Math.round((z - minZ) / cell), 0, rows - 1);
      if (cellFree(ci, cj)) return [ci, cj];
      let best = null;
      let bd = Infinity;
      for (let r = 1; r <= 4 && !best; r++) {
        for (let dj = -r; dj <= r; dj++) {
          for (let di = -r; di <= r; di++) {
            if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
            const i = ci + di;
            const j = cj + dj;
            if (!cellFree(i, j)) continue;
            const d = Math.hypot(nodeX(i) - x, nodeZ(j) - z);
            if (d < bd) {
              bd = d;
              best = [i, j];
            }
          }
        }
      }
      return best && bd <= cell * 1.6 ? best : null;
    };

    const startCell = nearestCell(start.x, start.z);
    const goalCell = nearestCell(goal.x, goal.z);
    if (!startCell || !goalCell) return null;
    const sK = startCell[1] * cols + startCell[0];
    const gK = goalCell[1] * cols + goalCell[0];

    // A*（8 邻域，禁止斜穿墙角）
    const n = cols * rows;
    const gScore = new Float32Array(n).fill(Infinity);
    const came = new Int32Array(n).fill(-1);
    const closed = new Uint8Array(n);
    const heap = []; // [f, k]
    const push = (f, k) => {
      heap.push([f, k]);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1;
          const r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    const h = (i, j) => {
      const dx = Math.abs(i - goalCell[0]);
      const dz = Math.abs(j - goalCell[1]);
      return (Math.max(dx, dz) + 0.4142 * Math.min(dx, dz)) * cell;
    };
    gScore[sK] = 0;
    push(h(startCell[0], startCell[1]), sK);
    let found = false;
    const DIRS = [
      [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
      [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142],
    ];
    while (heap.length) {
      const [, k] = pop();
      if (closed[k]) continue;
      closed[k] = 1;
      if (k === gK) {
        found = true;
        break;
      }
      const i = k % cols;
      const j = (k - i) / cols;
      for (const [di, dj, w] of DIRS) {
        const ni = i + di;
        const nj = j + dj;
        if (!cellFree(ni, nj)) continue;
        if (di !== 0 && dj !== 0) {
          // 斜走时两侧正交格都必须可走，避免从墙角 / 物件缝隙挤过去
          if (!cellFree(i + di, j) || !cellFree(i, j + dj)) continue;
        }
        const nk = nj * cols + ni;
        if (closed[nk]) continue;
        const ng = gScore[k] + w * cell;
        if (ng + 1e-6 < gScore[nk]) {
          gScore[nk] = ng;
          came[nk] = k;
          push(ng + h(ni, nj), nk);
        }
      }
    }
    if (!found) return null;

    const gridPath = [];
    for (let k = gK; k !== -1; k = came[k]) {
      const i = k % cols;
      const j = (k - i) / cols;
      gridPath.push({ x: nodeX(i), z: nodeZ(j) });
      if (k === sK) break;
    }
    gridPath.reverse();
    const raw = [start, ...gridPath, goal];

    // 视线拉直：沿线段每 0.1m 采样 constrain，能直达就跳过中间点
    const clearLine = (a, b) => {
      const dist = Math.hypot(b.x - a.x, b.z - a.z);
      const steps = Math.max(2, Math.ceil(dist / 0.1));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        if (!constrain(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false;
      }
      return true;
    };
    const out = [];
    let i = 0;
    while (i < raw.length - 1) {
      let j = raw.length - 1;
      while (j > i + 1 && !clearLine(raw[i], raw[j])) j--;
      out.push(raw[j]);
      i = j;
    }
    return out;
  }

  return { radius: COLLISION_RADIUS, staticShapes, entries, shapesOfEntry, blockedAt, nearestFree, overlapsAt, constrain, route };
}