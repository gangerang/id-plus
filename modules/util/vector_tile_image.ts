import { PbfReader } from 'pbf';
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';

// Draws vector tiles (Mapbox Vector Tile format) as images, so they can be shown as overlays

export const VECTOR_DEFAULT_COLOR = '#e6007e';
const PIXEL_RATIO = 2;   // drawn at 2x for sharp lines on high density screens

export type VectorStyle = { kind: 'single', color: string } | { kind: 'shortbread' } | { kind: 'shortbread-features' };

export interface VectorTileOptions {
    minZoom: number;       // no data below this zoom
    maxZoom: number;       // data above this zoom is drawn from the max zoom tile
    detailZoom?: number;   // below this zoom, draw from descendant tiles at this zoom instead
    tileSize: number;
    style: VectorStyle;
}

type TileFetcher = (z: number, x: number, y: number) => Promise<VectorTile | null>;
type Point = { x: number, y: number };
type Circle = { x: number, y: number, r: number };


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

        const obstacles: Circle[] = [];
        if (options.style.kind === 'shortbread') {
            drawShortbread(ctx, drawFeatures, labels, z);
        } else if (options.style.kind === 'shortbread-features') {
            await drawShortbreadFeatures(ctx, drawFeatures, labels, z, obstacles);
        } else {
            drawSingleColor(ctx, drawFeatures, options.style.color);
        }
        drawLabels(ctx, labels, size, obstacles);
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
const TRACK_CLOSED = '#e08a00';   // motorcar=no
const PATH_KINDS = new Set(['path', 'footway', 'bridleway', 'steps', 'cycleway']);
// tracktype: solid for well-made tracks, sparser dashes for rougher ones
const TRACK_DASH: Record<string, number[]> = {
    grade1: [],
    grade2: [12, 3],
    grade3: [7, 3.5],
    grade4: [4, 4],
    grade5: [1.5, 4],
    unknown: [7, 3.5]
};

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
                const props = feature.properties;
                const kind = String(props.kind);
                let color: string;
                let width: number;
                let dash: number[];
                if (kind === 'track') {
                    color = props.motorcar === 'no' ? TRACK_CLOSED : TRACK;
                    width = 2.5;
                    dash = TRACK_DASH[String(props.tracktype)] ?? TRACK_DASH.unknown;
                } else if (PATH_KINDS.has(kind)) {
                    color = PATH;
                    width = 1.75;
                    dash = [3, 3];
                } else {
                    continue;
                }

                tracePath(ctx, feature, project);
                if (props.bridge === true) {
                    ctx.setLineDash([]);
                    ctx.lineCap = 'butt';
                    ctx.globalAlpha = 0.8;
                    ctx.strokeStyle = '#222';
                    ctx.lineWidth = (width + 4) * PIXEL_RATIO;
                    ctx.stroke();
                    ctx.globalAlpha = 1;
                    ctx.strokeStyle = '#fff';
                    ctx.lineWidth = (width + 2) * PIXEL_RATIO;
                    ctx.stroke();
                    ctx.lineCap = 'round';
                }
                ctx.strokeStyle = color;
                ctx.lineWidth = width * PIXEL_RATIO;
                ctx.setLineDash(dash.map(d => d * PIXEL_RATIO));
                ctx.globalAlpha = props.tunnel === true ? 0.45 : 0.95;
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


// Features for walkers in the OpenStreetMap Shortbread schema: points of interest with icons,
// place and lake names, land cover outlines, dams and car parks
type PoiStyle = { icon: string, color: string };
const POI_BLUE = '#1565c0';
const POI_GREEN = '#2e7d32';
const POI_VIEW = '#c2185b';
const POI_HISTORIC = '#795548';
const POI_TOWER = '#6a1b9a';

function poiStyle(p: Record<string, unknown>): PoiStyle | null {
    switch (p.tourism) {
        case 'viewpoint': return { icon: 'temaki-binoculars', color: POI_VIEW };
        case 'information': return p.information === 'board' || p.information === 'map'
            ? { icon: 'temaki-info_board', color: POI_BLUE }
            : { icon: 'maki-information', color: POI_BLUE };
        case 'camp_site': return { icon: 'maki-campsite', color: POI_GREEN };
        case 'alpine_hut':
        case 'wilderness_hut': return { icon: 'temaki-hut', color: POI_GREEN };
        case 'picnic_site': return { icon: 'maki-picnic-site', color: POI_GREEN };
    }
    switch (p.amenity) {
        case 'toilets': return { icon: 'maki-toilet', color: POI_BLUE };
        case 'shelter': return { icon: 'maki-shelter', color: POI_GREEN };
        case 'drinking_water': return { icon: 'maki-drinking-water', color: POI_BLUE };
        case 'parking': return { icon: 'maki-parking', color: POI_BLUE };
    }
    if (p.leisure === 'picnic_table') return { icon: 'maki-picnic-site', color: POI_GREEN };
    if (p.man_made === 'tower') {
        return p['tower:type'] === 'observation'
            ? { icon: 'maki-observation-tower', color: POI_TOWER }
            : { icon: 'temaki-tower', color: POI_TOWER };
    }
    if (p.historic === 'ruins') return { icon: 'temaki-ruins', color: POI_HISTORIC };
    if (p.historic) return { icon: 'maki-monument', color: POI_HISTORIC };
    return null;
}

const LAND_COLORS: Record<string, string> = {
    forest: '#2e7d32', wood: '#2e7d32',
    scrub: '#6b8e23', heath: '#6b8e23',
    grass: '#8bc34a', grassland: '#8bc34a', meadow: '#8bc34a',
    bare_rock: '#757575', scree: '#757575', shingle: '#757575',
    sand: '#c9a227', beach: '#c9a227',
    marsh: '#00897b', swamp: '#00897b', bog: '#00897b', wetland: '#00897b', wet_meadow: '#00897b',
    reedbed: '#00897b', saltmarsh: '#00897b', mud: '#00897b', tidalflat: '#00897b'
};

const PLACE_SIZES: Record<string, number> = {
    city: 15, town: 14, village: 13, suburb: 12, hamlet: 12, locality: 11,
    neighbourhood: 11, isolated_dwelling: 10, farm: 10, island: 12, islet: 11
};

const ICON_SIZE = 12;   // icon inside a circle of radius ICON_RADIUS (css pixels)
const ICON_RADIUS = 9;
const iconCache = new Map<string, Promise<HTMLImageElement | null>>();

// Icons come from the sprites iD has already put in the page
function loadIcon(id: string): Promise<HTMLImageElement | null> {
    let promise = iconCache.get(id);
    if (promise) return promise;
    const symbol = typeof document !== 'undefined' ? document.getElementById(id) : null;
    if (!symbol) return Promise.resolve(null);
    const px = ICON_SIZE * PIXEL_RATIO;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${symbol.getAttribute('viewBox') || '0 0 15 15'}" ` +
        `width="${px}" height="${px}" fill="#fff" color="#fff">${symbol.innerHTML}</svg>`;
    const img = new Image(px, px);
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    promise = img.decode().then(() => img, () => null);
    iconCache.set(id, promise);
    return promise;
}

const RAIL_KINDS = new Set(['station', 'halt', 'railway_station', 'train_station']);

async function drawShortbreadFeatures(
    ctx: OffscreenCanvasRenderingContext2D, drawFeatures: FeatureDrawer, labels: Label[], z: number, obstacles: Circle[]
) {
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // optional icons are drawn last and only where they don't cover another
    const pois: { at: Point, style: PoiStyle, name?: string, optional?: boolean }[] = [];

    drawFeatures((tile, project) => {
        const land = tile.layers.land;
        if (land && z >= 11) {
            ctx.lineWidth = 1 * PIXEL_RATIO;
            for (let i = 0; i < land.length; i++) {
                const feature = land.feature(i);
                const color = LAND_COLORS[String(feature.properties.kind)];
                if (!color || feature.type !== 3) continue;
                tracePath(ctx, feature, project);
                ctx.fillStyle = color;
                ctx.globalAlpha = 0.08;
                ctx.fill('evenodd');
                ctx.strokeStyle = color;
                ctx.globalAlpha = 0.7;
                ctx.stroke();
            }
        }

        const sites = tile.layers.sites;
        if (sites) {
            for (let i = 0; i < sites.length; i++) {
                const feature = sites.feature(i);
                if (feature.properties.kind !== 'parking' || feature.type !== 3) continue;
                tracePath(ctx, feature, project);
                ctx.fillStyle = POI_BLUE;
                ctx.globalAlpha = 0.1;
                ctx.fill('evenodd');
                ctx.strokeStyle = POI_BLUE;
                ctx.globalAlpha = 0.6;
                ctx.lineWidth = 1 * PIXEL_RATIO;
                ctx.stroke();
                if (z >= 13) {
                    // only car parks big enough to hold the icon, so small ones in towns don't crowd the map
                    const ring = feature.loadGeometry()[0].map(p => project(p, feature.extent));
                    const xs = ring.map(p => p.x);
                    const ys = ring.map(p => p.y);
                    const w = Math.max(...xs) - Math.min(...xs);
                    const h = Math.max(...ys) - Math.min(...ys);
                    if (Math.min(w, h) >= ICON_RADIUS * PIXEL_RATIO) {
                        const at = { x: Math.min(...xs) + w / 2, y: Math.min(...ys) + h / 2 };
                        pois.push({ at: at, style: { icon: 'maki-parking', color: POI_BLUE }, optional: true });
                    }
                }
            }
        }

        ctx.strokeStyle = '#333';
        ctx.globalAlpha = 0.9;
        for (const layerName of ['dam_polygons', 'dam_lines']) {
            const layer = tile.layers[layerName];
            if (!layer) continue;
            for (let i = 0; i < layer.length; i++) {
                const feature = layer.feature(i);
                tracePath(ctx, feature, project);
                if (feature.type === 3) {
                    ctx.fillStyle = '#555';
                    ctx.fill('evenodd');
                    ctx.lineWidth = 1 * PIXEL_RATIO;
                } else {
                    ctx.lineWidth = 3 * PIXEL_RATIO;
                }
                ctx.stroke();
            }
        }

        const points = (layerName: string, each: (props: Record<string, unknown>, at: Point) => void) => {
            const layer = tile.layers[layerName];
            if (!layer) return;
            for (let i = 0; i < layer.length; i++) {
                const feature = layer.feature(i);
                if (feature.type !== 1) continue;
                for (const ring of feature.loadGeometry()) {
                    for (const p of ring) each(feature.properties, project(p, feature.extent));
                }
            }
        };

        points('place_labels', (props, at) => {
            const fontSize = PLACE_SIZES[String(props.kind)];
            if (fontSize && props.name) {
                labels.push({ text: String(props.name), color: '#222', points: [at], fontSize: fontSize, priority: 1 });
            }
        });
        if (z >= 12) {
            points('water_polygons_labels', (props, at) => {
                if (props.name) {
                    labels.push({ text: String(props.name), color: WATER, points: [at], italic: true, priority: 2 });
                }
            });
            points('pois', (props, at) => {
                const style = poiStyle(props);
                if (style) pois.push({ at: at, style: style, name: props.name ? String(props.name) : undefined });
            });
            points('public_transport', (props, at) => {
                if (RAIL_KINDS.has(String(props.kind))) {
                    pois.push({ at: at, style: { icon: 'maki-rail', color: '#424242' }, name: props.name ? String(props.name) : undefined });
                }
            });
        }
    });

    if (!pois.length) return;
    const icons = new Map<string, HTMLImageElement | null>();
    await Promise.all([...new Set(pois.map(p => p.style.icon))].map(id => loadIcon(id).then(img => icons.set(id, img))));

    // a point in a data tile's buffer can appear in two stitched tiles
    const drawn = new Set<string>();
    const r = ICON_RADIUS * PIXEL_RATIO;
    const s = ICON_SIZE * PIXEL_RATIO;
    pois.sort((a, b) => Number(!!a.optional) - Number(!!b.optional));
    for (const poi of pois) {
        const key = `${poi.style.icon}/${Math.round(poi.at.x)}/${Math.round(poi.at.y)}`;
        if (drawn.has(key)) continue;
        if (poi.optional && obstacles.some(o => Math.hypot(o.x - poi.at.x, o.y - poi.at.y) < o.r + r)) continue;
        drawn.add(key);
        obstacles.push({ x: poi.at.x, y: poi.at.y, r: r });

        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(poi.at.x, poi.at.y, r, 0, 2 * Math.PI);
        ctx.fillStyle = poi.style.color;
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5 * PIXEL_RATIO;
        ctx.stroke();
        const img = icons.get(poi.style.icon);
        if (img) ctx.drawImage(img, poi.at.x - s / 2, poi.at.y - s / 2, s, s);

        if (poi.name && z >= 14) {
            labels.push({ text: poi.name, color: poi.style.color, points: [poi.at], offset: r + 3 * PIXEL_RATIO, priority: 3 });
        }
    }
}


interface Label {
    text: string;
    color: string;
    points: Point[];     // a line, or a single point
    fontSize?: number;
    italic?: boolean;
    offset?: number;     // point labels: draw to the right of the point by this much
    priority?: number;   // lower is placed first
}

const FONT_FAMILY = '-apple-system, "Segoe UI", Roboto, sans-serif';

// One label per name. Line labels go along the longest straight-ish run of the line within this image
function drawLabels(ctx: OffscreenCanvasRenderingContext2D, labels: Label[], size: number, obstacles: Circle[]) {
    if (!labels.length) return;
    ctx.globalAlpha = 1;
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    const placed: Circle[] = obstacles.slice();
    const seen = new Set<string>();
    const margin = 8 * PIXEL_RATIO;
    const sorted = labels.map((label, i) => ({ label, i }))
        .sort((a, b) => (a.label.priority ?? 0) - (b.label.priority ?? 0) || a.i - b.i)
        .map(d => d.label);

    for (const label of sorted) {
        if (seen.has(label.text)) continue;
        ctx.font = `${label.italic ? 'italic ' : ''}600 ${(label.fontSize ?? 11) * PIXEL_RATIO}px ${FONT_FAMILY}`;

        if (label.points.length === 1) {
            if (drawPointLabel(ctx, label, size, margin, placed)) seen.add(label.text);
            continue;
        }
        ctx.textAlign = 'center';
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
        haloText(ctx, label.text, 0, 0, label.color);
        ctx.restore();
    }
}


function haloText(ctx: OffscreenCanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 3 * PIXEL_RATIO;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
}


// Centred on the point, or to the right of it when it has an icon. Collisions are checked on the circle
// around the text, like line labels
function drawPointLabel(
    ctx: OffscreenCanvasRenderingContext2D, label: Label, size: number, margin: number,
    placed: Circle[]
): boolean {
    const at = label.points[0];
    const width = ctx.measureText(label.text).width;
    const height = (label.fontSize ?? 11) * PIXEL_RATIO;
    const cx = label.offset ? at.x + label.offset + width / 2 : at.x;
    if (cx - width / 2 < margin || cx + width / 2 > size - margin || at.y < margin + height / 2 || at.y > size - margin - height / 2) {
        return false;
    }
    // circles overlap badly for long text, so test a row of circles along it
    const r = height / 2 + 2 * PIXEL_RATIO;
    const steps = Math.max(1, Math.ceil(width / (2 * r)));
    const circles: Circle[] = [];
    for (let i = 0; i < steps; i++) {
        circles.push({ x: cx - width / 2 + (i + 0.5) * (width / steps), y: at.y, r: r });
    }
    if (circles.some(c => placed.some(p => Math.hypot(p.x - c.x, p.y - c.y) < p.r + c.r))) return false;
    placed.push(...circles);

    ctx.textAlign = 'center';
    haloText(ctx, label.text, cx, at.y, label.color);
    return true;
}
