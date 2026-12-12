import { t } from '../core/localizer';
import { behaviorOperation } from '../behavior/operation';
import { geoExtent } from '../geo';
import { osmNode } from '../osm';
import { traceElevationSource } from '../renderer/trace_elevation';
import { traceTopoSource } from '../renderer/trace_topo';
import {
    utilFollowLines, utilLineLength, utilMeasureOnLine, utilSliceLine, utilTidyLine
} from '../util/trace_lines';

const ELEVATION_LABEL = 'Bushwalking Maps elevation';
const KINDS = {
    stream: {
        icon: '#iD-waterway-stream',
        label: 'NSW Spatial Services Hydro Line',
        // how far the topo line may be from the OSM one: further when the names agree
        withinNamed: 75,
        within: 40
    },
    track: {
        icon: '#temaki-pedestrian',
        label: 'NSW Spatial Services Road Segment',
        withinNamed: 50,
        within: 30
    }
};
const TRACK_HIGHWAYS = new Set(['track', 'path', 'footway', 'bridleway', 'cycleway']);
// no new vertex this close to a kept one
const GAP_M = 2;
// kept nodes that land on the same point are spread this far apart along the path
const SPREAD_M = 1;
// how far the valley floor may be from a waterway with no topo stream beside it
const VALLEY_CORRIDOR_M = 35;
const MAX_TERRAIN_M = 3000;


// Moves the stretch of a way from `start` to `end` metres along it onto `path`. Nodes outside the stretch stay as
// they are. Inside it, the way's ends and every node that matters elsewhere (tagged, shared with another way, in a
// relation) stay, moved onto the path; the rest are replaced by the path's own vertices. Null when the kept nodes
// don't follow the path in order.
export function alignWayAction(graph, way, follow) {
    const { path, start, end } = follow;
    const nodes = graph.childNodes(way);
    const last = nodes.length - 1;
    const total = utilLineLength(path);

    let along = 0;
    const measures = nodes.map((n, i) => {
        if (i) along += utilLineLength([nodes[i - 1].loc, n.loc]);
        return along;
    });
    const inside = measures.map(m => m >= start - 0.5 && m <= end + 0.5);
    let first = inside.indexOf(true);
    let final = inside.lastIndexOf(true);
    if (first === -1) {
        // the whole stretch lies between two nodes: the path goes in between them
        first = measures.findIndex(m => m > end);
        if (first <= 0) return null;
        final = first - 1;
    }

    const keep = nodes.map((n, i) => i === 0 || i === last || n.hasInterestingTags() ||
        graph.parentWays(n).length > 1 || graph.parentRelations(n).length > 0);

    // where the stretch starts and ends between two nodes, a new node joins the untouched part to the path
    const kept = [];
    if (first > 0) kept.push({ node: new osmNode(), measure: 0, loc: path[0], isNew: true });
    for (let i = first; i <= final; i++) {
        if (!keep[i]) continue;
        if (i === 0) {
            kept.push({ node: nodes[i], measure: 0, loc: path[0] });
        } else if (i === last) {
            kept.push({ node: nodes[i], measure: total, loc: path[path.length - 1] });
        } else {
            const m = utilMeasureOnLine(path, nodes[i].loc);
            kept.push({ node: nodes[i], measure: m.measure, loc: m.loc });
        }
    }
    if (final < last) kept.push({ node: new osmNode(), measure: total, loc: path[path.length - 1], isNew: true });

    for (let j = 1; j < kept.length; j++) {
        if (kept[j].measure < kept[j - 1].measure) return null;
        if (kept[j].measure < kept[j - 1].measure + SPREAD_M && j < kept.length - 1) {
            const measure = Math.min(kept[j - 1].measure + SPREAD_M, total);
            kept[j] = { ...kept[j], measure: measure, loc: utilSliceLine(path, measure, total)[0] };
        }
    }

    let at = 0;
    const vertices = path.map((p, i) => {
        if (i) at += utilLineLength([path[i - 1], p]);
        return { loc: p, measure: at };
    });

    const ids = nodes.slice(0, first).map(n => n.id);
    const added = [];
    kept.forEach((k, j) => {
        ids.push(k.node.id);
        if (k.isNew) added.push(k.node.move(k.loc));
        const next = kept[j + 1];
        if (!next) return;
        for (const v of vertices) {
            if (v.measure > k.measure + GAP_M && v.measure < next.measure - GAP_M) {
                const node = new osmNode({ loc: v.loc });
                added.push(node);
                ids.push(node.id);
            }
        }
    });
    nodes.slice(final + 1).forEach(n => ids.push(n.id));

    return function(graph) {
        kept.forEach(k => {
            if (!k.isNew) graph = graph.replace(graph.entity(k.node.id).move(k.loc));
        });
        added.forEach(node => { graph = graph.replace(node); });
        graph = graph.replace(graph.entity(way.id).update({ nodes: ids }));
        nodes.forEach(n => {
            if (ids.includes(n.id)) return;
            const node = graph.hasEntity(n.id);
            if (node && !graph.parentWays(node).length) graph = graph.remove(node);
        });
        return graph;
    };
}


export function wayKind(entity) {
    if (entity?.type !== 'way' || entity.isClosed()) return null;
    if (entity.tags.waterway) return 'stream';
    if (TRACK_HIGHWAYS.has(entity.tags.highway)) return 'track';
    return null;
}


// What the selection asks to align: a stream or track on its own, or the stretch of one between two of its vertices
// (selected with or without the way). The stretch runs from node index `from` to `to`. `kindOf` says which ways can
// be aligned, and as what.
export function alignTarget(graph, selectedIDs, kindOf = wayKind) {
    const entities = selectedIDs.map(id => graph.hasEntity(id));
    if (entities.some(e => !e)) return null;
    const ways = entities.filter(e => e.type === 'way');
    const nodes = entities.filter(e => e.type === 'node');
    if (ways.length > 1 || nodes.length !== 0 && nodes.length !== 2 || ways.length + nodes.length !== entities.length) return null;

    if (!nodes.length) {
        const kind = kindOf(ways[0]);
        return kind ? { way: ways[0], kind: kind, from: 0, to: ways[0].nodes.length - 1 } : null;
    }

    const candidates = ways.length ? ways : graph.parentWays(nodes[0]).filter(w => graph.parentWays(nodes[1]).includes(w));
    const matching = candidates.filter(w => kindOf(w) && nodes.every(n => w.nodes.includes(n.id)));
    if (matching.length !== 1) return null;
    const way = matching[0];
    const [from, to] = nodes.map(n => way.nodes.indexOf(n.id)).sort((x, y) => x - y);
    return from === to ? null : { way: way, kind: kindOf(way), from: from, to: to };
}


export function operationAlignTopo(context, selectedIDs) {
    const target = alignTarget(context.graph(), selectedIDs);
    const kind = target ? KINDS[target.kind] : null;
    const source = target ? traceTopoSource(context) : null;
    const isPart = target ? target.from > 0 || target.to < target.way.nodes.length - 1 : false;

    function flash(key) {
        context.ui().flash
            .duration(4000)
            .iconName(kind.icon)
            .iconClass('operation disabled')
            .label(t.append(`operations.align_topo.${key}${target.kind === 'track' ? '_track' : ''}`))();
    }


    function apply(graph, way, follow, label, annotation) {
        follow.path = utilTidyLine(follow.path);
        const action = alignWayAction(graph, way, follow);
        if (!action) {
            flash('out_of_order');
            return;
        }
        const history = context.history();
        const used = history.currentDataUsed();
        history.dataUsed(used.concat(label));
        context.perform(action, annotation);
        history.dataUsed(used);
        context.validator().validate();
    }


    // without a topo stream beside it, the stretch moves onto the valley floor it runs along
    function alignToTerrain(graph, way, coords, offset) {
        const dem = traceElevationSource(context);
        if (!dem) {
            flash('not_found');
            return;
        }
        const length = utilLineLength(coords);
        if (length > MAX_TERRAIN_M) {
            flash('too_long');
            return;
        }
        dem.valley(coords, { corridor: VALLEY_CORRIDOR_M }).then(path => {
            if (context.graph() !== graph) return;
            if (!path) {
                flash('not_found');
                return;
            }
            apply(graph, way, { path: path, start: offset, end: offset + length }, ELEVATION_LABEL,
                t('operations.align_topo.annotation_terrain'));
        });
    }


    const operation = function() {
        const graph = context.graph();
        const way = graph.entity(target.way.id);
        const all = graph.childNodes(way).map(n => n.loc);
        const coords = all.slice(target.from, target.to + 1);
        const offset = utilLineLength(all.slice(0, target.from + 1));
        let box = geoExtent();
        coords.forEach(loc => { box = box.extend(geoExtent(loc)); });
        box = box.padByMeters(kind.withinNamed * 2);

        source.load([[box[0][0], box[0][1]], [box[1][0], box[1][1]]], target.kind)
            .then(lines => {
                if (context.graph() !== graph) return;
                const named = way.tags.name ? lines.filter(l => l.props.name === way.tags.name) : [];
                const follow = (named.length ? utilFollowLines(named.map(l => l.coords), coords, kind.withinNamed) : null) ||
                    utilFollowLines(lines.map(l => l.coords), coords, kind.within);
                if (follow) {
                    apply(graph, way, { ...follow, start: follow.start + offset, end: follow.end + offset }, kind.label,
                        operation.annotation());
                } else if (target.kind === 'stream') {
                    alignToTerrain(graph, way, coords, offset);
                } else {
                    flash('not_found');
                }
            })
            .catch(err => {
                console.error(err);
                flash('not_found');
            });
    };


    operation.available = function() {
        return Boolean(target && source);
    };


    // only needs the data along it loaded, not all of it on screen: a long creek runs well past the editing zoom's view
    operation.disabled = function() {
        const osm = context.connection();
        if (osm && !context.inIntro()) {
            const missing = context.graph().childNodes(target.way).filter(n => !osm.isDataLoaded(n.loc));
            if (missing.length) {
                missing.forEach(n => context.loadTileAtLoc(n.loc));
                return 'not_downloaded';
            }
        }
        if (context.hasHiddenConnections(target.way.id)) return 'connected_to_hidden';
        return false;
    };


    operation.tooltip = function() {
        const disabled = operation.disabled();
        if (disabled) return t.append('operations.align_topo.' + disabled);
        return t.append(`operations.align_topo.description_${target.kind}${isPart ? '_part' : ''}`);
    };


    operation.annotation = function() {
        return t(`operations.align_topo.annotation${target.kind === 'track' ? '_track' : ''}`);
    };


    operation.icon = () => kind.icon;
    operation.id = 'align_topo';
    operation.keys = [t('operations.align_topo.key')];
    operation.title = t.append('operations.align_topo.title');
    operation.behavior = behaviorOperation(context).which(operation);

    return operation;
}
