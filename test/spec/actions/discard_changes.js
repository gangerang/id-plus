describe('iD.actionDiscardChanges', function() {
    // a river n1-n2-n3 in the base graph
    var n1 = new iD.osmNode({ id: 'n1', loc: [0, 0] });
    var n2 = new iD.osmNode({ id: 'n2', loc: [1, 0] });
    var n3 = new iD.osmNode({ id: 'n3', loc: [2, 0] });
    var river = new iD.osmWay({ id: 'w1', nodes: ['n1', 'n2', 'n3'], tags: { waterway: 'river' } });
    var base = function() { return new iD.coreGraph([n1, n2, n3, river]); };

    it('removes a created way and its new nodes', function() {
        var a = new iD.osmNode({ id: 'n-1', loc: [0, 1] });
        var b = new iD.osmNode({ id: 'n-2', loc: [0, 2] });
        var stream = new iD.osmWay({ id: 'w-1', nodes: ['n-1', 'n-2'], tags: { waterway: 'stream' } });
        var graph = base().replace(a).replace(b).replace(stream);

        graph = iD.actionDiscardChanges(['w-1'])(graph);
        expect(graph.hasEntity('w-1')).toBeUndefined();
        expect(graph.hasEntity('n-1')).toBeUndefined();
        expect(graph.hasEntity('n-2')).toBeUndefined();
    });

    it('keeps the junction a created way shares with an edited way that stays', function() {
        var junction = new iD.osmNode({ id: 'n-1', loc: [1.5, 0] });
        var end = new iD.osmNode({ id: 'n-2', loc: [1.5, 1] });
        var stream = new iD.osmWay({ id: 'w-1', nodes: ['n-1', 'n-2'], tags: { waterway: 'stream' } });
        var graph = base().replace(junction).replace(end).replace(stream)
            .replace(river.addNode('n-1', 2).update({ tags: { waterway: 'river', name: 'Coxs River' } }));

        graph = iD.actionDiscardChanges(['w-1'])(graph);
        expect(graph.hasEntity('w-1')).toBeUndefined();
        expect(graph.hasEntity('n-2')).toBeUndefined();
        expect(graph.entity('w1').nodes).toEqual(['n1', 'n2', 'n-1', 'n3']);
        expect(graph.hasEntity('n-1')).toBe(junction);
    });

    it('puts back a way that was only edited to join a discarded way', function() {
        var junction = new iD.osmNode({ id: 'n-1', loc: [1.5, 0] });
        var end = new iD.osmNode({ id: 'n-2', loc: [1.5, 1] });
        var stream = new iD.osmWay({ id: 'w-1', nodes: ['n-1', 'n-2'], tags: { waterway: 'stream' } });
        var graph = base().replace(junction).replace(end).replace(stream)
            .replace(river.addNode('n-1', 2));

        graph = iD.actionDiscardChanges(['w-1'])(graph);
        expect(graph.entity('w1')).toBe(river);
        expect(graph.hasEntity('n-1')).toBeUndefined();
        expect(graph.hasEntity('n-2')).toBeUndefined();
    });

    it('puts back a modified way\'s tags and moved nodes', function() {
        var graph = base()
            .replace(river.update({ tags: { waterway: 'river', name: 'Coxs River' } }))
            .replace(n2.move([1, 1]));

        graph = iD.actionDiscardChanges(['w1'])(graph);
        expect(graph.entity('w1')).toBe(river);
        expect(graph.entity('n2')).toBe(n2);
    });

    it('restores a deleted way and its nodes', function() {
        var graph = iD.actionDeleteWay('w1')(base());
        expect(graph.hasEntity('n2')).toBeUndefined();

        graph = iD.actionDiscardChanges(['w1'])(graph);
        expect(graph.entity('w1')).toBe(river);
        expect(graph.entity('n1')).toBe(n1);
        expect(graph.entity('n2')).toBe(n2);
        expect(graph.entity('n3')).toBe(n3);
    });

    it('discards a feature with tags placed on a created way, leaving it as a point', function() {
        var fall = new iD.osmNode({ id: 'n-1', loc: [0, 1], tags: { waterway: 'waterfall' } });
        var b = new iD.osmNode({ id: 'n-2', loc: [0, 2] });
        var stream = new iD.osmWay({ id: 'w-1', nodes: ['n-1', 'n-2'], tags: { waterway: 'stream' } });
        var graph = base().replace(fall).replace(b).replace(stream);

        graph = iD.actionDiscardChanges(['w-1'])(graph);
        expect(graph.hasEntity('n-1')).toBe(fall);
        expect(graph.hasEntity('n-2')).toBeUndefined();
    });
});
