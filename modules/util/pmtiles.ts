import { PMTiles, TileType, type Header } from 'pmtiles';
import { PbfReader } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';

const _archives = new Map<string, PMTiles>();
const _vectorTiles = new Map<string, Promise<VectorTile | null>>();
const MAX_CACHED_VECTOR_TILES = 64;
const VECTOR_TILE_PIXELS = 512;   // drawn at 2x for sharp lines on high density screens

const MIME_TYPES: Partial<Record<TileType, string>> = {
    [TileType.Png]: 'image/png',
    [TileType.Jpeg]: 'image/jpeg',
    [TileType.Webp]: 'image/webp',
    [TileType.Avif]: 'image/avif',
};

export const PMTILES_DEFAULT_COLOR = '#e6007e';


// `pmtiles://https://…` or any URL ending in `.pmtiles`
export function utilIsPMTiles(template: string | null | undefined): boolean {
    if (!template) return false;
    return /^pmtiles:\/\//i.test(template) || /\.pmtiles([?#]|$)/i.test(template);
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


// Resolves to an object URL for the tile, or null where the archive has no tile.
// Vector tiles are drawn as an image in `color`, from the max zoom ancestor above the archive's max zoom.
export async function utilPMTilesImageURL(
    template: string, z: number, x: number, y: number, color?: string
): Promise<string | null> {
    const archive = utilPMTilesArchive(template);
    const header = await archive.getHeader();

    if (utilPMTilesIsVector(header)) {
        const blob = await drawVectorTile(template, archive, header, z, x, y, color || PMTILES_DEFAULT_COLOR);
        return URL.createObjectURL(blob);
    }

    const response = await archive.getZxy(z, x, y);
    if (!response || !response.data) return null;

    const type = MIME_TYPES[header.tileType] || 'application/octet-stream';
    return URL.createObjectURL(new Blob([response.data], { type: type }));
}


function getVectorTile(template: string, archive: PMTiles, z: number, x: number, y: number) {
    const key = template + '#' + z + '/' + x + '/' + y;
    let tile = _vectorTiles.get(key);
    if (!tile) {
        tile = archive.getZxy(z, x, y)
            .then(response => (response && response.data) ? new VectorTile(new PbfReader(response.data)) : null)
            .catch(err => {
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


async function drawVectorTile(
    template: string, archive: PMTiles, header: Header, z: number, x: number, y: number, color: string
): Promise<Blob> {
    const size = VECTOR_TILE_PIXELS;
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext('2d')!;

    const dz = Math.max(0, z - header.maxZoom);
    const parentX = x >> dz;
    const parentY = y >> dz;
    const tile = z < header.minZoom ? null : await getVectorTile(template, archive, z - dz, parentX, parentY);

    if (tile) {
        const scale = Math.pow(2, dz);
        const offsetX = x - parentX * scale;
        const offsetY = y - parentY * scale;

        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        for (const layerID of Object.keys(tile.layers)) {
            const layer = tile.layers[layerID];
            for (let i = 0; i < layer.length; i++) {
                const feature = layer.feature(i);
                const k = size * scale / feature.extent;
                const px = (p: { x: number }) => p.x * k - offsetX * size;
                const py = (p: { y: number }) => p.y * k - offsetY * size;
                const rings = feature.loadGeometry();

                if (feature.type === 1) {
                    for (const ring of rings) {
                        for (const p of ring) {
                            ctx.beginPath();
                            ctx.arc(px(p), py(p), 7, 0, 2 * Math.PI);
                            ctx.globalAlpha = 0.8;
                            ctx.fill();
                        }
                    }
                    continue;
                }

                ctx.beginPath();
                for (const ring of rings) {
                    ring.forEach((p, j) => j ? ctx.lineTo(px(p), py(p)) : ctx.moveTo(px(p), py(p)));
                    if (feature.type === 3) ctx.closePath();
                }
                if (feature.type === 3) {
                    ctx.globalAlpha = 0.3;
                    ctx.fill('evenodd');
                    ctx.lineWidth = 2;
                } else {
                    ctx.lineWidth = 4;
                }
                ctx.globalAlpha = 0.9;
                ctx.stroke();
            }
        }
    }

    return canvas.convertToBlob({ type: 'image/png' });
}
