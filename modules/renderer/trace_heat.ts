import type { Pt } from '../util/trace_lines';
import { utilValleyPath, type HeightGrid, type ValleyOptions } from '../util/valley_path';
import { stravaPass } from './strava_pass';

// The Strava heatmap overlay as a grid to route along: its brightest line is where people actually go. The tiles are
// greyscale, brighter where busier; they're blurred a little so a wide, saturated band is brightest along its middle,
// and brightness is turned into depth so the valley router keeps to it.

// Strava's 512 px heatmap tiles stop at zoom 15, about 2 m a pixel
const ZOOM = 15;
const MAX_TILES = 64;
const MAX_CACHED_TILES = 128;
const METRES_PER_DEGREE = Math.PI / 180 * 6378137;
// full brightness counts as this many metres deep
const DEPTH_M = 20;
const BLUR_M = 4;

type Pixels = { width: number, height: number, data: Uint8ClampedArray | Uint8Array };

interface HeatSource {
    id: string;
    name(): string;
    template(): string;
    mapStyle?(): string | null;
}


// a separable box blur of `radius` cells, run twice, over `cols` × `rows` values
export function utilBlurGrid(values: Float32Array, cols: number, rows: number, radius: number): Float32Array {
    if (radius < 1) return values;
    let src = values;
    for (let pass = 0; pass < 2; pass++) {
        const across = new Float32Array(src.length);
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                let sum = 0;
                let count = 0;
                for (let k = Math.max(0, c - radius); k <= Math.min(cols - 1, c + radius); k++) {
                    sum += src[r * cols + k];
                    count++;
                }
                across[r * cols + c] = sum / count;
            }
        }
        const down = new Float32Array(src.length);
        for (let c = 0; c < cols; c++) {
            for (let r = 0; r < rows; r++) {
                let sum = 0;
                let count = 0;
                for (let k = Math.max(0, r - radius); k <= Math.min(rows - 1, r + radius); k++) {
                    sum += across[k * cols + c];
                    count++;
                }
                down[r * cols + c] = sum / count;
            }
        }
        src = down;
    }
    return src;
}


function loadImage(url: string): Promise<Pixels | null> {
    return fetch(url)
        .then(response => (response.ok ? response.blob() : null))
        .then(blob => (blob ? createImageBitmap(blob) : null))
        .then(bitmap => {
            if (!bitmap) return null;
            const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
            const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
            ctx.drawImage(bitmap, 0, 0);
            return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
        })
        .catch(() => null);
}


export function rendererTraceHeat(template: string, load: (url: string) => Promise<Pixels | null> = loadImage) {
    const tiles = new Map<string, Promise<Pixels | null>>();

    function tile(x: number, y: number): Promise<Pixels | null> {
        const id = `${x}/${y}`;
        let p = tiles.get(id);
        if (!p) {
            const url = template.replace(/\{z(oom)?\}/, String(ZOOM)).replace('{x}', String(x)).replace('{y}', String(y));
            p = load(url);
            tiles.set(id, p);
            if (tiles.size > MAX_CACHED_TILES) tiles.delete(tiles.keys().next().value!);
        }
        return p;
    }

    function tileCoords([lon, lat]: Pt): Pt {
        const n = Math.pow(2, ZOOM);
        const r = lat * Math.PI / 180;
        return [(lon + 180) / 360 * n, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n];
    }

    // brightness 0–1 at a fractional tile position; transparent counts as dark
    function brightness(image: Pixels, fx: number, fy: number): number {
        const px = Math.min(image.width - 1, Math.floor((fx - Math.floor(fx)) * image.width));
        const py = Math.min(image.height - 1, Math.floor((fy - Math.floor(fy)) * image.height));
        const i = (py * image.width + px) * 4;
        return Math.max(image.data[i], image.data[i + 1], image.data[i + 2]) / 255 * image.data[i + 3] / 255;
    }

    function grid(west: number, south: number, east: number, north: number, cell: number): Promise<HeightGrid | null> {
        const [x0, y0] = tileCoords([west, north]).map(Math.floor);
        const [x1, y1] = tileCoords([east, south]).map(Math.floor);
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_TILES) return Promise.resolve(null);
        const wanted: Promise<[string, Pixels | null]>[] = [];
        for (let x = x0; x <= x1; x++) {
            for (let y = y0; y <= y1; y++) wanted.push(tile(x, y).then(image => [`${x},${y}`, image]));
        }
        return Promise.all(wanted).then(loaded => {
            const images = new Map(loaded);
            if (![...images.values()].some(Boolean)) return null;
            const kx = METRES_PER_DEGREE * Math.cos((north + south) / 2 * Math.PI / 180) / cell;
            const ky = METRES_PER_DEGREE / cell;
            const cols = Math.ceil((east - west) * kx) + 1;
            const rows = Math.ceil((north - south) * ky) + 1;
            const toLoc = (c: number, r: number): Pt => [west + c / kx, north - r / ky];
            const raw = new Float32Array(cols * rows);
            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < cols; c++) {
                    const [fx, fy] = tileCoords(toLoc(c, r));
                    const image = images.get(`${Math.floor(fx)},${Math.floor(fy)}`);
                    raw[r * cols + c] = image ? brightness(image, fx, fy) : 0;
                }
            }
            const heat = utilBlurGrid(raw, cols, rows, Math.round(BLUR_M / cell / 2));
            return {
                cols: cols,
                rows: rows,
                cell: cell,
                toCell: ([lon, lat]: Pt): Pt => [(lon - west) * kx, (north - lat) * ky],
                toLoc: toLoc,
                height: (c: number, r: number) => -heat[r * cols + c] * DEPTH_M
            };
        });
    }

    // The heatmap's brightest line along a rough trail (see utilValleyPath); null where there's no heat to follow.
    // Brightness counts against the brightest nearby, so a faint track beside a busy one stays faint.
    function route(trail: Pt[], options: ValleyOptions & { cell?: number }): Promise<Pt[] | null> {
        if (!trail.length) return Promise.resolve(null);
        const cell = options.cell ?? 2;
        const floorRadius = options.floorRadius ?? 40;
        const pad = options.corridor + (options.endRadius ?? 0) + 2 * floorRadius + 2 * cell;
        const lat = trail[0][1] * Math.PI / 180;
        const dx = pad / (METRES_PER_DEGREE * Math.cos(lat));
        const dy = pad / METRES_PER_DEGREE;
        const lons = trail.map(p => p[0]);
        const lats = trail.map(p => p[1]);
        return grid(Math.min(...lons) - dx, Math.min(...lats) - dy, Math.max(...lons) + dx, Math.max(...lats) + dy, cell)
            .then(g => (g ? utilValleyPath(g, trail, { ...options, floorRadius: floorRadius }) : null));
    }

    return { route: route };
}


// When a Strava heatmap overlay is on but can't be used, why not, as a string key and its replacements: no pass from
// the heatmap server yet, too few changesets, and so on. Null when there's no heatmap overlay on, or it works.
export function traceHeatProblem(context: { background(): { overlayLayerSources(): HeatSource[] } }) {
    const overlay = context.background().overlayLayerSources().find(source => source.mapStyle?.() === 'heatmap');
    if (!overlay || !overlay.template().includes('{strava_pass}')) return null;
    return stravaPass.problem() ?? { key: 'background.heatmap.pass.loading' };
}

const _heats = new Map<string, ReturnType<typeof rendererTraceHeat>>();

// the Strava heatmap overlay that's showing, for its sport; undefined when none is
export function traceHeatSource(context: { background(): { overlayLayerSources(): HeatSource[] } }) {
    const overlay = context.background().overlayLayerSources().find(source => source.mapStyle?.() === 'heatmap');
    if (!overlay) return undefined;
    const template = overlay.template().split('#')[0];
    if (template.includes('{strava_pass}')) return undefined;   // no pass from the heatmap server yet
    let heat = _heats.get(template);
    if (!heat) {
        heat = rendererTraceHeat(template);
        _heats.set(template, heat);
    }
    return heat;
}
