import { PbfReader } from 'pbf';
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';

// Draws vector tiles (Mapbox Vector Tile format) as images, so they can be shown as overlays

export const VECTOR_DEFAULT_COLOR = '#e6007e';
const PIXEL_RATIO = 2;   // drawn at 2x for sharp lines on high density screens

export type VectorStyle = { kind: 'single', color: string } | { kind: 'shortbread' };

export interface VectorTileOptions {
    minZoom: number;       // no data below this zoom
    maxZoom: number;       // data above this zoom is drawn from the max zoom tile
    detailZoom?: number;   // below this zoom, draw from descendant tiles at this zoom instead
    tileSize: number;
    style: VectorStyle;
}

type TileFetcher = (z: number, x: number, y: number) => Promise<VectorTile | null>;
type Point = { x: number, y: number };


export function utilDecodeVectorTile(data: ArrayBuffer | Uint8Array): VectorTile {
    return new VectorTile(new PbfReader(data));
}


export async function utilDrawVectorTile(
    fetchTile: TileFetcher, z: number, x: number, y: number, options: VectorTileOptions
): Promise<Blob> {
    const size = options.tileSize * PIXEL_RATIO;
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext('2d')!;

    if (z >= options.minZoom) {
        const dataZoom = Math.min(Math.max(z, options.detailZoom ?? z), options.maxZoom);
        const dataTiles: [number, number][] = [];
        if (dataZoom <= z) {
            const dz = z - dataZoom;
            dataTiles.push([x >> dz, y >> dz]);
        } else {
            const n = Math.pow(2, dataZoom - z);
            for (let i = 0; i < n; i++) {
                for (let j = 0; j < n; j++) dataTiles.push([x * n + i, y * n + j]);
            }
        }

        const tiles = await Promise.all(dataTiles.map(([dx, dy]) => fetchTile(dataZoom, dx, dy).catch(() => null)));
        const k = Math.pow(2, z - dataZoom);
        const labels: Label[] = [];

        const drawFeatures = (draw: (tile: VectorTile, project: (p: Point, extent: number) => Point) => void) => {
            tiles.forEach((tile, i) => {
                if (!tile) return;
                const [dx, dy] = dataTiles[i];
                draw(tile, (p, extent) => ({
                    x: ((dx + p.x / extent) * k - x) * size,
                    y: ((dy + p.y / extent) * k - y) * size
                }));
            });
        };

        if (options.style.kind === 'shortbread') {
            drawShortbread(ctx, drawFeatures, labels, z);
        } else {
            drawSingleColor(ctx, drawFeatures, options.style.color);
        }
        drawLabels(ctx, labels, size);
    }

    return canvas.convertToBlob({ type: 'image/png' });
}


type FeatureDrawer = (draw: (tile: VectorTile, project: (p: Point, extent: number) => Point) => void) => void;


function tracePath(ctx: OffscreenCanvasRenderingContext2D, feature: VectorTileFeature, project: (p: Point, extent: number) => Point) {
    ctx.beginPath();
    for (const ring of feature.loadGeometry()) {
        ring.forEach((p, j) => {
            const q = project(p, feature.extent);
            if (j) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y);
        });
        if (feature.type === 3) ctx.closePath();
    }
}


function drawSingleColor(ctx: OffscreenCanvasRenderingContext2D, drawFeatures: FeatureDrawer, color: string) {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    drawFeatures((tile, project) => {
        for (const layerID of Object.keys(tile.layers)) {
            const layer = tile.layers[layerID];
            for (let i = 0; i < layer.length; i++) {
                const feature = layer.feature(i);
                if (feature.type === 1) {
                    for (const ring of feature.loadGeometry()) {
                        for (const p of ring) {
                            const q = project(p, feature.extent);
                            ctx.globalAlpha = 0.8;
                            ctx.beginPath();
                            ctx.arc(q.x, q.y, 3.5 * PIXEL_RATIO, 0, 2 * Math.PI);
                            ctx.fill();
                        }
                    }
                    continue;
                }
                tracePath(ctx, feature, project);
                if (feature.type === 3) {
                    ctx.globalAlpha = 0.3;
                    ctx.fill('evenodd');
                    ctx.lineWidth = 1 * PIXEL_RATIO;
                } else {
                    ctx.lineWidth = 2 * PIXEL_RATIO;
                }
                ctx.globalAlpha = 0.9;
                ctx.stroke();
            }
        }
    });
}


// Bushwalking oriented style for the OpenStreetMap Shortbread schema:
// water, tracks (fire trails) and paths, with their names
const WATER = '#1f78d1';
const TRACK = '#8c4a12';
const PATH = '#d7191c';
const PATH_KINDS = new Set(['path', 'footway', 'bridleway', 'steps', 'cycleway']);

function drawShortbread(ctx: OffscreenCanvasRenderingContext2D, drawFeatures: FeatureDrawer, labels: Label[], z: number) {
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    drawFeatures((tile, project) => {
        const water = tile.layers.water_polygons;
        if (water) {
            ctx.fillStyle = WATER;
            ctx.globalAlpha = 0.25;
            for (let i = 0; i < water.length; i++) {
                tracePath(ctx, water.feature(i), project);
                ctx.fill('evenodd');
            }
        }

        const waterLines = tile.layers.water_lines;
        if (waterLines) {
            ctx.strokeStyle = WATER;
            ctx.globalAlpha = 0.9;
            ctx.setLineDash([]);
            for (let i = 0; i < waterLines.length; i++) {
                const feature = waterLines.feature(i);
                ctx.lineWidth = (feature.properties.kind === 'river' ? 2.5 : 1.5) * PIXEL_RATIO;
                tracePath(ctx, feature, project);
                ctx.stroke();
            }
        }

        const streets = tile.layers.streets;
        if (streets) {
            for (let i = 0; i < streets.length; i++) {
                const feature = streets.feature(i);
                const kind = String(feature.properties.kind);
                if (kind === 'track') {
                    ctx.strokeStyle = TRACK;
                    ctx.lineWidth = 2.5 * PIXEL_RATIO;
                    ctx.setLineDash([7 * PIXEL_RATIO, 3.5 * PIXEL_RATIO]);
                } else if (PATH_KINDS.has(kind)) {
                    ctx.strokeStyle = PATH;
                    ctx.lineWidth = 1.75 * PIXEL_RATIO;
                    ctx.setLineDash([3 * PIXEL_RATIO, 3 * PIXEL_RATIO]);
                } else {
                    continue;
                }
                ctx.globalAlpha = 0.95;
                tracePath(ctx, feature, project);
                ctx.stroke();
            }
            ctx.setLineDash([]);
        }

        if (z < 13) return;
        const collect = (layerName: string, color: string, accept: (kind: string) => boolean) => {
            const layer = tile.layers[layerName];
            if (!layer) return;
            for (let i = 0; i < layer.length; i++) {
                const feature = layer.feature(i);
                const name = feature.properties.name;
                if (!name || !accept(String(feature.properties.kind))) continue;
                for (const line of feature.loadGeometry()) {
                    labels.push({ text: String(name), color: color, points: line.map(p => project(p, feature.extent)) });
                }
            }
        };
        collect('street_labels', TRACK, kind => kind === 'track');
        collect('street_labels', PATH, kind => PATH_KINDS.has(kind));
        collect('water_lines_labels', WATER, () => true);
    });
}


interface Label {
    text: string;
    color: string;
    points: Point[];
}

// One label per name, placed along the longest straight-ish run of the line within this image
function drawLabels(ctx: OffscreenCanvasRenderingContext2D, labels: Label[], size: number) {
    if (!labels.length) return;
    ctx.globalAlpha = 1;
    ctx.font = `600 ${11 * PIXEL_RATIO}px -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    const placed: { x: number, y: number, r: number }[] = [];
    const seen = new Set<string>();
    const margin = 8 * PIXEL_RATIO;

    for (const label of labels) {
        if (seen.has(label.text)) continue;
        const width = ctx.measureText(label.text).width;

        // find stretches of the line at least as long as the text that are close to straight,
        // and use the one nearest the middle of the line
        const pts = label.points;
        const cumulative = [0];
        for (let i = 1; i < pts.length; i++) {
            cumulative.push(cumulative[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
        }
        const middle = cumulative[cumulative.length - 1] / 2;
        const needed = width * 1.1;

        let best: { x: number, y: number, angle: number, distance: number } | null = null;
        for (let i = 0, j = 0; i < pts.length; i++) {
            while (j < pts.length - 1 && cumulative[j] - cumulative[i] < needed) j++;
            const run = cumulative[j] - cumulative[i];
            if (run < needed) break;
            const a = pts[i];
            const b = pts[j];
            const chord = Math.hypot(b.x - a.x, b.y - a.y);
            if (chord < run * 0.9) continue;   // too curvy for straight text

            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            const inside = mx > width / 2 + margin && mx < size - width / 2 - margin && my > margin && my < size - margin;
            const distance = Math.abs((cumulative[i] + cumulative[j]) / 2 - middle);
            if (inside && (!best || distance < best.distance)) {
                let angle = Math.atan2(b.y - a.y, b.x - a.x);
                if (angle > Math.PI / 2) angle -= Math.PI;
                if (angle < -Math.PI / 2) angle += Math.PI;
                best = { x: mx, y: my, angle: angle, distance: distance };
            }
        }
        if (!best) continue;

        const r = width / 2 + 4 * PIXEL_RATIO;
        if (placed.some(p => Math.hypot(p.x - best!.x, p.y - best!.y) < p.r + r)) continue;
        placed.push({ x: best.x, y: best.y, r: r });
        seen.add(label.text);

        ctx.save();
        ctx.translate(best.x, best.y);
        ctx.rotate(best.angle);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.lineWidth = 3 * PIXEL_RATIO;
        ctx.strokeText(label.text, 0, 0);
        ctx.fillStyle = label.color;
        ctx.fillText(label.text, 0, 0);
        ctx.restore();
    }
}
