import { alignTarget } from '../../../modules/operations/align_topo';

describe('alignTarget', function() {
    // a path n1-n2-n3-n4, with a road w2 crossing it at n2
    var nodes = [1, 2, 3, 4].map(i => new iD.osmNode({ id: 'n' + i, loc: [i, 0] }));
    var n5 = new iD.osmNode({ id: 'n5', loc: [2, 1] });
    var path = new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2', 'n3', 'n4'], tags: { highway: 'path' } });
    var road = new iD.osmWay({ id: 'w2', nodes: ['n2', 'n5'], tags: { highway: 'residential' } });
    var stream = new iD.osmWay({ id: 'w3', nodes: ['n5', 'n4'], tags: { waterway: 'stream' } });
    var graph = new iD.coreGraph(nodes.concat([n5, path, road, stream]));

    it('takes a whole track or stream', function() {
        expect(alignTarget(graph, ['w1'])).toEqual({ way: path, kind: 'track', from: 0, to: 3 });
        expect(alignTarget(graph, ['w3'])).toEqual({ way: stream, kind: 'stream', from: 0, to: 1 });
    });

    it('takes the stretch between two vertices, in the way\'s order', function() {
        expect(alignTarget(graph, ['w1', 'n4', 'n2'])).toEqual({ way: path, kind: 'track', from: 1, to: 3 });
        expect(alignTarget(graph, ['n3', 'n1'])).toEqual({ way: path, kind: 'track', from: 0, to: 2 });
    });

    it('finds the way two vertices share, skipping ways that can\'t be aligned', function() {
        expect(alignTarget(graph, ['n2', 'n4'])).toEqual({ way: path, kind: 'track', from: 1, to: 3 });
    });

    it('refuses anything else', function() {
        expect(alignTarget(graph, ['w2'])).toBeNull();
        expect(alignTarget(graph, ['n2'])).toBeNull();
        expect(alignTarget(graph, ['w1', 'n2'])).toBeNull();
        expect(alignTarget(graph, ['w1', 'n2', 'n2'])).toBeNull();
        expect(alignTarget(graph, ['w1', 'n2', 'n5'])).toBeNull();
        expect(alignTarget(graph, ['w1', 'w3'])).toBeNull();
    });
});
