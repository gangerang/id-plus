import { PbfReader } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';

import { utilClipLine, utilSplitLines, utilStitchLines, type Piece, type Pt } from '../util/trace_lines';

// Streams and tracks from the Bushwalkers Topo vector tiles, for tracing. The tiles hold the NSW lines unsimplified at
// zoom 14, cut at tile edges, so each tile's pieces are trimmed to the tile and joined back up.

export interface TraceLine {
    coords: Pt[];   // [lon, lat]
    props: Record<string, string | number | boolean>;
}

const ZOOM = 14;
const MAX_TILES = 64;
export const TRACE_TOPO_LAYER = 'nsw_stream';
const KINDS = new Set(['stream', 'canal']);
// the road layer also holds lines from OSM itself, which aren't worth aligning to
export const TRACE_TRACK_LAYER = 'nsw_road';
const TRACK_CLASSES = new Set(['track', 'path']);

export type TraceKind = 'stream' | 'track';

interface TilePieces {
    stream: Piece[];
    track: Piece[];
    props: Map<string, TraceLine['props']>;
}


function tileTemplate(styleURL: string): Promise<string> {
    return fetch(styleURL)
        .then(response => {
            if (!response.ok) throw new Error(`${response.status} ${styleURL}`);
            return response.json();
        })
        .then(style => {
            for (const source of Object.values(style.sources || {}) as { type: string, tiles?: string[] }[]) {
                if (source.type === 'vector' && source.tiles?.[0]) return decodeURI(new URL(source.tiles[0], styleURL).href);
            }
            throw new Error(`no vector tiles in ${styleURL}`);
        });
}


// the pieces of a tile's streams and NSW tracks, in zoom 14 pixels of the whole world
function decode(data: ArrayBuffer, x: number, y: number): TilePieces {
    const out: TilePieces = { stream: [], track: [], props: new Map() };
    const layers = new VectorTile(new PbfReader(data)).layers;

    function add(list: Piece[], layer: (typeof layers)[string] | undefined, keyOf: (props: TraceLine['props']) => string | null) {
        if (!layer) return;
        for (let i = 0; i < layer.length; i++) {
            const feature = layer.feature(i);
            const props = feature.properties as TraceLine['props'];
            const key = keyOf(props);
            if (!key) continue;
            out.props.set(key, props);
            const extent = feature.extent;
            const scale = 4096 / extent;
            for (const ring of feature.loadGeometry()) {
                const line = ring.map(p => [p.x, p.y] as Pt);
                for (const part of utilClipLine(line, 0, extent)) {
                    list.push({
                        key: key,
                        coords: part.map(([px, py]) => [(x * extent + px) * scale, (y * extent + py) * scale] as Pt)
                    });
                }
            }
        }
    }

    add(out.stream, layers[TRACE_TOPO_LAYER], props => KINDS.has(String(props.kind)) ?
        JSON.stringify([props.kind, props.name ?? '', props.order ?? '', props.perennial ?? '']) : null);
    add(out.track, layers[TRACE_TRACK_LAYER], props => TRACK_CLASSES.has(String(props.class)) && props.source === 'nsw' ?
        JSON.stringify(['nsw_road', props.class, props.name ?? '']) : null);
    return out;
}


function toLonLat([px, py]: Pt): Pt {
    const size = 4096 * Math.pow(2, ZOOM);
    const lon = px / size * 360 - 180;
    const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * py / size))) * 180 / Math.PI;
    return [lon, lat];
}


function tileRange(extent: [[number, number], [number, number]]) {
    const n = Math.pow(2, ZOOM);
    const tx = (lon: number) => Math.floor((lon + 180) / 360 * n);
    const ty = (lat: number) => {
        const r = lat * Math.PI / 180;
        return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
    };
    const [[w, s], [e, nn]] = extent;
    return { x0: tx(w), x1: tx(e), y0: ty(nn), y1: ty(s) };
}


export function rendererTraceTopo(styleURL: string) {
    let _template: Promise<string> | null = null;
    const _tiles = new Map<string, Promise<TilePieces>>();

    function tile(template: string, x: number, y: number): Promise<TilePieces> {
        const id = `${x},${y}`;
        let p = _tiles.get(id);
        if (!p) {
            const url = template.replace('{z}', String(ZOOM)).replace('{x}', String(x)).replace('{y}', String(y));
            p = fetch(url)
                .then(response => {
                    if (response.status === 204 || response.status === 404) return new ArrayBuffer(0);
                    if (!response.ok) throw new Error(`${response.status} ${url}`);
                    return response.arrayBuffer();
                })
                .then(data => decode(data, x, y))
                .catch(err => {
                    _tiles.delete(id);
                    throw err;
                });
            _tiles.set(id, p);
        }
        return p;
    }

    // every stream, or NSW track, in the tiles covering `extent` ([[west, south], [east, north]]), joined across tile
    // edges
    function load(extent: [[number, number], [number, number]], kind: TraceKind = 'stream'): Promise<TraceLine[]> {
        const { x0, x1, y0, y1 } = tileRange(extent);
        if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_TILES) return Promise.resolve([]);
        if (!_template) {
            _template = tileTemplate(styleURL).catch(err => {
                _template = null;
                throw err;
            });
        }
        return _template.then(template => {
            const wanted: Promise<TilePieces>[] = [];
            for (let x = x0; x <= x1; x++) {
                for (let y = y0; y <= y1; y++) wanted.push(tile(template, x, y));
            }
            return Promise.all(wanted);
        }).then(tiles => {
            const props = new Map<string, TraceLine['props']>();
            tiles.forEach(t => t.props.forEach((v, k) => props.set(k, v)));
            const onEdge = (p: Pt) => [p[0], p[1]].some(v => Math.abs(v / 4096 - Math.round(v / 4096)) < 1e-6);
            // the tiles merge two headwaters into one line through the start of the stream they form
            const order = (piece: { key: string }) => Number(props.get(piece.key)?.order) || 0;
            const stitched = utilStitchLines(tiles.flatMap(t => t[kind]), onEdge);
            const lines = kind === 'stream' ? utilSplitLines(stitched, (line, other) => order(other) > order(line)) : stitched;
            return lines
                .map(line => ({ coords: line.coords.map(toLonLat), props: props.get(line.key)! }));
        });
    }

    return { load: load };
}


// OSM tags for a topo stream
export function traceStreamTags(props: TraceLine['props']): Record<string, string> {
    const name = props.name ? String(props.name) : '';
    const tags: Record<string, string> = {
        waterway: props.kind === 'canal' ? 'canal' : /\bRiver\b/.test(name) ? 'river' : 'stream'
    };
    if (name) tags.name = name;
    return tags;
}


// OSM tags for an NSW track
export function traceTrackTags(props: TraceLine['props'] | null): Record<string, string> {
    const tags: Record<string, string> = { highway: props?.class === 'track' ? 'track' : 'path' };
    if (props?.name) tags.name = String(props.name);
    return tags;
}


const TOPO_SOURCE = 'bushwalkingmaps-topo';
let _topo: ReturnType<typeof rendererTraceTopo> | undefined;

// one source for the whole app, so its tiles are fetched once
export function traceTopoSource(context: { background(): { findSource(id: string): { template(): string } | undefined } }) {
    if (!_topo) {
        const source = context.background().findSource(TOPO_SOURCE);
        if (source) _topo = rendererTraceTopo(source.template());
    }
    return _topo;
}
