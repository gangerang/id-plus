// Geometry for tracing lines from another map into OSM: cutting tiled lines to their tiles, joining the pieces
// back up, thinning their vertices and finding the stretch OSM doesn't have yet.

export type Pt = [number, number];


// the parts of `line` inside the square from `min` to `max`
export function utilClipLine(line: Pt[], min: number, max: number): Pt[][] {
    const out: Pt[][] = [];
    let run: Pt[] = [];
    const push = (p: Pt) => {
        const last = run[run.length - 1];
        if (!last || last[0] !== p[0] || last[1] !== p[1]) run.push(p);
    };
    const end = () => {
        if (run.length > 1) out.push(run);
        run = [];
    };

    for (let i = 0; i < line.length - 1; i++) {
        const [x0, y0] = line[i];
        const [x1, y1] = line[i + 1];
        const dx = x1 - x0;
        const dy = y1 - y0;
        let t0 = 0;
        let t1 = 1;
        let inside = true;
        for (const [p, q] of [[-dx, x0 - min], [dx, max - x0], [-dy, y0 - min], [dy, max - y0]]) {
            if (p === 0) {
                if (q < 0) inside = false;
            } else {
                const r = q / p;
                if (p < 0) t0 = Math.max(t0, r);
                else t1 = Math.min(t1, r);
            }
        }
        if (!inside || t0 > t1) {
            end();
            continue;
        }
        push(t0 === 0 ? line[i] : [x0 + t0 * dx, y0 + t0 * dy]);
        push(t1 === 1 ? line[i + 1] : [x0 + t1 * dx, y0 + t1 * dy]);
        if (t1 < 1) end();
    }
    end();
    return out;
}


export interface Piece {
    coords: Pt[];
    key: string;
}

// Joins pieces with the same key end to end, only where they meet at a point `joinable` accepts (a tile edge),
// so lines that merely touch at a junction stay apart
export function utilStitchLines(pieces: Piece[], joinable: (p: Pt) => boolean): Piece[] {
    const pointKey = (p: Pt) => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`;
    const ends = new Map<string, number[]>();
    pieces.forEach((piece, i) => {
        for (const p of [piece.coords[0], piece.coords[piece.coords.length - 1]]) {
            if (!joinable(p)) continue;
            const k = piece.key + '|' + pointKey(p);
            const list = ends.get(k);
            if (list) list.push(i);
            else ends.set(k, [i]);
        }
    });

    const used = new Set<number>();
    const partner = (i: number, p: Pt) => {
        if (!joinable(p)) return -1;
        const list = ends.get(pieces[i].key + '|' + pointKey(p)) || [];
        const others = list.filter(j => j !== i && !used.has(j));
        return list.length === 2 && others.length === 1 ? others[0] : -1;
    };

    const out: Piece[] = [];
    pieces.forEach((piece, i) => {
        if (used.has(i)) return;
        used.add(i);
        let coords = piece.coords.slice();
        for (const forward of [true, false]) {
            for (;;) {
                const tip = forward ? coords[coords.length - 1] : coords[0];
                const j = partner(i, tip);
                if (j === -1) break;
                used.add(j);
                let next = pieces[j].coords;
                const nextStartsHere = pointKey(next[0]) === pointKey(tip);
                if (forward !== nextStartsHere) next = next.slice().reverse();
                coords = forward ? coords.concat(next.slice(1)) : next.slice(0, -1).concat(coords);
            }
        }
        out.push({ coords: coords, key: piece.key });
    });
    return out;
}


// Cuts each line at its inner points where another line ends and `cuts(line, other)` says so.
export function utilSplitLines<T extends { coords: Pt[] }>(lines: T[], cuts: (line: T, other: T) => boolean): T[] {
    const pointKey = (p: Pt) => p[0] + ',' + p[1];
    const ends = new Map<string, T[]>();
    for (const line of lines) {
        for (const p of [line.coords[0], line.coords[line.coords.length - 1]]) {
            const list = ends.get(pointKey(p));
            if (list) list.push(line);
            else ends.set(pointKey(p), [line]);
        }
    }
    const out: T[] = [];
    for (const line of lines) {
        let from = 0;
        for (let i = 1; i < line.coords.length - 1; i++) {
            const others = ends.get(pointKey(line.coords[i])) || [];
            if (others.some(other => other !== line && cuts(line, other))) {
                out.push({ ...line, coords: line.coords.slice(from, i + 1) });
                from = i;
            }
        }
        out.push(from ? { ...line, coords: line.coords.slice(from) } : line);
    }
    return out;
}


// metres east and north of `origin`
function toMeters(p: Pt, origin: Pt): Pt {
    const k = Math.PI / 180 * 6378137;
    return [(p[0] - origin[0]) * k * Math.cos(origin[1] * Math.PI / 180), (p[1] - origin[1]) * k];
}


function segmentDistance(p: Pt, a: Pt, b: Pt): { d: number, t: number } {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
    return { d: Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)), t: t };
}


// Douglas-Peucker on [lon, lat] points, with the tolerance in metres
export function utilSimplifyLine(coords: Pt[], tolerance: number): Pt[] {
    if (coords.length < 3) return coords.slice();
    const m = coords.map(p => toMeters(p, coords[0]));
    const keep = new Array(coords.length).fill(false);
    keep[0] = true;
    keep[coords.length - 1] = true;
    const stack: [number, number][] = [[0, coords.length - 1]];
    while (stack.length) {
        const [first, last] = stack.pop()!;
        let worst = -1;
        let worstD = tolerance;
        for (let i = first + 1; i < last; i++) {
            const d = segmentDistance(m[i], m[first], m[last]).d;
            if (d > worstD) {
                worst = i;
                worstD = d;
            }
        }
        if (worst !== -1) {
            keep[worst] = true;
            stack.push([first, worst], [worst, last]);
        }
    }
    return coords.filter((_, i) => keep[i]);
}


export interface NearestPoint {
    index: number;     // the segment's first vertex
    t: number;
    distance: number;  // metres
    loc: Pt;
}

// the closest point of a [lon, lat] line to `loc`
export function utilNearestOnLine(coords: Pt[], loc: Pt): NearestPoint | null {
    let best: NearestPoint | null = null;
    const p = toMeters(loc, loc);
    for (let i = 0; i < coords.length - 1; i++) {
        const { d, t } = segmentDistance(p, toMeters(coords[i], loc), toMeters(coords[i + 1], loc));
        if (!best || d < best.distance) {
            const a = coords[i];
            const b = coords[i + 1];
            best = { index: i, t: t, distance: d, loc: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] };
        }
    }
    return best;
}


// The run of vertices around `at` that `covered` says aren't mapped yet, from `start` to `end` inclusive.
// Null when `at` itself is covered.
export function utilUncoveredRun(covered: boolean[], at: number): { start: number, end: number } | null {
    if (covered[at]) return null;
    let start = at;
    let end = at;
    while (start > 0 && !covered[start - 1]) start--;
    while (end < covered.length - 1 && !covered[end + 1]) end++;
    return { start: start, end: end };
}


// `line` with the end that runs beside `other` before meeting it cut back to where it first comes within `within`
// metres, and joined to `other` from there at about 45°. Unchanged when that stretch is shorter than `minLength`, as
// where two streams meet at an angle.
export function utilTrimBeside(line: Pt[], other: Pt[], within: number, minLength: number): Pt[] {
    const dense = utilDensifyLine(line, 2);
    const near = (p: Pt) => utilNearestOnLine(other, p)?.distance ?? Infinity;
    let i = dense.length - 1;
    while (i > 0 && near(dense[i - 1]) < within) i--;
    if (i === 0 || utilLineLength(dense.slice(i)) < minLength) return line;
    const from = utilMeasureOnLine(other, dense[i])!;
    const tip = utilMeasureOnLine(other, dense[dense.length - 1])!.measure;
    const ahead = Math.min(near(dense[i]), Math.abs(tip - from.measure));
    const at = from.measure + Math.sign(tip - from.measure) * ahead;
    return [...dense.slice(0, i + 1), utilSliceLine(other, at, utilLineLength(other))[0]];
}


// extra vertices so no segment of a [lon, lat] line is longer than `step` metres
export function utilDensifyLine(coords: Pt[], step: number): Pt[] {
    const out: Pt[] = coords.length ? [coords[0]] : [];
    for (let i = 1; i < coords.length; i++) {
        const a = coords[i - 1];
        const b = coords[i];
        const [dx, dy] = toMeters(b, a);
        const n = Math.ceil(Math.hypot(dx, dy) / step);
        for (let k = 1; k <= n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
    }
    return out;
}


export function utilLineLength(coords: Pt[]): number {
    let length = 0;
    for (let i = 1; i < coords.length; i++) {
        const [dx, dy] = toMeters(coords[i], coords[i - 1]);
        length += Math.hypot(dx, dy);
    }
    return length;
}


// how far along a [lon, lat] line its closest point to `loc` is, in metres
export function utilMeasureOnLine(coords: Pt[], loc: Pt): { measure: number, distance: number, loc: Pt } | null {
    const near = utilNearestOnLine(coords, loc);
    if (!near) return null;
    const before = utilLineLength(coords.slice(0, near.index + 1));
    return { measure: before + utilLineLength([coords[near.index], near.loc]), distance: near.distance, loc: near.loc };
}


// the part of a [lon, lat] line between two measures, `from` < `to`
export function utilSliceLine(coords: Pt[], from: number, to: number): Pt[] {
    const out: Pt[] = [];
    let at = 0;
    for (let i = 0; i < coords.length - 1; i++) {
        const a = coords[i];
        const b = coords[i + 1];
        const len = utilLineLength([a, b]);
        const start = at;
        const point = (m: number): Pt => {
            const k = len ? (m - start) / len : 0;
            return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
        };
        if (start + len >= from && start <= to) {
            if (!out.length) out.push(point(Math.max(from, start)));
            out.push(start + len <= to ? b : point(to));
        }
        at += len;
        if (at > to) break;
    }
    return out;
}


// The run of `lines` that follows `way`, joined in the way's direction, for the longest stretch of the way that has
// them within `within` metres: `start` and `end` say where that stretch is along the way, in metres. Null when no
// stretch of at least `minLength` metres has them.
export function utilFollowLines(lines: Pt[][], way: Pt[], within: number, minLength = 20):
    { path: Pt[], start: number, end: number } | null {
    const wayLength = utilLineLength(way);
    const along = (p: Pt) => utilMeasureOnLine(way, p)!;

    const pieces = lines
        .map(line => {
            // only the points beside the way count, so a long line OSM has part of still matches
            const beside = utilDensifyLine(line, 10).map(along).filter(m => m.measure > 1 && m.measure < wayLength - 1);
            const near = beside.filter(m => m.distance < within).length;
            if (near < 3 || near < beside.length * 0.6) return null;
            const start = along(line[0]).measure;
            const end = along(line[line.length - 1]).measure;
            return start <= end ? { coords: line, start: start, end: end }
                : { coords: line.slice().reverse(), start: end, end: start };
        })
        .filter(piece => piece !== null)
        .sort((a, b) => a.start - b.start);
    if (!pieces.length) return null;

    let path: Pt[] = [];
    let reached = -Infinity;
    for (const piece of pieces) {
        // a short side stream beside a stretch already covered
        if (piece.end <= reached + 5) continue;
        reached = Math.max(reached, piece.end);
        const last = path[path.length - 1];
        const first = piece.coords[0];
        path = path.concat(last && last[0] === first[0] && last[1] === first[1] ? piece.coords.slice(1) : piece.coords);
    }

    let best: { start: number, end: number } | null = null;
    let run: { start: number, end: number } | null = null;
    let at = 0;
    utilDensifyLine(way, 5).forEach((p, i, points) => {
        if (i) at += utilLineLength([points[i - 1], p]);
        if ((utilNearestOnLine(path, p)?.distance ?? Infinity) < within) {
            run = run ? { start: run.start, end: at } : { start: at, end: at };
            if (!best || run.end - run.start > best.end - best.start) best = run;
        } else {
            run = null;
        }
    });
    const found = best as { start: number, end: number } | null;
    if (!found || found.end - found.start < minLength) return null;
    // the added vertices' lengths can add up to a hair over the way's own
    const stretch = { start: Math.min(found.start, wayLength), end: Math.min(found.end, wayLength) };

    const head = utilMeasureOnLine(path, utilSliceLine(way, stretch.start, wayLength)[0])!;
    const tail = utilMeasureOnLine(path, utilSliceLine(way, stretch.end, wayLength)[0])!;
    if (head.measure >= tail.measure) return null;
    return { path: utilSliceLine(path, head.measure, tail.measure), start: stretch.start, end: stretch.end };
}


// Chaikin's corner cutting: each pass replaces every corner with two points a quarter of the way along its sides,
// or `maxCut` metres if that is less, so a sharp bend between long sides isn't cut far off. The ends stay where they are.
export function utilSmoothLine(coords: Pt[], passes = 2, maxCut = Infinity): Pt[] {
    let line = coords;
    for (let n = 0; n < passes && line.length > 2; n++) {
        const out: Pt[] = [line[0]];
        for (let i = 0; i < line.length - 1; i++) {
            const a = line[i];
            const b = line[i + 1];
            const k = Math.min(0.25, maxCut / (utilLineLength([a, b]) || Infinity));
            const at = (f: number): Pt => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
            if (i > 0) out.push(at(k));
            if (i < line.length - 2) out.push(at(1 - k));
        }
        out.push(line[line.length - 1]);
        line = out;
    }
    return line;
}


// A line drawn from mapping at 1:25,000, about ±10 m, made fit for OSM: the steps and zig-zags finer than its
// accuracy thinned out, the corners left rounded off, and the points within 2 m of the rest dropped
export function utilTidyLine(coords: Pt[]): Pt[] {
    return utilSimplifyLine(utilSmoothLine(utilSimplifyLine(coords, 3), 2, 5), 2);
}
