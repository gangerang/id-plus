import type { Action } from '../core/history';
import type { EntityId, OsmEntity } from '../osm';
import { deepEqual } from 'fast-equals';

import { actionRevert } from './revert';


// Puts features back as they were before this session's edits: a created feature is removed, a deleted one is
// restored, and a modified one gets its old tags, members and geometry back. A way's changed nodes go back with
// it unless another edited way keeps using them, as where a new stream joins a river that stays edited. A way whose
// only change was a node joining it to a discarded way goes back as well
export function actionDiscardChanges(ids: EntityId[]): Action {
    return function(graph) {
        const base = graph.base().entities;
        const discarding = new Set(ids);
        const nodes = new Set<EntityId>();

        for (const id of ids) {
            const head = graph.hasEntity(id) as OsmEntity & { nodes?: EntityId[] } | undefined;
            const old = base[id] as OsmEntity & { nodes?: EntityId[] } | undefined;
            for (const way of [head, old]) {
                if (way?.type === 'way') way.nodes!.forEach(n => nodes.add(n));
            }
        }

        for (const id of ids) {
            if (graph.hasEntity(id) !== base[id]) graph = actionRevert(id)(graph);
        }

        // a way that was only edited to join a discarded way goes back too, without the joining node
        for (const id of nodes) {
            const node = graph.hasEntity(id);
            if (!node || base[id] || node.hasInterestingTags()) continue;
            for (const way of graph.parentWays(node)) {
                const old = base[way.id] as OsmEntity & { nodes: EntityId[] } | undefined;
                if (discarding.has(way.id) || !old) continue;
                const without = way.nodes.filter(n => n !== id);
                if (deepEqual(without, old.nodes) && deepEqual(way.tags, old.tags)) {
                    discarding.add(way.id);
                    graph = actionRevert(way.id)(graph);
                }
            }
        }

        for (const id of nodes) {
            const node = graph.hasEntity(id);
            if (node === base[id]) continue;
            // a node another edited way keeps using stays as it is
            const parents = node ? graph.parentWays(node) : [];
            if (parents.some(way => !discarding.has(way.id) && way !== base[way.id])) continue;
            // a created node with tags of its own is a feature of its own
            if (node && !base[id] && node.hasInterestingTags()) continue;
            graph = actionRevert(id)(graph);
        }

        return graph;
    };
}
