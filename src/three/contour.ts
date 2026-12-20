import * as THREE from 'three'

export interface UnionOutlineOpts {
  /** grid cells across the larger bbox side (default 900) */
  res?: number
  /** Laplacian smoothing iterations (default 2) */
  smooth?: number
  /** Ramer–Douglas–Peucker tolerance in polygon units (default 0.0015) */
  tolerance?: number
  /** morphological-close radius, rounds concave corners (default 0.012) */
  fillet?: number
}

const INF = 1e20

/**
 * Felzenszwalb exact squared EDT. `g` holds 0 at feature cells and INF elsewhere
 * on input; squared distance (in cells) to nearest feature on output.
 */
function edt(g: Float32Array, w: number, h: number) {
  const n = Math.max(w, h)
  const f = new Float32Array(n)
  const d = new Float32Array(n)
  const v = new Int32Array(n)
  const z = new Float32Array(n + 1)
  const run = (len: number) => {
    let k = 0
    v[0] = 0
    z[0] = -INF
    z[1] = INF
    for (let q = 1; q < len; q++) {
      let s: number
      for (;;) {
        const p = v[k]
        s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p)
        if (s <= z[k] && k > 0) k--
        else break
      }
      k++
      v[k] = q
      z[k] = s
      z[k + 1] = INF
    }
    k = 0
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++
      const p = v[k]
      d[q] = (q - p) * (q - p) + f[p]
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = g[y * w + x]
    run(h)
    for (let y = 0; y < h; y++) g[y * w + x] = d[y]
  }
  for (let y = 0; y < h; y++) {
    const o = y * w
    for (let x = 0; x < w; x++) f[x] = g[o + x]
    run(w)
    for (let x = 0; x < w; x++) g[o + x] = d[x]
  }
}

/** Smooth outline of the union of polygons, CCW, no duplicate closing point. */
export function unionOutline(polys: THREE.Vector2[][], opts: UnionOutlineOpts = {}): THREE.Vector2[] {
  const res = opts.res ?? 900
  const smoothIters = opts.smooth ?? 2
  const tol = opts.tolerance ?? 0.0015
  const fillet = opts.fillet ?? 0.012

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of polys) for (const q of p) {
    if (q.x < minX) minX = q.x
    if (q.x > maxX) maxX = q.x
    if (q.y < minY) minY = q.y
    if (q.y > maxY) maxY = q.y
  }
  if (!isFinite(minX)) return []
  const cell = Math.max(maxX - minX, maxY - minY) / res
  const rf = fillet > 0 ? fillet / cell : 0
  const mg = 2 * Math.ceil(rf) + 6
  const ox = minX - mg * cell
  const oy = minY - mg * cell
  const W = Math.ceil((maxX - minX) / cell) + 2 * mg + 2
  const H = Math.ceil((maxY - minY) / cell) + 2 * mg + 2
  const N = W * H

  // --- rasterise (union of per-polygon even-odd fills; cell centres) ---
  const inside = new Uint8Array(N)
  const xs = new Float32Array(256)
  let xsBuf = xs
  for (const p of polys) {
    const m = p.length
    let py0 = Infinity, py1 = -Infinity
    for (let i = 0; i < m; i++) { if (p[i].y < py0) py0 = p[i].y; if (p[i].y > py1) py1 = p[i].y }
    const r0 = Math.max(0, Math.ceil((py0 - oy) / cell))
    const r1 = Math.min(H - 1, Math.floor((py1 - oy) / cell))
    for (let r = r0; r <= r1; r++) {
      const y = oy + r * cell
      let c = 0
      for (let i = 0, j = m - 1; i < m; j = i++) {
        const a = p[j], b = p[i]
        if ((a.y <= y) !== (b.y <= y)) {
          if (c >= xsBuf.length) { const nb = new Float32Array(xsBuf.length * 2); nb.set(xsBuf); xsBuf = nb }
          xsBuf[c++] = a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)
        }
      }
      const arr = xsBuf.subarray(0, c).sort()
      for (let k = 0; k + 1 < c; k += 2) {
        const c0 = Math.max(0, Math.ceil((arr[k] - ox) / cell))
        const c1 = Math.min(W - 1, Math.floor((arr[k + 1] - ox) / cell))
        inside.fill(1, r * W + c0, r * W + c1 + 1)
      }
    }
  }

  // --- scalar field: iso `level` (field > level means inside) ---
  const field = new Float32Array(N)
  let level: number
  if (rf >= 1.5) {
    // Banded exact distances: only boundary cells stamp discs (O(perimeter * rf^2)).
    const R = Math.ceil(rf) + 2
    const r2 = rf * rf
    const D = new Uint8Array(inside) // dilated mask
    for (let y = 1; y < H - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x
        if (!inside[i] || (inside[i - 1] && inside[i + 1] && inside[i - W] && inside[i + W])) continue
        for (let dy = -R; dy <= R; dy++) {
          const row = i + dy * W
          for (let dx = -R; dx <= R; dx++) if (dx * dx + dy * dy <= r2) D[row + dx] = 1
        }
      }
    }
    // erode: distance to nearest outside cell, evaluated within the band only
    const BIG = 1e6
    for (let i = 0; i < N; i++) field[i] = D[i] ? BIG * BIG : 0
    for (let y = R; y < H - R; y++) {
      for (let x = R; x < W - R; x++) {
        const i = y * W + x
        if (D[i] || !(D[i - 1] || D[i + 1] || D[i - W] || D[i + W])) continue
        for (let dy = -R; dy <= R; dy++) {
          const row = i + dy * W
          for (let dx = -R; dx <= R; dx++) {
            const d2 = dx * dx + dy * dy
            if (D[row + dx] && d2 < field[row + dx]) field[row + dx] = d2
          }
        }
      }
    }
    for (let i = 0; i < N; i++) if (D[i] && field[i] < BIG) field[i] = Math.sqrt(field[i])
    for (let i = 0; i < N; i++) if (field[i] >= BIG) field[i] = BIG
    level = rf - 0.25
  } else {
    // signed distance, sub-cell accurate boundary
    for (let i = 0; i < N; i++) field[i] = inside[i] ? INF : 0
    edt(field, W, H) // dist to outside for inside cells
    const tmp = new Float32Array(N)
    for (let i = 0; i < N; i++) tmp[i] = inside[i] ? 0 : INF
    edt(tmp, W, H)
    for (let i = 0; i < N; i++) field[i] = inside[i] ? Math.sqrt(field[i]) - 0.5 : 0.5 - Math.sqrt(tmp[i])
    level = 0
  }

  // --- marching squares: directed edge links (inside on the right, y down) ---
  // edge ids: horizontal H(x,y) = y*W+x ; vertical V(x,y) = N + y*W+x
  const next = new Int32Array(2 * N).fill(-1)
  const ce = new Int32Array(4)
  const ck = new Uint8Array(4) // 1 = out->in (P), 0 = in->out (Q)
  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      const i = y * W + x
      const a = field[i] > level, b = field[i + 1] > level
      const c = field[i + W + 1] > level, d = field[i + W] > level
      if (a === b && b === c && c === d) continue
      let n = 0
      if (a !== b) { ce[n] = i; ck[n++] = b ? 1 : 0 }
      if (b !== c) { ce[n] = N + i + 1; ck[n++] = c ? 1 : 0 }
      if (c !== d) { ce[n] = i + W; ck[n++] = d ? 1 : 0 }
      if (d !== a) { ce[n] = N + i; ck[n++] = a ? 1 : 0 }
      if (n === 2) {
        if (ck[0] === 0) next[ce[0]] = ce[1]
        else next[ce[1]] = ce[0]
      } else {
        const ctr = (field[i] + field[i + 1] + field[i + W] + field[i + W + 1]) * 0.25 > level
        // rotate so ce[0] is a P crossing
        const s = ck[0] === 1 ? 0 : 1
        const p1 = ce[s], q1 = ce[(s + 1) & 3], p2 = ce[(s + 2) & 3], q2 = ce[(s + 3) & 3]
        if (ctr) { next[q1] = p2; next[q2] = p1 } else { next[q1] = p1; next[q2] = p2 }
      }
    }
  }

  // --- trace loops, keep largest |area| ---
  let best: number[] | null = null
  let bestArea = 0
  const px = (e: number) => {
    if (e < N) { // horizontal
      const x = e % W, g0 = field[e], g1 = field[e + 1]
      return x + (level - g0) / (g1 - g0)
    }
    const k = e - N
    return k % W
  }
  const py = (e: number) => {
    if (e < N) return (e / W) | 0
    const k = e - N, y = (k / W) | 0
    const g0 = field[k], g1 = field[k + W]
    return y + (level - g0) / (g1 - g0)
  }
  for (let s = 0; s < 2 * N; s++) {
    if (next[s] < 0) continue
    const loop: number[] = []
    let e = s, area = 0
    let lx = 0, ly = 0, fx = 0, fy = 0
    while (e >= 0) {
      const X = px(e), Y = py(e)
      if (loop.length === 0) { fx = X; fy = Y } else area += lx * Y - X * ly
      loop.push(X, Y)
      lx = X; ly = Y
      const ne = next[e]
      next[e] = -2
      e = ne
    }
    area += lx * fy - fx * ly
    if (e !== -2) continue
    if (Math.abs(area) > Math.abs(bestArea)) { bestArea = area; best = loop }
  }
  if (!best) return []

  let n = best.length >> 1
  let P = new Float32Array(best) // grid units
  // orient CCW in world (world y up == grid y up since oy offset only; orientation preserved)
  let sa = 0
  for (let i = 0, j = n - 1; i < n; j = i++) sa += P[2 * j] * P[2 * i + 1] - P[2 * i] * P[2 * j + 1]
  if (sa < 0) {
    for (let i = 0, j = n - 1; i < j; i++, j--) {
      const tx = P[2 * i], ty = P[2 * i + 1]
      P[2 * i] = P[2 * j]; P[2 * i + 1] = P[2 * j + 1]
      P[2 * j] = tx; P[2 * j + 1] = ty
    }
  }

  // --- Laplacian smoothing, displacement clamped to 0.3 cell ---
  if (smoothIters > 0) {
    const O = P.slice()
    let T = new Float32Array(P.length)
    for (let it = 0; it < smoothIters; it++) {
      for (let i = 0; i < n; i++) {
        const a = ((i + n - 1) % n) * 2, b = ((i + 1) % n) * 2, c = i * 2
        let nx = P[c] + 0.5 * ((P[a] + P[b]) * 0.5 - P[c])
        let ny = P[c + 1] + 0.5 * ((P[a + 1] + P[b + 1]) * 0.5 - P[c + 1])
        const dx = nx - O[c], dy = ny - O[c + 1]
        const dl = Math.hypot(dx, dy)
        if (dl > 0.3) { nx = O[c] + (dx / dl) * 0.3; ny = O[c + 1] + (dy / dl) * 0.3 }
        T[c] = nx; T[c + 1] = ny
      }
      const sw = P; P = T; T = sw
    }
  }

  // to world units
  const wx = new Float64Array(n), wy = new Float64Array(n)
  for (let i = 0; i < n; i++) { wx[i] = ox + P[2 * i] * cell; wy[i] = oy + P[2 * i + 1] * cell }

  // --- closed RDP: split at point 0 and farthest point ---
  let far = 0, fd = -1
  for (let i = 1; i < n; i++) {
    const d = (wx[i] - wx[0]) ** 2 + (wy[i] - wy[0]) ** 2
    if (d > fd) { fd = d; far = i }
  }
  const keep = new Uint8Array(n)
  keep[0] = 1; keep[far] = 1
  const stack: number[] = [0, far, far, n]
  while (stack.length) {
    const hi = stack.pop()!, lo = stack.pop()!
    if (hi - lo < 2) continue
    const ax = wx[lo], ay = wy[lo]
    const bi = hi % n
    const bx = wx[bi], by = wy[bi]
    const dx = bx - ax, dy = by - ay
    const L = Math.hypot(dx, dy) || 1e-12
    let md = -1, mi = -1
    for (let i = lo + 1; i < hi; i++) {
      const d = Math.abs((wx[i] - ax) * dy - (wy[i] - ay) * dx) / L
      if (d > md) { md = d; mi = i }
    }
    if (md > tol) { keep[mi] = 1; stack.push(lo, mi, mi, hi) }
  }
  const sx: number[] = [], sy: number[] = []
  for (let i = 0; i < n; i++) if (keep[i]) { sx.push(wx[i]); sy.push(wy[i]) }
  const m = sx.length

  // --- uniform arc-length resample, >= 160 points ---
  const cum = new Float64Array(m + 1)
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m
    cum[i + 1] = cum[i] + Math.hypot(sx[j] - sx[i], sy[j] - sy[i])
  }
  const total = cum[m]
  const count = Math.max(160, m)
  const out: THREE.Vector2[] = new Array(count)
  let seg = 0
  for (let k = 0; k < count; k++) {
    const t = (k / count) * total
    while (seg < m - 1 && cum[seg + 1] < t) seg++
    const j = (seg + 1) % m
    const u = (t - cum[seg]) / (cum[seg + 1] - cum[seg] || 1)
    out[k] = new THREE.Vector2(sx[seg] + (sx[j] - sx[seg]) * u, sy[seg] + (sy[j] - sy[seg]) * u)
  }
  return out
}
