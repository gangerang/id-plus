import type { Pt } from './trace_lines';

// Heights on a grid of square cells. Cell centres sit at whole-number column and row coordinates.
export interface HeightGrid {
    cols: number;
    rows: number;
    // metres
    cell: number;
    // NaN where the height isn't known
    height(col: number, row: number): number;
    toCell(loc: Pt): Pt;
    toLoc(col: number, row: number): Pt;
}

export interface ValleyOptions {
    // how far either side of the trail the path may go, in metres
    corridor: number;
    // how far around the trail's end to look for the valley floor, in metres; 0 ends exactly at the trail's end
    endRadius?: number;
    // a cell's height counts from the lowest ground this many metres around it
    floorRadius?: number;
    // added cost for each metre a cell sits above that floor
    climb?: number;
    // added cost at the corridor's edge, rising from nothing along the trail
    stray?: number;
}


function segmentDistance(p: Pt, a: Pt, b: Pt): number {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}


class MinHeap {
    keys: number[] = [];
    items: number[] = [];

    get size() {
        return this.items.length;
    }

    push(key: number, item: number) {
        const { keys, items } = this;
        let i = items.length;
        keys.push(key);
        items.push(item);
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (keys[parent] <= key) break;
            keys[i] = keys[parent];
            items[i] = items[parent];
            i = parent;
        }
        keys[i] = key;
        items[i] = item;
    }

    pop(): [number, number] {
        const { keys, items } = this;
        const top: [number, number] = [keys[0], items[0]];
        const key = keys.pop()!;
        const item = items.pop()!;
        const n = items.length;
        if (n) {
            let i = 0;
            for (;;) {
                let child = 2 * i + 1;
                if (child >= n) break;
                if (child + 1 < n && keys[child + 1] < keys[child]) child++;
                if (keys[child] >= key) break;
                keys[i] = keys[child];
                items[i] = items[child];
                i = child;
            }
            keys[i] = key;
            items[i] = item;
        }
        return top;
    }
}


// The cheapest way along the floor of the valley a rough trail follows: a path from the trail's start that keeps to
// the lowest ground within `corridor` metres of the trail. Grid cells cost more the higher they sit above the
// ground around them and the further they are from the trail. Null when there's no way through.
export function utilValleyPath(grid: HeightGrid, trail: Pt[], options: ValleyOptions): Pt[] | null {
    if (!trail.length) return null;
    const { cols, rows, cell } = grid;
    const n = cols * rows;
    const corridor = Math.max(1, options.corridor / cell);
    const endRadius = (options.endRadius ?? 0) / cell;
    const floorR = Math.max(1, Math.round((options.floorRadius ?? 15) / cell));
    const climb = options.climb ?? 1.5;
    const stray = options.stray ?? 2;
    const points = trail.map(p => grid.toCell(p));
    if (points.length === 1) points.push(points[0]);

    // distance from the trail, in cells, as far out as the floor of any corridor cell needs
    const reach = corridor + 2 * floorR;
    const dist = new Float32Array(n).fill(Infinity);
    for (let s = 0; s < points.length - 1; s++) {
        const a = points[s];
        const b = points[s + 1];
        const c0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - reach));
        const c1 = Math.min(cols - 1, Math.ceil(Math.max(a[0], b[0]) + reach));
        const r0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - reach));
        const r1 = Math.min(rows - 1, Math.ceil(Math.max(a[1], b[1]) + reach));
        for (let r = r0; r <= r1; r++) {
            for (let c = c0; c <= c1; c++) {
                const d = segmentDistance([c, r], a, b);
                const i = r * cols + c;
                if (d < dist[i]) dist[i] = d;
            }
        }
    }

    const heights = new Float32Array(n).fill(Infinity);
    for (let i = 0; i < n; i++) {
        if (dist[i] > reach) continue;
        const h = grid.height(i % cols, Math.floor(i / cols));
        if (!isNaN(h)) heights[i] = h;
    }
    // the lowest ground in a square around each cell, a row at a time and then a column at a time
    const rowMin = new Float32Array(n).fill(Infinity);
    for (let i = 0; i < n; i++) {
        if (dist[i] > corridor + floorR) continue;
        const c = i % cols;
        const rowStart = i - c;
        let m = Infinity;
        for (let k = Math.max(0, c - floorR); k <= Math.min(cols - 1, c + floorR); k++) m = Math.min(m, heights[rowStart + k]);
        rowMin[i] = m;
    }
    const cost = new Float32Array(n).fill(Infinity);
    const above = new Float32Array(n).fill(0);
    for (let i = 0; i < n; i++) {
        if (dist[i] > corridor) continue;
        const c = i % cols;
        const r = (i - c) / cols;
        let floor = Infinity;
        for (let k = Math.max(0, r - floorR); k <= Math.min(rows - 1, r + floorR); k++) floor = Math.min(floor, rowMin[k * cols + c]);
        if (heights[i] !== Infinity && floor !== Infinity) above[i] = heights[i] - floor;
        const edge = dist[i] / corridor;
        cost[i] = 1 + climb * above[i] + stray * edge * edge;
    }

    const clampCell = ([c, r]: Pt) => {
        const col = Math.min(cols - 1, Math.max(0, Math.round(c)));
        const row = Math.min(rows - 1, Math.max(0, Math.round(r)));
        return row * cols + col;
    };
    const start = clampCell(points[0]);
    const tip = points[points.length - 1];
    let end = clampCell(tip);
    if (endRadius > 0) {
        // the lowest ground near the trail's end, the nearer the better among ground as low
        let best = Infinity;
        const c0 = Math.max(0, Math.floor(tip[0] - endRadius));
        const c1 = Math.min(cols - 1, Math.ceil(tip[0] + endRadius));
        const r0 = Math.max(0, Math.floor(tip[1] - endRadius));
        const r1 = Math.min(rows - 1, Math.ceil(tip[1] + endRadius));
        for (let r = r0; r <= r1; r++) {
            for (let c = c0; c <= c1; c++) {
                const i = r * cols + c;
                const d = Math.hypot(c - tip[0], r - tip[1]);
                if (d > endRadius || cost[i] === Infinity) continue;
                const score = above[i] + 0.1 * d * cell;
                if (score < best) {
                    best = score;
                    end = i;
                }
            }
        }
    }
    if (cost[start] === Infinity || cost[end] === Infinity) return null;

    const reached = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1);
    const heap = new MinHeap();
    reached[start] = 0;
    heap.push(0, start);
    const steps = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
    while (heap.size) {
        const [g, i] = heap.pop();
        if (g > reached[i]) continue;
        if (i === end) break;
        const c = i % cols;
        const r = (i - c) / cols;
        for (const [dc, dr] of steps) {
            const nc = c + dc;
            const nr = r + dr;
            if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
            const j = nr * cols + nc;
            if (cost[j] === Infinity) continue;
            const next = g + (cost[i] + cost[j]) / 2 * (dc && dr ? Math.SQRT2 : 1) * cell;
            if (next < reached[j]) {
                reached[j] = next;
                prev[j] = i;
                heap.push(next, j);
            }
        }
    }
    if (reached[end] === Infinity) return null;

    const path: Pt[] = [];
    for (let i = end; i !== -1; i = prev[i]) path.push(grid.toLoc(i % cols, Math.floor(i / cols)));
    path.reverse();
    path[0] = trail[0];
    if (endRadius <= 0) path[path.length - 1] = trail[trail.length - 1];
    if (path.length === 1) path.push(path[0]);
    return path;
}
