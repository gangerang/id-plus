import { PMTiles, TileType, type Header } from 'pmtiles';

const _archives = new Map<string, PMTiles>();


// `pmtiles://https://…` or any URL ending in `.pmtiles`
export function utilIsPMTiles(template: string | null | undefined): boolean {
    if (!template) return false;
    return /^pmtiles:\/\//i.test(template) || /\.pmtiles([?#]|$)/i.test(template);
}


// a Z/X/Y vector tile URL template, e.g. ending in `.mvt` or `.pbf`
// the URL of a whole MapLibre style, such as https://example.com/styles/topo/style.json
export function utilIsMapStyleURL(template: string | null | undefined): boolean {
    if (!template) return false;
    return /^https?:\/\//i.test(template) && !/\{/.test(template) && /\.json([?#]|$)/i.test(template);
}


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


// The ids of the layers in a vector PMTiles archive, from its metadata
export async function utilPMTilesVectorLayers(template: string): Promise<string[]> {
    const metadata = await utilPMTilesArchive(template).getMetadata() as { vector_layers?: { id: string }[] };
    return (metadata?.vector_layers || []).map(layer => layer.id);
}
