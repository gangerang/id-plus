import { PbfWriter } from 'pbf';
import { utilDecodeVectorTile, utilMergeVectorTiles } from '../../../modules/util/vector_tile_merge';
import { mapLibreTiles } from '../../../modules/renderer/maplibre_styles';

// a one layer tile with one feature, in tile coordinates of extent 4096
function tile(layerName: string, type: number, points: [number, number][], name: string) {
    const pbf = new PbfWriter();
    pbf.writeMessage(3, (_: unknown, p: PbfWriter) => {
        p.writeVarintField(15, 2);
        p.writeStringField(1, layerName);
        p.writeMessage(2, (__: unknown, f: PbfWriter) => {
            f.writePackedVarint(2, [0, 0]);
            f.writeVarintField(3, type);
            const geometry: number[] = [];
            let x = 0;
            let y = 0;
            const zz = (n: number) => (n << 1) ^ (n >> 31);
            geometry.push(1 | (1 << 3), zz(points[0][0] - x), zz(points[0][1] - y));
            [x, y] = points[0];
            if (points.length > 1) {
                geometry.push(2 | ((points.length - 1) << 3));
                for (const [px, py] of points.slice(1)) {
                    geometry.push(zz(px - x), zz(py - y));
                    x = px;
                    y = py;
                }
            }
            f.writePackedVarint(4, geometry);
        }, null);
        p.writeStringField(3, 'name');
        p.writeMessage(4, (v: string, w: PbfWriter) => w.writeStringField(1, v), name);
        p.writeVarintField(5, 4096);
    }, null);
    return utilDecodeVectorTile(pbf.finish());
}


describe('utilMergeVectorTiles', () => {
    it('keeps parent layers and builds detail layers from the children, in parent coordinates', () => {
        const parent = tile('water_polygons', 3, [[0, 0], [4096, 0], [4096, 4096], [0, 4096], [0, 0]], 'Lake');
        const child = tile('streets', 2, [[0, 0], [4096, 2048]], 'Fire Trail');
        const merged = utilDecodeVectorTile(utilMergeVectorTiles(
            parent, [{ tile: child, dx: 1, dy: 0 }], 1, new Set(['streets'])
        ));

        expect(Object.keys(merged.layers).sort()).toEqual(['streets', 'water_polygons']);
        const street = merged.layers.streets.feature(0);
        expect(street.properties.name).toBe('Fire Trail');
        expect(street.loadGeometry()[0].map(p => [p.x, p.y])).toEqual([[2048, 0], [4096, 1024]]);
        expect(merged.layers.water_polygons.feature(0).properties.name).toBe('Lake');
    });

    it('leaves out the detail layers of the parent and repeated points', () => {
        const parent = tile('pois', 1, [[100, 100]], 'Low zoom lookout');
        const a = tile('pois', 1, [[4096, 0]], 'Lookout');
        const b = tile('pois', 1, [[0, 0]], 'Lookout');
        const merged = utilDecodeVectorTile(utilMergeVectorTiles(
            parent, [{ tile: a, dx: 0, dy: 0 }, { tile: b, dx: 1, dy: 0 }], 1, new Set(['pois'])
        ));
        expect(merged.layers.pois.length).toBe(1);
        expect(merged.layers.pois.feature(0).properties.name).toBe('Lookout');
    });
});


describe('mapLibreTiles', () => {
    it('converts iD tile templates', () => {
        expect(mapLibreTiles('https://a/{zoom}/{x}/{y}.mvt')).toEqual({ tiles: ['https://a/{z}/{x}/{y}.mvt'], scheme: 'xyz' });
        expect(mapLibreTiles('https://a/{z}/{x}/{-y}.png').scheme).toBe('tms');
        expect(mapLibreTiles('https://{switch:a,b}.t/{z}/{x}/{y}.png').tiles).toEqual(['https://a.t/{z}/{x}/{y}.png', 'https://b.t/{z}/{x}/{y}.png']);
    });
});
