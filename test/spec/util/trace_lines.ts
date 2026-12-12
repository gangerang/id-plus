import {
    utilClipLine, utilDensifyLine, utilFollowLines, utilLineLength, utilMeasureOnLine, utilNearestOnLine,
    utilSimplifyLine, utilSliceLine, utilSmoothLine, utilSplitLines, utilStitchLines, utilTidyLine, utilTrimBeside, utilUncoveredRun,
    type Pt
} from '../../../modules/util/trace_lines';
import { traceStreamTags } from '../../../modules/renderer/trace_topo';

describe('utilClipLine', () => {
    it('keeps a line inside the box as it is', () => {
        expect(utilClipLine([[1, 1], [5, 5]], 0, 10)).toEqual([[[1, 1], [5, 5]]]);
    });

    it('cuts a line where it leaves and re-enters the box', () => {
        const parts = utilClipLine([[5, 5], [15, 5], [15, 8], [5, 8]], 0, 10);
        expect(parts).toEqual([[[5, 5], [10, 5]], [[10, 8], [5, 8]]]);
    });

    it('drops a line wholly outside', () => {
        expect(utilClipLine([[-5, -5], [-1, -1]], 0, 10)).toEqual([]);
    });
});

describe('utilSplitLines', () => {
    const higher = (line: { order: number }, other: { order: number }) => other.order > line.order;

    it('splits two headwaters joined through the start of the stream they form', () => {
        const u = { order: 1, coords: [[0, 10], [5, 5], [10, 10]] as Pt[] };
        const stem = { order: 2, coords: [[5, 5], [5, 0]] as Pt[] };
        const out = utilSplitLines([u, stem], higher);
        expect(out.map(l => l.coords)).toEqual([[[0, 10], [5, 5]], [[5, 5], [10, 10]], [[5, 5], [5, 0]]]);
    });

    it('leaves a stream whole where a tributary joins it', () => {
        const main = { order: 2, coords: [[0, 0], [5, 0], [10, 0]] as Pt[] };
        const tributary = { order: 1, coords: [[5, 5], [5, 0]] as Pt[] };
        expect(utilSplitLines([main, tributary], higher)).toEqual([main, tributary]);
    });
});

describe('utilStitchLines', () => {
    const onEdge = (p: Pt) => p[0] === 10;

    it('joins pieces with the same key that meet at an edge', () => {
        const out = utilStitchLines([
            { key: 'a', coords: [[10, 5], [15, 6]] },
            { key: 'a', coords: [[5, 4], [10, 5]] }
        ], onEdge);
        expect(out).toEqual([{ key: 'a', coords: [[5, 4], [10, 5], [15, 6]] }]);
    });

    it('turns a piece round to join it', () => {
        const out = utilStitchLines([
            { key: 'a', coords: [[5, 4], [10, 5]] },
            { key: 'a', coords: [[15, 6], [10, 5]] }
        ], onEdge);
        expect(out).toEqual([{ key: 'a', coords: [[5, 4], [10, 5], [15, 6]] }]);
    });

    it('leaves apart pieces with other keys, or meeting away from an edge', () => {
        expect(utilStitchLines([
            { key: 'a', coords: [[5, 4], [10, 5]] },
            { key: 'b', coords: [[10, 5], [15, 6]] }
        ], onEdge)).toHaveLength(2);
        expect(utilStitchLines([
            { key: 'a', coords: [[5, 4], [8, 5]] },
            { key: 'a', coords: [[8, 5], [9, 6]] }
        ], onEdge)).toHaveLength(2);
    });
});

describe('utilSimplifyLine', () => {
    it('drops vertices closer to the line than the tolerance', () => {
        // about 0.1 m off the straight line
        const line: Pt[] = [[150, -33], [150.001, -33.000001], [150.002, -33]];
        expect(utilSimplifyLine(line, 1)).toEqual([[150, -33], [150.002, -33]]);
        expect(utilSimplifyLine(line, 0.01)).toHaveLength(3);
    });
});

describe('utilSmoothLine', () => {
    it('cuts each corner and keeps the ends', () => {
        const out = utilSmoothLine([[0, 0], [4, 0], [4, 4]], 1);
        expect(out).toEqual([[0, 0], [3, 0], [4, 1], [4, 4]]);
    });

    it('cuts no further than maxCut metres from a corner', () => {
        const out = utilSmoothLine([[150, -33], [150.01, -33], [150.01, -33.01]], 1, 5);
        expect(utilLineLength([out[1], [150.01, -33]])).toBeCloseTo(5, 1);
    });

    it('leaves a straight two-point line alone', () => {
        expect(utilSmoothLine([[0, 0], [1, 1]])).toEqual([[0, 0], [1, 1]]);
    });
});

describe('utilTidyLine', () => {
    it('drops a zig-zag finer than the line\'s accuracy and keeps the ends', () => {
        // about 100 m east, wobbling about 1 m either side
        const line: Pt[] = [];
        for (let i = 0; i <= 20; i++) line.push([150 + i * 0.00005, -33 + (i % 2 ? 0.00001 : -0.00001)]);
        const out = utilTidyLine(line);
        expect(out.length).toBeLessThan(5);
        expect(out[0]).toEqual(line[0]);
        expect(out[out.length - 1]).toEqual(line[line.length - 1]);
    });

    it('keeps a real bend, rounded', () => {
        const out = utilTidyLine([[150, -33], [150.001, -33], [150.001, -33.001]]);
        expect(out.length).toBeGreaterThan(3);
        const corner = utilNearestOnLine(out, [150.001, -33])!;
        expect(corner.distance).toBeGreaterThan(1);
        expect(corner.distance).toBeLessThan(6);
    });
});

describe('utilDensifyLine and utilLineLength', () => {
    it('adds vertices so no segment is longer than the step', () => {
        const line: Pt[] = [[150, -33], [150.001, -33]];
        const length = utilLineLength(line);
        expect(length).toBeGreaterThan(90);
        expect(length).toBeLessThan(95);
        const dense = utilDensifyLine(line, 10);
        expect(dense).toHaveLength(11);
        expect(dense[10]).toEqual([150.001, -33]);
    });
});

describe('utilNearestOnLine', () => {
    it('finds the closest point and its distance in metres', () => {
        const near = utilNearestOnLine([[150, -33], [150.002, -33]], [150.001, -33.0001])!;
        expect(near.index).toBe(0);
        expect(near.t).toBeCloseTo(0.5);
        expect(near.distance).toBeCloseTo(11.1, 0);
    });
});

describe('utilUncoveredRun', () => {
    it('finds the unmapped run around a vertex', () => {
        expect(utilUncoveredRun([true, false, false, true, false], 2)).toEqual({ start: 1, end: 2 });
        expect(utilUncoveredRun([false, false], 0)).toEqual({ start: 0, end: 1 });
        expect(utilUncoveredRun([true, false], 0)).toBeNull();
    });
});

describe('utilMeasureOnLine and utilSliceLine', () => {
    const line: Pt[] = [[150, -33], [150.001, -33], [150.002, -33]];

    it('measures how far along the line a point is', () => {
        const m = utilMeasureOnLine(line, [150.0015, -33.0001])!;
        expect(m.measure / utilLineLength(line)).toBeCloseTo(0.75);
        expect(m.loc[0]).toBeCloseTo(150.0015);
    });

    it('cuts out the part between two measures', () => {
        const length = utilLineLength(line);
        const part = utilSliceLine(line, length / 4, length * 3 / 4);
        expect(part).toHaveLength(3);
        expect(part[0][0]).toBeCloseTo(150.0005);
        expect(part[1]).toEqual([150.001, -33]);
        expect(part[2][0]).toBeCloseTo(150.0015);
    });
});

describe('utilFollowLines', () => {
    // an OSM way about 33 m north of the topo line, about 930 m long
    const way: Pt[] = [[150, -32.9997], [150.005, -32.9997], [150.01, -32.9997]];

    it('joins the lines along the way in its direction and cuts them at its ends', () => {
        const lines: Pt[][] = [
            [[150.011, -33], [150.004, -33]],
            [[149.999, -33], [150.004, -33]],
            [[150.005, -33.01], [150.006, -33.02]]   // a tributary well away
        ];
        const { path, start, end } = utilFollowLines(lines, way, 50)!;
        expect(path[0][0]).toBeCloseTo(150, 5);
        expect(path[path.length - 1][0]).toBeCloseTo(150.01, 5);
        expect(path.every(p => p[1] === -33)).toBe(true);
        for (let i = 1; i < path.length; i++) expect(path[i][0]).toBeGreaterThanOrEqual(path[i - 1][0]);
        expect(start).toBe(0);
        expect(end).toBeCloseTo(utilLineLength(way), 0);
    });

    it('matches a long line that OSM only has part of', () => {
        const { path } = utilFollowLines([[[149.99, -33], [150.03, -33]]], way, 50)!;
        expect(path[0][0]).toBeCloseTo(150, 5);
        expect(path[path.length - 1][0]).toBeCloseTo(150.01, 5);
    });

    it('follows only the stretch of the way the lines run beside', () => {
        const { path, start, end } = utilFollowLines([[[149.999, -33], [150.004, -33]]], way, 50)!;
        expect(start).toBe(0);
        expect(end).toBeGreaterThan(utilLineLength([[150, -33], [150.004, -33]]) - 5);
        expect(end).toBeLessThan(utilLineLength([[150, -33], [150.0046, -33]]));
        expect(path[0][0]).toBeCloseTo(150, 5);
        expect(path[path.length - 1][0]).toBeCloseTo(150.004, 5);
    });

    it('gives up when the lines are too far from the way', () => {
        expect(utilFollowLines([[[149.999, -33], [150.011, -33]]], way, 20)).toBeNull();
    });
});

describe('traceStreamTags', () => {
    it('tags streams, rivers and canals, and leaves intermittent to the mapper', () => {
        expect(traceStreamTags({ kind: 'stream', name: 'Govetts Creek', perennial: true }))
            .toEqual({ waterway: 'stream', name: 'Govetts Creek' });
        expect(traceStreamTags({ kind: 'stream', name: 'Coxs River', perennial: true }))
            .toEqual({ waterway: 'river', name: 'Coxs River' });
        expect(traceStreamTags({ kind: 'stream', perennial: false })).toEqual({ waterway: 'stream' });
        expect(traceStreamTags({ kind: 'canal' })).toEqual({ waterway: 'canal' });
    });
});


describe('utilTrimBeside', () => {
    // about 0.00001° is a metre here
    const m = (x: number, y: number): Pt => [x / 100000, y / 100000];
    // a creek running east along y = 0
    const creek = [m(0, 0), m(300, 0)];

    it('ends a stream where it comes alongside the one it joins', () => {
        // comes down from the north, runs 5 m beside the creek for 100 m, then meets it
        const stream = [m(0, 100), m(50, 5), m(150, 5), m(160, 0)];
        const out = utilTrimBeside(stream, creek, 15, 30);
        const end = out[out.length - 1];
        expect(end[1]).toBeCloseTo(0, 9);
        // it comes within 15 m at about x = 45, and meets the creek about 15 m on
        expect(end[0] * 100000).toBeGreaterThan(55);
        expect(end[0] * 100000).toBeLessThan(65);
    });

    it('leaves a stream that meets at an angle alone', () => {
        const stream = [m(0, 100), m(100, 0)];
        expect(utilTrimBeside(stream, creek, 15, 30)).toBe(stream);
    });
});
