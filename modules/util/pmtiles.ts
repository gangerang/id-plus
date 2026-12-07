import { PMTiles, TileType, type Header } from 'pmtiles';

const _archives = new Map<string, PMTiles>();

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


// Resolves to an object URL for the raster tile, or null where the archive has no tile
export async function utilPMTilesImageURL(template: string, z: number, x: number, y: number): Promise<string | null> {
    const archive = utilPMTilesArchive(template);
    const header = await archive.getHeader();
    const response = await archive.getZxy(z, x, y);
    if (!response || !response.data) return null;

    const type = MIME_TYPES[header.tileType] || 'application/octet-stream';
    return URL.createObjectURL(new Blob([response.data], { type: type }));
}
