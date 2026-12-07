import type { Pt } from '../util/trace_lines';
import { utilValleyPath, type HeightGrid, type ValleyOptions } from '../util/valley_path';

// Heights from the Bushwalking Maps elevation tiles (terrain-RGB, 512 px): which way a stream flows, and where the
// valley floor runs.

const DEM_SOURCE = 'bushwalkingmaps-hillshade';
// at 512 px a zoom 16 tile has pixels about 1 m across
const GRID_ZOOM = 16;
const MAX_GRID_TILES = 64;
const MAX_CACHED_TILES = 128;
const METRES_PER_DEGREE = Math.PI / 180 * 6378137;

interface DemSource {
    name(): string;
    template(): string;
    demEncoding(): 'mapbox' | 'terrarium';
    dataZoomExtent(): [number, number];
}


function decode(encoding: 'mapbox' | 'terrarium', r: number, g: number, b: number) {
    return encoding === 'terrarium' ? r * 256 + g + b / 256 - 32768 : -10000 + (r * 65536 + g * 256 + b) * 0.1;
}


export function rendererTraceElevation(source: DemSource) {
    const maxZoom = source.dataZoomExtent()[1];
    const pointZoom = Math.min(15, maxZoom);
    const gridZoom = Math.min(GRID_ZOOM, maxZoom);
    const encoding = source.demEncoding();
    const tiles = new Map<string, Promise<ImageData | null>>();

    function tile(z: number, x: number, y: number): Promise<ImageData | null> {
        const id = `${z}/${x}/${y}`;
        let p = tiles.get(id);
        if (!p) {
            const url = source.template()
                .replace(/\{z(oom)?\}/, String(z)).replace('{x}', String(x)).replace('{y}', String(y));
            p = fetch(url)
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
            tiles.set(id, p);
            if (tiles.size > MAX_CACHED_TILES) tiles.delete(tiles.keys().next().value!);
        }
        return p;
    }

    // `loc` in tiles at zoom `z`, with the fraction across the tile
    function tileCoords([lon, lat]: Pt, z: number): Pt {
        const n = Math.pow(2, z);
        const r = lat * Math.PI / 180;
        return [(lon + 180) / 360 * n, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n];
    }

    function pixel(image: ImageData, fx: number, fy: number): number {
        const px = Math.min(image.width - 1, Math.floor((fx - Math.floor(fx)) * image.width));
        const py = Math.min(image.height - 1, Math.floor((fy - Math.floor(fy)) * image.height));
        const i = (py * image.width + px) * 4;
        return decode(encoding, image.data[i], image.data[i + 1], image.data[i + 2]);
    }

    // the height at `loc` in metres, or null where there are no tiles
    function elevation(loc: Pt): Promise<number | null> {
        const [fx, fy] = tileCoords(loc, pointZoom);
        return tile(pointZoom, Math.floor(fx), Math.floor(fy)).then(image => (image ? pixel(image, fx, fy) : null));
    }

    // heights every `cell` metres over a box, once its tiles have loaded; null if the box needs too many tiles
    function grid(west: number, south: number, east: number, north: number, cell: number): Promise<HeightGrid | null> {
        const [x0, y0] = tileCoords([west, north], gridZoom).map(Math.floor);
        const [x1, y1] = tileCoords([east, south], gridZoom).map(Math.floor);
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_GRID_TILES) return Promise.resolve(null);
        const wanted: Promise<[string, ImageData | null]>[] = [];
        for (let x = x0; x <= x1; x++) {
            for (let y = y0; y <= y1; y++) wanted.push(tile(gridZoom, x, y).then(image => [`${x},${y}`, image]));
        }
        return Promise.all(wanted).then(loaded => {
            const images = new Map(loaded);
            const kx = METRES_PER_DEGREE * Math.cos((north + south) / 2 * Math.PI / 180) / cell;
            const ky = METRES_PER_DEGREE / cell;
            const toLoc = (c: number, r: number): Pt => [west + c / kx, north - r / ky];
            return {
                cols: Math.ceil((east - west) * kx) + 1,
                rows: Math.ceil((north - south) * ky) + 1,
                cell: cell,
                toCell: ([lon, lat]: Pt): Pt => [(lon - west) * kx, (north - lat) * ky],
                toLoc: toLoc,
                height(c: number, r: number) {
                    const [fx, fy] = tileCoords(toLoc(c, r), gridZoom);
                    const image = images.get(`${Math.floor(fx)},${Math.floor(fy)}`);
                    return image ? pixel(image, fx, fy) : NaN;
                }
            };
        });
    }

    // the valley floor along a rough trail (see utilValleyPath), on a grid of `cell` metres
    function valley(trail: Pt[], options: ValleyOptions & { cell?: number }): Promise<Pt[] | null> {
        if (!trail.length) return Promise.resolve(null);
        const cell = options.cell ?? 2;
        const pad = options.corridor + (options.endRadius ?? 0) + 2 * (options.floorRadius ?? 15) + 2 * cell;
        const lat = trail[0][1] * Math.PI / 180;
        const dx = pad / (METRES_PER_DEGREE * Math.cos(lat));
        const dy = pad / METRES_PER_DEGREE;
        const lons = trail.map(p => p[0]);
        const lats = trail.map(p => p[1]);
        return grid(Math.min(...lons) - dx, Math.min(...lats) - dy, Math.max(...lons) + dx, Math.max(...lats) + dy, cell)
            .then(g => (g ? utilValleyPath(g, trail, options) : null));
    }

    return { elevation: elevation, valley: valley, name: () => source.name() };
}


let _dem: ReturnType<typeof rendererTraceElevation> | undefined;

export function traceElevationSource(context: { background(): { findSource(id: string): DemSource | undefined } }) {
    if (!_dem) {
        const source = context.background().findSource(DEM_SOURCE);
        if (source) _dem = rendererTraceElevation(source);
    }
    return _dem;
}


// Whether a line runs uphill, by more than `margin` metres between its ends. False when the heights aren't known.
export function traceRunsUphill(
    dem: ReturnType<typeof rendererTraceElevation> | undefined, coords: Pt[], margin = 2
): Promise<boolean> {
    if (!dem || coords.length < 2) return Promise.resolve(false);
    return Promise.all([dem.elevation(coords[0]), dem.elevation(coords[coords.length - 1])])
        .then(([start, end]) => start !== null && end !== null && end - start > margin)
        .catch(() => false);
}
