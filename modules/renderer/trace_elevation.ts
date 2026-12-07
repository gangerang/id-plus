import type { Pt } from '../util/trace_lines';

// Heights from the Bushwalking Maps elevation tiles (terrain-RGB, 512 px), for telling which way a stream flows.

const DEM_SOURCE = 'bushwalkingmaps-hillshade';

interface DemSource {
    template(): string;
    demEncoding(): 'mapbox' | 'terrarium';
    dataZoomExtent(): [number, number];
}


function decode(encoding: 'mapbox' | 'terrarium', r: number, g: number, b: number) {
    return encoding === 'terrarium' ? r * 256 + g + b / 256 - 32768 : -10000 + (r * 65536 + g * 256 + b) * 0.1;
}


export function rendererTraceElevation(source: DemSource) {
    const zoom = Math.min(15, source.dataZoomExtent()[1]);
    const encoding = source.demEncoding();
    const tiles = new Map<string, Promise<ImageData | null>>();

    function tile(x: number, y: number): Promise<ImageData | null> {
        const id = `${x},${y}`;
        let p = tiles.get(id);
        if (!p) {
            const url = source.template()
                .replace(/\{z(oom)?\}/, String(zoom)).replace('{x}', String(x)).replace('{y}', String(y));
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
        }
        return p;
    }

    // the height at `loc` in metres, or null where there are no tiles
    function elevation([lon, lat]: Pt): Promise<number | null> {
        const n = Math.pow(2, zoom);
        const r = lat * Math.PI / 180;
        const fx = (lon + 180) / 360 * n;
        const fy = (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n;
        const x = Math.floor(fx);
        const y = Math.floor(fy);
        return tile(x, y).then(image => {
            if (!image) return null;
            const px = Math.min(image.width - 1, Math.floor((fx - x) * image.width));
            const py = Math.min(image.height - 1, Math.floor((fy - y) * image.height));
            const i = (py * image.width + px) * 4;
            return decode(encoding, image.data[i], image.data[i + 1], image.data[i + 2]);
        });
    }

    return { elevation: elevation };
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
