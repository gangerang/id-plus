import { PMTiles, TileType, type Header } from 'pmtiles';
import type { VectorTile } from '@mapbox/vector-tile';
import { utilDecodeVectorTile, utilDrawVectorTile, type VectorStyle } from './vector_tile_image';

const _archives = new Map<string, PMTiles>();
const _vectorTiles = new Map<string, Promise<VectorTile | null>>();
const MAX_CACHED_VECTOR_TILES = 128;

const MIME_TYPES: Partial<Record<TileType, string>> = {
    [TileType.Png]: 'image/png',
    [TileType.Jpeg]: 'image/jpeg',
    [TileType.Webp]: 'image/webp',
    [TileType.Avif]: 'image/avif',
};


// `pmtiles://https://…` or any URL ending in `.pmtiles`
export function utilIsPMTiles(template: string | null | undefined): boolean {
    if (!template) return false;
    return /^pmtiles:\/\//i.test(template) || /\.pmtiles([?#]|$)/i.test(template);
}


// a Z/X/Y vector tile URL template, e.g. ending in `.mvt` or `.pbf`
export function utilIsVectorTileTemplate(template: string | null | undefined): boolean {
    if (!template) return false;
    return /\{z(oom)?\}/.test(template) && /\.(mvt|pbf)([?#]|$)/i.test(template);
}


export function utilPMTilesArchive(template: string): PMTiles {
    const url = template.replace(/^pmtiles:\/\//i, '');
    let archive = _archives.get(url);
    if (!archive) {
        archive = new PMTiles(url);
        _archives.set(url, archive);
    }
    return archive;
}


export function utilPMTilesHeader(template: string): Promise<Header> {
    return utilPMTilesArchive(template).getHeader();
}


export function utilPMTilesIsVector(header: Header): boolean {
    return header.tileType === TileType.Mvt;
}


function cachedVectorTile(key: string, load: () => Promise<VectorTile | null>) {
    let tile = _vectorTiles.get(key);
    if (!tile) {
        tile = load().catch(err => {
            _vectorTiles.delete(key);
            throw err;
        });
        _vectorTiles.set(key, tile);
        if (_vectorTiles.size > MAX_CACHED_VECTOR_TILES) {
            _vectorTiles.delete(_vectorTiles.keys().next().value!);
        }
    }
    return tile;
}


// Resolves to an object URL for a PMTiles tile, or null where the archive has no raster tile.
// Vector tiles are drawn as an image.
export async function utilPMTilesImageURL(
    template: string, z: number, x: number, y: number, style: VectorStyle, tileSize: number
): Promise<string | null> {
    const archive = utilPMTilesArchive(template);
    const header = await archive.getHeader();

    if (utilPMTilesIsVector(header)) {
        const fetchTile = (tz: number, tx: number, ty: number) => cachedVectorTile(
            template + '#' + tz + '/' + tx + '/' + ty,
            () => archive.getZxy(tz, tx, ty).then(r => (r && r.data) ? utilDecodeVectorTile(r.data) : null)
        );
        const blob = await utilDrawVectorTile(fetchTile, z, x, y, {
            minZoom: header.minZoom, maxZoom: header.maxZoom, tileSize: tileSize, style: style
        });
        return URL.createObjectURL(blob);
    }

    const response = await archive.getZxy(z, x, y);
    if (!response || !response.data) return null;

    const type = MIME_TYPES[header.tileType] || 'application/octet-stream';
    return URL.createObjectURL(new Blob([response.data], { type: type }));
}


// Resolves to an object URL for a Z/X/Y vector tile source, drawn as an image
export async function utilVectorTileImageURL(
    template: string, z: number, x: number, y: number,
    options: { style: VectorStyle, tileSize: number, minZoom: number, maxZoom: number, detailZoom?: number }
): Promise<string> {
    const fetchTile = (tz: number, tx: number, ty: number) => {
        const url = template
            .replace('{x}', String(tx))
            .replace('{y}', String(ty))
            .replace(/\{z(oom)?\}/, String(tz))
            .replace(/\{switch:([^}]+)\}/, (s, r) => {
                const subdomains = r.split(',');
                return subdomains[(tx + ty) % subdomains.length];
            });
        return cachedVectorTile(url, () => fetch(url).then(response => {
            if (response.status === 404 || response.status === 204) return null;
            if (!response.ok) throw new Error(response.status + ' ' + response.statusText);
            return response.arrayBuffer().then(data => data.byteLength ? utilDecodeVectorTile(data) : null);
        }));
    };
    const blob = await utilDrawVectorTile(fetchTile, z, x, y, options);
    return URL.createObjectURL(blob);
}
