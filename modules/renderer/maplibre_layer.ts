import type { Map as MapLibreMap, StyleSpecification, SourceSpecification, RasterDEMSourceSpecification } from 'maplibre-gl';
import { geoRawMercator, geoScaleToZoom } from '../geo';
import { utilPMTilesArchive, utilPMTilesHeader, utilPMTilesIsVector, utilPMTilesVectorLayers } from '../util/pmtiles';
import { utilDecodeVectorTile, utilMergeVectorTiles } from '../util/vector_tile_merge';
import {
    CONTOUR_THRESHOLDS, POI_IMAGES, VECTOR_DEFAULT_COLOR, contourStyle, demSource, heatmapStyle, hillshadeStyle, mapLibreTiles,
    poiImageName, rasterStyle, shortbreadFeaturesStyle, shortbreadTracksStyle, singleColorStyle, terrainStyle
} from './maplibre_styles';
import { HEATMAP_PALETTES } from './heatmap_palettes';

// Draws a background or overlay source with MapLibre GL, in place of iD's <img> tiles.
// The MapLibre map is kept in step with iD's projection, including while the map is being dragged or zoomed.

type MapLibreModule = typeof import('maplibre-gl');

interface Projection {
    scale(): number;
    translate(): [number, number];
    invert(p: [number, number]): [number, number];
}

interface Source {
    id: string;
    tileSize: number;
    zoomExtent: [number, number];
    template(): string;
    url(coord: [number, number, number]): string;
    offset(): [number, number];
    isPMTiles(): boolean;
    isVectorTiles(): boolean;
    isMapStyleURL(): boolean;
    mapStyle(): string | null;
    demEncoding(): 'mapbox' | 'terrarium';
    dataZoomExtent(): [number, number];
    color?: () => string | undefined;
}

interface Entry {
    container: HTMLDivElement;
    map: MapLibreMap | null;
    source: Source;
    projection: Projection;
    size: [number, number];
    visible: boolean;
    following: boolean;   // follows the main map's gestures, see `syncToGesture`
    styleKey: string | null;
    rendered: { k: number, x: number, y: number };   // projection when last drawn by iD, see `syncToGesture`
    onRefused: () => void;   // called when the source's server doesn't let MapLibre use its tiles
}

let _lib: Promise<MapLibreModule> | null = null;
let _libLoaded: MapLibreModule | null = null;
let _assetURL: (path: string) => string = path => path;
let _pmtilesProtocol: { add(p: unknown): void } | null = null;
const _entries = new Set<Entry>();
const _demSources = new Map<string, { contourProtocolUrl(options: object): string }>();
let _icons: Promise<Map<string, ImageData>> | null = null;
const _rasterSources = new Map<string, Source>();
const _rasterKeys = new WeakMap<Source, string>();
const _refused = new Set<string>();   // templates of servers that don't allow cross-origin use
const _styles = new Map<string, Promise<StyleSpecification>>();
const HEATMAP_MAX_ZOOM = 15;   // Strava's 512 px heatmap tiles stop at z15


function loadMapLibre(): Promise<MapLibreModule> {
    _lib ||= Promise.all([import('maplibre-gl'), import('pmtiles')]).then(([lib, pmtiles]) => {
        lib.setWorkerUrl(new URL(_assetURL('maplibre-gl/maplibre-gl-worker.mjs'), window.location.href).href);
        const protocol = new pmtiles.Protocol();
        lib.addProtocol('pmtiles', protocol.tile);
        lib.addProtocol('detail', loadDetailTile);
        lib.addProtocol('idtile', loadRasterTile);
        _pmtilesProtocol = protocol;
        _libLoaded = lib;
        return lib;
    });
    return _lib;
}


// A white icon from the sprites iD has put in the page, on a coloured circle with a white edge
function drawIcon(icon: string, color: string): Promise<ImageData | null> {
    const symbol = document.getElementById(icon);
    if (!symbol) return Promise.resolve(null);
    const ratio = 2;
    const radius = 9 * ratio;
    const iconSize = 12 * ratio;
    const size = 2 * radius + 4 * ratio;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${symbol.getAttribute('viewBox') || '0 0 15 15'}" ` +
        `width="${iconSize}" height="${iconSize}" fill="#fff" color="#fff">${symbol.innerHTML}</svg>`;
    const image = new Image(iconSize, iconSize);
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    return image.decode().then(() => {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d')!;
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, radius, 0, 2 * Math.PI);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5 * ratio;
        ctx.stroke();
        ctx.drawImage(image, (size - iconSize) / 2, (size - iconSize) / 2, iconSize, iconSize);
        return ctx.getImageData(0, 0, size, size);
    }, () => null);
}


function loadIcons(): Promise<Map<string, ImageData>> {
    _icons ||= Promise.all(POI_IMAGES.map(([icon, color]) =>
        drawIcon(icon, color).then(data => [poiImageName(icon, color), data] as const)
    )).then(images => {
        const result = new Map<string, ImageData>();
        for (const [name, data] of images) if (data) result.set(name, data);
        // try again next time if iD's sprites hadn't loaded yet
        if (result.size < POI_IMAGES.length) _icons = null;
        return result;
    });
    return _icons;
}


// Shortbread layers that only have their tracks, paths and points of interest at the highest zoom
const DETAIL_LAYERS = new Set(['streets', 'street_labels', 'water_lines', 'water_lines_labels', 'pois', 'public_transport', 'sites']);
const DETAIL_LEVELS = 2;   // how many zooms below the highest to build from it, 16 tiles at most


function tileURL(template: string, z: number, x: number, y: number) {
    return template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}


async function fetchTile(url: string, signal: AbortSignal): Promise<ArrayBuffer | null> {
    const response = await fetch(url, { signal: signal });
    if (response.status === 404 || response.status === 204) return null;
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${url}`);
    const data = await response.arrayBuffer();
    return data.byteLength ? data : null;
}


// `detail://{z}/{x}/{y}/<detail zoom>/<encoded tile URL template>`: a vector tile, with the detail layers of
// tiles up to DETAIL_LEVELS zooms below their highest zoom built from that zoom's tiles
async function loadDetailTile(params: { url: string }, abortController: AbortController) {
    const match = params.url.match(/^detail:\/\/(\d+)\/(\d+)\/(\d+)\/(\d+)\/(.+)$/);
    if (!match) throw new Error('Bad tile URL ' + params.url);
    const [z, x, y, detailZoom] = match.slice(1, 5).map(Number);
    const template = decodeURIComponent(match[5]);
    const signal = abortController.signal;
    const levels = detailZoom - z;

    if (levels <= 0 || levels > DETAIL_LEVELS) {
        return { data: (await fetchTile(tileURL(template, z, x, y), signal)) ?? new ArrayBuffer(0) };
    }

    const n = Math.pow(2, levels);
    const childTiles: { dx: number, dy: number }[] = [];
    for (let dx = 0; dx < n; dx++) {
        for (let dy = 0; dy < n; dy++) childTiles.push({ dx: dx, dy: dy });
    }
    const decode = (data: ArrayBuffer | null) => data ? utilDecodeVectorTile(data) : null;
    const [parent, ...children] = await Promise.all([
        fetchTile(tileURL(template, z, x, y), signal).then(decode),
        ...childTiles.map(c => fetchTile(tileURL(template, detailZoom, x * n + c.dx, y * n + c.dy), signal)
            .then(decode, () => null))
    ]);
    const merged = utilMergeVectorTiles(
        parent,
        children.map((tile, i) => ({ tile: tile, dx: childTiles[i].dx, dy: childTiles[i].dy })),
        levels,
        DETAIL_LAYERS
    );
    return { data: merged.buffer.slice(merged.byteOffset, merged.byteOffset + merged.byteLength) as ArrayBuffer };
}


// Raster tiles for any source iD can show, fetched from the URL iD builds for them, so every kind of template
// works: WMS, Bing quadkeys, TMS, subdomains, retina tiles.
// WebGL can only draw images from servers that allow cross-origin use. Where a server doesn't, the source is
// marked as refused and drawn with iD's <img> tiles instead.
function rasterKey(source: Source) {
    let key = _rasterKeys.get(source);
    if (!key) {
        key = 'r' + _rasterSources.size;
        _rasterKeys.set(source, key);
        _rasterSources.set(key, source);
    }
    return key;
}


export function rendererMapLibreRefused(source: Source) {
    return _refused.has(source.template());
}


function refuse(source: Source) {
    if (_refused.has(source.template())) return;
    _refused.add(source.template());
    for (const entry of _entries) {
        if (entry.source === source) entry.onRefused();
    }
}


// `idtile://<source key>/{z}/{x}/{y}`
async function loadRasterTile(params: { url: string }, abortController: AbortController) {
    const match = params.url.match(/^idtile:\/\/([^/]+)\/(\d+)\/(\d+)\/(\d+)$/);
    const source = match && _rasterSources.get(match[1]);
    if (!match || !source) throw new Error('Bad tile URL ' + params.url);
    const [z, x, y] = match.slice(2, 5).map(Number);
    const url = source.url([x, y, z]);
    if (!url) throw new Error('No tile');
    const signal = abortController.signal;

    let response: Response;
    try {
        response = await fetch(url, { signal: signal, credentials: 'omit' });
    } catch (err) {
        // a network error, or a server that doesn't allow cross-origin use: an opaque request tells them apart
        if (!signal.aborted && await fetch(url, { mode: 'no-cors', signal: signal }).then(() => true, () => false)) {
            refuse(source);
        }
        throw err;
    }
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    return { data: await response.arrayBuffer() };
}


// layer names of a Z/X/Y vector tile source, from one of its tiles near `center`
async function sampleVectorLayers(template: string, center: [number, number], zoom: number): Promise<string[]> {
    const z = Math.max(0, Math.round(zoom));
    const n = Math.pow(2, z);
    const lat = center[1] * Math.PI / 180;
    const x = Math.floor((center[0] + 180) / 360 * n);
    const y = Math.floor((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2 * n);
    const { tiles, scheme } = mapLibreTiles(template);
    const url = tiles[0]
        .replace('{z}', String(z))
        .replace('{x}', String(x))
        .replace('{y}', String(scheme === 'tms' ? n - y - 1 : y));
    const response = await fetch(url);
    if (!response.ok) return [];
    const data = await response.arrayBuffer();
    return data.byteLength ? Object.keys(utilDecodeVectorTile(data).layers) : [];
}


async function demContourSource(lib: MapLibreModule, encoding: 'mapbox' | 'terrarium', tiles: string[], minzoom: number, maxzoom: number) {
    let dem = _demSources.get(tiles[0]);
    if (!dem) {
        const { default: mlcontour } = await import('maplibre-contour');
        const demSource = new mlcontour.DemSource({
            url: tiles[0],
            id: 'dem' + _demSources.size,
            encoding: encoding,
            minzoom: minzoom,
            maxzoom: maxzoom,
            sparse: true,
            worker: true
        });
        demSource.setupMaplibre(lib);
        dem = demSource;
        _demSources.set(tiles[0], dem);
    }
    return dem;
}


async function contourTilesURL(lib: MapLibreModule, encoding: 'mapbox' | 'terrarium', tiles: string[], minzoom: number, maxzoom: number) {
    const dem = await demContourSource(lib, encoding, tiles, minzoom, maxzoom);
    return dem.contourProtocolUrl({
        thresholds: CONTOUR_THRESHOLDS,
        contourLayer: 'contours',
        elevationKey: 'ele',
        levelKey: 'level',
        extent: 4096,
        buffer: 1
    });
}


function fetchStyle(url: string): Promise<StyleSpecification> {
    let style = _styles.get(url);
    if (!style) {
        style = fetch(url).then(response => {
            if (!response.ok) throw new Error(`${url}: ${response.status}`);
            return response.json();
        });
        style.catch(() => _styles.delete(url));
        _styles.set(url, style);
    }
    return style;
}


// A style.json, with its URLs made absolute. A source on a protocol this page doesn't have, such as a site's own
// contour protocol, becomes contours from the style's elevation source, or is dropped with its layers if there is none.
async function remoteStyle(lib: MapLibreModule, url: string, overlay: boolean): Promise<StyleSpecification> {
    const style: StyleSpecification = structuredClone(await fetchStyle(url));
    const absolute = (u: string) => /^[a-z][a-z0-9+.-]*:/i.test(u) ? u : new URL(u, url).href;
    if (typeof style.sprite === 'string') style.sprite = absolute(style.sprite);
    if (style.glyphs) style.glyphs = absolute(style.glyphs);

    const sources = style.sources as Record<string, SourceSpecification & { url?: string, tiles?: string[] }>;
    const dem = Object.values(sources).find(s => s.type === 'raster-dem' && s.tiles) as RasterDEMSourceSpecification | undefined;
    for (const [id, source] of Object.entries(sources)) {
        if (source.url) source.url = absolute(source.url);
        if (source.tiles) source.tiles = source.tiles.map(absolute);
        const urls = source.tiles || (source.url ? [source.url] : []);
        if (urls.every(u => /^(https?|pmtiles):/i.test(u))) continue;
        if (source.type === 'vector' && dem?.tiles) {
            const minzoom = dem.minzoom ?? 0;
            const maxzoom = dem.maxzoom ?? 14;
            const tiles = await contourTilesURL(lib, dem.encoding === 'terrarium' ? 'terrarium' : 'mapbox', dem.tiles, minzoom, maxzoom);
            sources[id] = { type: 'vector', tiles: [tiles], maxzoom: source.maxzoom ?? maxzoom };
        } else {
            delete sources[id];
            style.layers = style.layers.filter(layer => !('source' in layer) || layer.source !== id);
        }
    }
    if (overlay) style.layers = style.layers.filter(layer => layer.type === 'line' || layer.type === 'symbol');
    return style;
}


// Strava heatmap tiles, coloured with the palette named after the URL's `#`, orange by default
function heatmap(template: string): StyleSpecification {
    const [url, name] = template.split('#');
    const hex = HEATMAP_PALETTES[name] ?? HEATMAP_PALETTES.orange;
    const colors = Array.from({ length: 256 }, (_, v) => {
        const [r, g, b, a] = [0, 2, 4, 6].map(i => parseInt(hex.slice(v * 8 + i, v * 8 + i + 2), 16));
        return `rgba(${r},${g},${b},${(a / 255).toFixed(3)})`;
    });
    return heatmapStyle(mapLibreTiles(url).tiles, HEATMAP_MAX_ZOOM, colors);
}


export async function rendererMapLibreStyle(source: Source, center: [number, number], zoom: number): Promise<StyleSpecification> {
    const lib = await loadMapLibre();
    const template = source.template();
    const [dataMin, dataMax] = source.dataZoomExtent();
    const color = (source.color && source.color()) || VECTOR_DEFAULT_COLOR;

    if (source.isPMTiles()) {
        const archive = utilPMTilesArchive(template);
        _pmtilesProtocol?.add(archive);
        const url = 'pmtiles://' + template.replace(/^pmtiles:\/\//i, '');
        const header = await utilPMTilesHeader(template);
        if (!utilPMTilesIsVector(header)) return rasterStyle({ type: 'raster', url: url, tileSize: source.tileSize });

        const layers = await utilPMTilesVectorLayers(template);
        const vector: SourceSpecification = { type: 'vector', url: url };
        if (source.mapStyle() === 'shortbread') return shortbreadTracksStyle(vector);
        if (source.mapStyle() === 'shortbread-features') return shortbreadFeaturesStyle(vector);
        return singleColorStyle(vector, layers, color);
    }

    const mapStyle = source.mapStyle();
    if (source.isMapStyleURL()) return remoteStyle(lib, template, mapStyle === 'overlay');
    if (mapStyle === 'heatmap') return heatmap(template);
    if (!mapStyle && !source.isVectorTiles()) {
        return rasterStyle({
            type: 'raster',
            tiles: [`idtile://${rasterKey(source)}/{z}/{x}/{y}`],
            tileSize: source.tileSize,
            minzoom: source.zoomExtent[0],
            maxzoom: source.zoomExtent[1]
        });
    }

    const { tiles, scheme } = mapLibreTiles(template);

    if (mapStyle === 'hillshade' || mapStyle === 'terrain' || mapStyle === 'contours') {
        const minzoom = Math.max(0, dataMin);
        const maxzoom = dataMax;
        if (mapStyle === 'contours') {
            return contourStyle(await contourTilesURL(lib, source.demEncoding(), tiles, minzoom, maxzoom), maxzoom);
        }
        const dem = demSource(tiles, source.demEncoding(), source.tileSize, minzoom, maxzoom);
        return mapStyle === 'terrain' ? terrainStyle(dem) : hillshadeStyle(dem);
    }

    const vector: SourceSpecification = {
        type: 'vector', tiles: tiles, scheme: scheme, minzoom: dataMin, maxzoom: dataMax
    };
    if (mapStyle === 'shortbread' || mapStyle === 'shortbread-features') {
        const detail = { ...vector, tiles: tiles.map(t => `detail://{z}/{x}/{y}/${dataMax}/${encodeURIComponent(t)}`) };
        return mapStyle === 'shortbread' ? shortbreadTracksStyle(detail) : shortbreadFeaturesStyle(detail);
    }
    const layers = await sampleVectorLayers(template, center, Math.min(Math.max(zoom - 1, dataMin), dataMax));
    return singleColorStyle(vector, layers, color);
}


function styleKey(source: Source) {
    return [source.id, source.template(), source.color ? source.color() : '', source.zoomExtent.join('-')].join('|');
}


// MapLibre's camera for iD's projection transform. MapLibre zooms are for 512 pixel tiles, iD's for 256.
function camera(entry: Entry, transform: { k: number, x: number, y: number }) {
    const projection = geoRawMercator().transform(transform) as unknown as Projection;
    const k = transform.k;
    const zoom256 = geoScaleToZoom(k, 256);
    const offset = entry.source.offset();
    const pixels = Math.pow(2, zoom256);
    const centre = projection.invert([
        entry.size[0] / 2 - offset[0] * pixels,
        entry.size[1] / 2 - offset[1] * pixels
    ]);
    return {
        center: [centre[0], Math.max(-85.05, Math.min(85.05, centre[1]))] as [number, number],
        zoom: zoom256 - 1
    };
}


function cleanUp() {
    for (const entry of _entries) {
        if (!entry.container.isConnected) {
            entry.map?.remove();
            _entries.delete(entry);
        }
    }
}


function updateMap(entry: Entry, transform: { k: number, x: number, y: number }) {
    const lib = _libLoaded;
    if (!lib || !entry.visible) return;

    const { center, zoom } = camera(entry, transform);
    if (!entry.map) {
        entry.map = new lib.Map({
            container: entry.container,
            style: { version: 8, sources: {}, layers: [] },
            center: center,
            zoom: zoom,
            interactive: false,
            attributionControl: false,
            trackResize: false,
            fadeDuration: 0,
            maxZoom: 24,
            maxPitch: 0,
            renderWorldCopies: true,
            refreshExpiredTiles: false,
            cancelPendingTileRequestsWhileZooming: false
        });
        const map = entry.map;
        map.setMissingStyleImageResolver(async id => {
            const data = (await loadIcons()).get(id);
            if (data && !map.hasImage(id)) map.addImage(id, data, { pixelRatio: 2 });
        });
        map.on('error', event => {
            // tiles missing at the edges of a source's coverage or zoom range are expected
            if ((event as { tile?: unknown }).tile || (event as { sourceId?: string }).sourceId) return;
            console.warn(event.error);
        });
    }

    const key = styleKey(entry.source);
    if (entry.styleKey !== key) {
        entry.styleKey = key;
        const map = entry.map;
        rendererMapLibreStyle(entry.source, center, zoom + 1)
            .then(style => {
                if (entry.styleKey !== key || entry.map !== map) return;
                map.setStyle(style, { diff: false });
            })
            .catch(err => console.error(err));
    }

    const canvas = entry.map.getCanvasContainer().parentElement!;
    if (canvas.clientWidth !== entry.size[0] || canvas.clientHeight !== entry.size[1]) {
        entry.map.resize();
    }
    entry.map.jumpTo({ center: center, zoom: zoom });
}


// While iD drags or zooms the map it moves its layers with a CSS transform, and redraws them when the gesture
// pauses. MapLibre can draw every frame, so this undoes that transform for the MapLibre layers and draws them
// for the view it gives: the same view as iD's own layers, whether or not they have been redrawn yet.
function syncToGesture(supersurface: HTMLElement | null) {
    cleanUp();
    if (!supersurface) return;
    const css = new DOMMatrixReadOnly(supersurface.style.transform || 'none');
    const scale = css.a;
    const tX = css.e;
    const tY = css.f;
    for (const entry of _entries) {
        if (!entry.map || !entry.visible || !entry.following) continue;
        const r = entry.rendered;
        entry.container.style.transform = (scale === 1 && tX === 0 && tY === 0) ? '' :
            `scale(${1 / scale}) translate(${-tX}px, ${-tY}px)`;
        updateMap(entry, { k: r.k * scale, x: r.x * scale + tX, y: r.y * scale + tY });
        entry.map.redraw();
    }
}


let _syncInstalled = false;

// Draws `source` into each node of `selection`, for `projection` at `size`
export function rendererMapLibreRender(
    context: {
        map(): { on(type: string, fn: (() => void) | null): unknown, supersurface: { node(): HTMLElement | null } },
        projection: unknown,
        asset(path: string): string,
        background(): { baseLayerSource(): { id: string } | null | undefined }
    },
    selection: { each(fn: (this: HTMLElement) => void): unknown },
    source: Source, projection: Projection, size: [number, number], visible: boolean, onRefused: () => void
) {
    _assetURL = path => context.asset(path);
    if (!_syncInstalled) {
        _syncInstalled = true;
        context.map().on('move.maplibre', () => syncToGesture(context.map().supersurface.node()));
    }
    cleanUp();
    const following = projection === context.projection;
    const baseID = context.background().baseLayerSource()?.id;
    const multiply = source.mapStyle() === 'hillshade' && !!baseID && baseID !== 'none' && baseID !== source.id;

    selection.each(function() {
        const parent = this as HTMLElement & { __maplibre__?: Entry };
        let entry = parent.__maplibre__;
        if (!entry || !entry.container.isConnected) {
            const container = document.createElement('div');
            container.className = 'layer-maplibre';
            parent.appendChild(container);
            entry = {
                container: container, map: null, source: source, projection: projection, size: size,
                visible: visible, following: following, styleKey: null, rendered: { k: 0, x: 0, y: 0 },
                onRefused: onRefused
            };
            parent.__maplibre__ = entry;
            _entries.add(entry);
        }
        entry.source = source;
        entry.projection = projection;
        entry.size = size;
        entry.visible = visible;
        entry.onRefused = onRefused;
        const [x, y] = projection.translate();
        entry.rendered = { k: projection.scale(), x: x, y: y };

        const container = entry.container;
        container.style.width = size[0] + 'px';
        container.style.height = size[1] + 'px';
        container.style.transform = '';
        container.style.display = visible ? '' : 'none';
        // on the layer itself, which iD stacks with a z-index, so it blends with the layers below
        parent.style.mixBlendMode = multiply ? 'multiply' : '';

        const transform = entry.rendered;
        if (_libLoaded) {
            updateMap(entry, transform);
        } else {
            const e = entry;
            loadMapLibre().then(() => updateMap(e, transform));
        }
    });
}


// Removes MapLibre maps from each node of `selection`, when it shows an <img> tile source again
export function rendererMapLibreRemove(selection: { each(fn: (this: HTMLElement) => void): unknown }) {
    selection.each(function() {
        const parent = this as HTMLElement & { __maplibre__?: Entry };
        const entry = parent.__maplibre__;
        if (!entry) return;
        entry.map?.remove();
        entry.container.remove();
        parent.style.mixBlendMode = '';
        _entries.delete(entry);
        delete parent.__maplibre__;
    });
}
