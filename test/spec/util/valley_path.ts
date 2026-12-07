import { utilValleyPath, type HeightGrid } from '../../../modules/util/valley_path';
import type { Pt } from '../../../modules/util/trace_lines';

// a 40 by 40 grid of 1 m cells, in cell coordinates, with a V-shaped valley running down column 10
function valley(height = (c: number) => Math.abs(c - 10)): HeightGrid {
    return {
        cols: 40,
        rows: 40,
        cell: 1,
        height: (c: number) => height(c),
        toCell: (p: Pt) => p,
        toLoc: (c: number, r: number) => [c, r]
    };
}

describe('utilValleyPath', () => {
    it('follows the valley floor beside a rough trail', () => {
        const path = utilValleyPath(valley(), [[13, 2], [14, 20], [13, 35]], { corridor: 8, endRadius: 5, floorRadius: 4 })!;
        expect(path[0]).toEqual([13, 2]);
        const middle = path.filter(p => p[1] > 8 && p[1] < 30);
        expect(middle.length).toBeGreaterThan(10);
        middle.forEach(p => expect(p[0]).toBe(10));
        expect(path[path.length - 1][0]).toBe(10);
    });

    it('ends exactly at the trail\'s end with no end radius', () => {
        const path = utilValleyPath(valley(), [[10, 2], [10, 30]], { corridor: 5, floorRadius: 4 })!;
        expect(path[path.length - 1]).toEqual([10, 30]);
    });

    it('stays within the corridor even when lower ground lies beyond it', () => {
        const path = utilValleyPath(valley(), [[25, 2], [25, 35]], { corridor: 4, endRadius: 3, floorRadius: 4 })!;
        path.forEach(p => expect(Math.abs(p[0] - 25)).toBeLessThanOrEqual(4));
    });

    it('follows the trail where the heights aren\'t known', () => {
        const path = utilValleyPath(valley(() => NaN), [[5, 5], [5, 30]], { corridor: 6, floorRadius: 4 })!;
        path.forEach(p => expect(p[0]).toBe(5));
    });
});
