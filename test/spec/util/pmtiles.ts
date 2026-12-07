import { utilIsMapStyleURL, utilIsVectorTileTemplate } from '../../../modules/util/pmtiles';

describe('utilIsMapStyleURL', () => {
    it('recognises a style.json URL', () => {
        expect(utilIsMapStyleURL('https://tiles.example.com/styles/topo/style.json')).toBe(true);
        expect(utilIsMapStyleURL('https://tiles.example.com/styles/topo.json?key=1')).toBe(true);
    });

    it('rejects tile templates and other URLs', () => {
        expect(utilIsMapStyleURL('https://tiles.example.com/topo/{z}/{x}/{y}.mvt')).toBe(false);
        expect(utilIsMapStyleURL('https://tiles.example.com/{zoom}/{x}/{y}.json')).toBe(false);
        expect(utilIsMapStyleURL('pmtiles://https://example.com/a.pmtiles')).toBe(false);
        expect(utilIsMapStyleURL('')).toBe(false);
        expect(utilIsVectorTileTemplate('https://tiles.example.com/styles/topo/style.json')).toBe(false);
    });
});
