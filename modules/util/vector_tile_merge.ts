import { PbfReader, PbfWriter } from 'pbf';
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';

// Builds a vector tile for a low zoom from detailed tiles at a higher zoom, for sources like the OpenStreetMap
// Shortbread tiles that only include tracks, paths and points of interest at their highest zoom.
// MapLibre only draws a tile's own zoom or overzooms it, so this lets it show that detail further out.

const EXTENT = 4096;

type Value = string | number | boolean;

interface OutFeature {
    type: number;
    properties: Record<string, Value>;
    rings: { x: number, y: number }[][];
}


export function utilDecodeVectorTile(data: ArrayBuffer | Uint8Array): VectorTile {
    return new VectorTile(new PbfReader(data));
}


// `parent` supplies every layer except `detailLayers`, which come from `children`: the tiles `levels` zooms below,
// listed with their offset within the parent
export function utilMergeVectorTiles(
    parent: VectorTile | null,
    children: { tile: VectorTile | null, dx: number, dy: number }[],
    levels: number,
    detailLayers: Set<string>
): Uint8Array {
    const n = Math.pow(2, levels);
    const layers = new Map<string, OutFeature[]>();
    const add = (name: string, feature: OutFeature) => {
        let list = layers.get(name);
        if (!list) layers.set(name, list = []);
        list.push(feature);
    };

    if (parent) {
        for (const name of Object.keys(parent.layers)) {
            if (detailLayers.has(name)) continue;
            const layer = parent.layers[name];
            for (let i = 0; i < layer.length; i++) {
                const feature = layer.feature(i);
                add(name, scaled(feature, 0, 0, 1));
            }
        }
    }

    // points in a tile's buffer turn up in its neighbour too
    const seenPoints = new Set<string>();
    for (const { tile, dx, dy } of children) {
        if (!tile) continue;
        for (const name of Object.keys(tile.layers)) {
            if (!detailLayers.has(name)) continue;
            const layer = tile.layers[name];
            for (let i = 0; i < layer.length; i++) {
                const feature = scaled(layer.feature(i), dx, dy, n);
                if (feature.type === 1) {
                    const p = feature.rings[0]?.[0];
                    const key = `${name}/${p?.x}/${p?.y}/${feature.properties.name ?? ''}`;
                    if (seenPoints.has(key)) continue;
                    seenPoints.add(key);
                }
                if (feature.rings.length) add(name, feature);
            }
        }
    }

    return encode(layers);
}


// a feature in parent tile coordinates
function scaled(feature: VectorTileFeature, dx: number, dy: number, n: number): OutFeature {
    const k = EXTENT / (feature.extent * n);
    const rings: { x: number, y: number }[][] = [];
    for (const ring of feature.loadGeometry()) {
        const out: { x: number, y: number }[] = [];
        for (const p of ring) {
            const q = { x: Math.round((dx * feature.extent + p.x) * k), y: Math.round((dy * feature.extent + p.y) * k) };
            const last = out[out.length - 1];
            if (!last || last.x !== q.x || last.y !== q.y || feature.type === 1) out.push(q);
        }
        if (feature.type === 3) {
            const first = out[0];
            const last = out[out.length - 1];
            if (out.length > 1 && first.x === last.x && first.y === last.y) out.pop();
            if (out.length < 3) continue;
        } else if (feature.type === 2 && out.length < 2) {
            continue;
        }
        rings.push(out);
    }
    return { type: feature.type, properties: feature.properties as Record<string, Value>, rings: rings };
}


function zigzag(n: number) {
    return (n << 1) ^ (n >> 31);
}


function geometry(feature: OutFeature): number[] {
    const out: number[] = [];
    let x = 0;
    let y = 0;
    const point = (p: { x: number, y: number }) => {
        out.push(zigzag(p.x - x), zigzag(p.y - y));
        x = p.x;
        y = p.y;
    };
    if (feature.type === 1) {
        const points = feature.rings.flat();
        out.push(1 | (points.length << 3));
        points.forEach(point);
        return out;
    }
    for (const ring of feature.rings) {
        out.push(1 | (1 << 3));
        point(ring[0]);
        out.push(2 | ((ring.length - 1) << 3));
        ring.slice(1).forEach(point);
        if (feature.type === 3) out.push(7 | (1 << 3));
    }
    return out;
}


function encode(layers: Map<string, OutFeature[]>): Uint8Array {
    const pbf = new PbfWriter();
    for (const [name, features] of layers) {
        pbf.writeMessage(3, writeLayer, { name: name, features: features });
    }
    return pbf.finish();
}


function writeLayer(layer: { name: string, features: OutFeature[] }, pbf: PbfWriter) {
    const keys = new Map<string, number>();
    const values = new Map<string, { index: number, value: Value }>();
    const index = <T>(map: Map<string, T>, key: string, make: (i: number) => T) => {
        let v = map.get(key);
        if (v === undefined) map.set(key, v = make(map.size));
        return v;
    };

    pbf.writeVarintField(15, 2);
    pbf.writeStringField(1, layer.name);
    for (const feature of layer.features) {
        const tags: number[] = [];
        for (const [key, value] of Object.entries(feature.properties)) {
            if (value === null || value === undefined) continue;
            tags.push(index(keys, key, i => i));
            tags.push(index(values, typeof value + ':' + String(value), i => ({ index: i, value: value })).index);
        }
        pbf.writeMessage(2, (f: OutFeature, p: PbfWriter) => {
            p.writePackedVarint(2, tags);
            p.writeVarintField(3, f.type);
            p.writePackedVarint(4, geometry(f));
        }, feature);
    }
    for (const key of keys.keys()) pbf.writeStringField(3, key);
    for (const { value } of values.values()) {
        pbf.writeMessage(4, (v: Value, p: PbfWriter) => {
            if (typeof v === 'string') p.writeStringField(1, v);
            else if (typeof v === 'boolean') p.writeBooleanField(7, v);
            else if (Number.isInteger(v)) p.writeSVarintField(6, v);
            else p.writeDoubleField(3, v);
        }, value);
    }
    pbf.writeVarintField(5, EXTENT);
}
