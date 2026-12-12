import { rendererTraceHeat, utilBlurGrid } from '../../../modules/renderer/trace_heat';
import { utilDensifyLine, type Pt } from '../../../modules/util/trace_lines';

describe('utilBlurGrid', () => {
    it('makes a flat, saturated band brightest along its middle', () => {
        const cols = 21;
        const values = new Float32Array(cols).map((_, c) => (c >= 6 && c <= 14 ? 1 : 0));
        const out = utilBlurGrid(values, cols, 1, 2);
        expect(out[10]).toBeGreaterThan(out[7]);
        expect(out[10]).toBeGreaterThan(out[13]);
    });
});


describe('rendererTraceHeat', () => {
    // every tile has a bright stripe down its middle column
    const load = () => {
        const size = 512;
        const data = new Uint8ClampedArray(size * size * 4);
        for (let y = 0; y < size; y++) {
            for (let x = 253; x <= 259; x++) data.set([255, 255, 255, 255], (y * size + x) * 4);
            for (let x = 0; x < size; x++) data[(y * size + x) * 4 + 3] = 255;
        }
        return Promise.resolve({ width: size, height: size, data: data });
    };
    // the stripe of the zoom 15 tile at 150.29, -33.76, and a rough trail 15 m west of it
    const n = Math.pow(2, 15);
    const tileX = Math.floor((150.29 + 180) / 360 * n);
    const stripe = (tileX + 256.5 / 512) / n * 360 - 180;
    const metre = 1 / (111320 * Math.cos(-33.76 * Math.PI / 180));
    const trail: Pt[] = [[stripe - 15 * metre, -33.7600], [stripe - 15 * metre, -33.7615]];

    it('moves a rough trail onto the brightest line beside it, keeping its ends', async () => {
        const path = await rendererTraceHeat('{zoom}/{x}/{y}', load).route(trail, { corridor: 30 });
        expect(path).not.toBeNull();
        expect(path![0]).toEqual(trail[0]);
        expect(path![path!.length - 1]).toEqual(trail[1]);
        const middle = utilDensifyLine(path!, 5).slice(10, -10);
        const off = middle.map(p => Math.abs(p[0] - stripe) / metre);
        expect(Math.max(...off)).toBeLessThan(3);
    });

    it('finds nothing without tiles', async () => {
        const path = await rendererTraceHeat('{zoom}/{x}/{y}', () => Promise.resolve(null)).route(trail, { corridor: 30 });
        expect(path).toBeNull();
    });
});
