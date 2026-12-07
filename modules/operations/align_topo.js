import { t } from '../core/localizer';
import { behaviorOperation } from '../behavior/operation';
import { geoExtent } from '../geo';
import { osmNode } from '../osm';
import { traceElevationSource } from '../renderer/trace_elevation';
import { traceTopoSource } from '../renderer/trace_topo';
import {
    utilFollowLines, utilLineLength, utilMeasureOnLine, utilSliceLine, utilTidyLine
} from '../util/trace_lines';

const ICON = '#iD-waterway-stream';
const SOURCE_LABEL = 'NSW Spatial Services Hydro Line';
const ELEVATION_LABEL = 'Bushwalking Maps elevation';
// how far the topo stream may be from the OSM one: further when the names agree
const WITHIN_NAMED_M = 75;
const WITHIN_M = 40;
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


export function operationAlignTopo(context, selectedIDs) {
    const entity = selectedIDs.length === 1 ? context.hasEntity(selectedIDs[0]) : null;
    const isStream = entity?.type === 'way' && !!entity.tags.waterway && !entity.isClosed();
    const source = isStream ? traceTopoSource(context) : null;

    function extent(graph) {
        let e = geoExtent();
        graph.childNodes(graph.entity(entity.id)).forEach(n => { e = e.extend(geoExtent(n.loc)); });
        return e;
    }

    function flash(key) {
        context.ui().flash
            .duration(4000)
            .iconName(ICON)
            .iconClass('operation disabled')
            .label(t.append('operations.align_topo.' + key))();
    }


    function apply(graph, way, follow, label, annotation) {
        follow.path = utilTidyLine(follow.path);
        const action = alignWayAction(graph, way, follow);
        if (!action) {
            flash('out_of_order');
            return;
        }
        const history = context.history();
        const used = history.currentImageryUsed();
        history.imageryUsed(used.concat(label));
        context.perform(action, annotation);
        history.imageryUsed(used);
        context.validator().validate();
    }


    // without a topo stream beside it, the whole way moves onto the valley floor it runs along
    function alignToTerrain(graph, way, coords) {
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
            apply(graph, way, { path: path, start: 0, end: length }, ELEVATION_LABEL, t('operations.align_topo.annotation_terrain'));
        });
    }


    const operation = function() {
        const graph = context.graph();
        const way = graph.entity(entity.id);
        const coords = graph.childNodes(way).map(n => n.loc);
        const box = extent(graph).padByMeters(WITHIN_NAMED_M * 2);

        source.load([[box[0][0], box[0][1]], [box[1][0], box[1][1]]])
            .then(lines => {
                if (context.graph() !== graph) return;
                const named = way.tags.name ? lines.filter(l => l.props.name === way.tags.name) : [];
                const follow = named.length ? utilFollowLines(named.map(l => l.coords), coords, WITHIN_NAMED_M)
                    : utilFollowLines(lines.map(l => l.coords), coords, WITHIN_M);
                if (follow) apply(graph, way, follow, SOURCE_LABEL, operation.annotation());
                else alignToTerrain(graph, way, coords);
            })
            .catch(err => {
                console.error(err);
                flash('not_found');
            });
    };


    operation.available = function() {
        return Boolean(source);
    };


    // only needs the data along it loaded, not all of it on screen: a long creek runs well past the editing zoom's view
    operation.disabled = function() {
        const osm = context.connection();
        if (osm && !context.inIntro()) {
            const missing = context.graph().childNodes(entity).filter(n => !osm.isDataLoaded(n.loc));
            if (missing.length) {
                missing.forEach(n => context.loadTileAtLoc(n.loc));
                return 'not_downloaded';
            }
        }
        if (context.hasHiddenConnections(entity.id)) return 'connected_to_hidden';
        return false;
    };


    operation.tooltip = function() {
        const disabled = operation.disabled();
        return disabled ? t.append('operations.align_topo.' + disabled) : t.append('operations.align_topo.description');
    };


    operation.annotation = function() {
        return t('operations.align_topo.annotation');
    };


    operation.icon = () => ICON;
    operation.id = 'align_topo';
    operation.keys = [t('operations.align_topo.key')];
    operation.title = t.append('operations.align_topo.title');
    operation.behavior = behaviorOperation(context).which(operation);

    return operation;
}
