import { debounce } from 'es-toolkit';

import { t } from '../core/localizer';
import { actionAddMidpoint } from '../actions/add_midpoint';
import { behaviorDraw } from '../behavior/draw';
import { geoExtent, geoSphericalDistance } from '../geo';
import { osmNode, osmWay } from '../osm';
import { services } from '../services';
import { traceElevationSource, traceRunsUphill } from '../renderer/trace_elevation';
import { traceStreamTags, traceTopoSource } from '../renderer/trace_topo';
import {
    utilDensifyLine, utilLineLength, utilNearestOnLine, utilTidyLine, utilTrimBeside, utilUncoveredRun
} from '../util/trace_lines';
import { modeBrowse } from './browse';

const SOURCE_LABEL = 'NSW Spatial Services Hydro Line';
const PICK_PX = 12;
const COVERED_M = 20;
const JOIN_M = 50;
// OSM's older lines can sit well off the NSW ones, so the same stream by name counts from further away
const NAMED_COVERED_M = 75;
const TOUCH_M = 2;
const SNAP_NODE_M = 3;
const STEP_M = 5;
const MIN_LENGTH_M = 15;
// where a topo stream runs alongside the one it joins for at least BESIDE_LENGTH_M, within BESIDE_M of it, it's taken
// to meet it where they come together
const BESIDE_M = 15;
const BESIDE_LENGTH_M = 30;

function screenDistance(p, a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const k = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
    return Math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dy);
}


export function modeTrace(context) {
    const mode = {
        id: 'trace',
        button: 'trace',
        icon: '#iD-waterway-stream',
        title: t.append('modes.trace.title'),
        description: t.append('modes.trace.description'),
        key: '4',
        coverage: 'bushwalkingmaps-topo'    // works only where this source has data (NSW)
    };

    let _lines = [];
    let _hover = null;
    let _layer = null;
    let _request = 0;

    const behavior = behaviorDraw(context)
        // where the pointer is, not where the draw behavior snaps to an OSM feature
        .on('click', () => pick(context.map().mouseCoordinates()))
        .on('clickWay', () => pick(context.map().mouseCoordinates()))
        .on('clickNode', () => pick(context.map().mouseCoordinates()))
        .on('cancel', browse)
        .on('finish', browse);

    const debouncedLoad = debounce(load, 300);


    function browse() {
        context.enter(modeBrowse(context));
    }


    function flash(message) {
        context.ui().flash
            .duration(3000)
            .iconName(mode.icon)
            .iconClass('operation')
            .label(t.append('modes.trace.' + message))();
    }


    function load() {
        const source = traceTopoSource(context);
        if (!source || !_layer) return;
        const extent = context.map().extent();
        const request = ++_request;
        source.load([[extent[0][0], extent[0][1]], [extent[1][0], extent[1][1]]])
            .then(lines => {
                if (request !== _request || !_layer) return;
                _lines = lines;
                if (!_lines.includes(_hover)) _hover = null;
                draw();
            })
            .catch(err => console.error(err));
    }


    function draw() {
        if (!_layer) return;
        const projection = context.projection;
        _lines.forEach(line => { line.px = line.coords.map(c => projection(c)); });

        const paths = _layer.selectAll('path.trace-line')
            .data(_lines);
        paths.exit().remove();
        paths.enter()
            .append('path')
            .attr('class', 'trace-line')
            .merge(paths)
            .attr('d', d => 'M' + d.px.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L'))
            .classed('hover', d => d === _hover);
        _layer.selectAll('path.hover').raise();
    }


    function nearestLine(point) {
        let best = null;
        let bestD = PICK_PX;
        for (const line of _lines) {
            if (!line.px) continue;
            for (let i = 0; i < line.px.length - 1; i++) {
                const d = screenDistance(point, line.px[i], line.px[i + 1]);
                if (d < bestD) {
                    best = line;
                    bestD = d;
                }
            }
        }
        return best;
    }


    function hover(d3_event) {
        const line = nearestLine(context.map().mouse(d3_event));
        if (line === _hover) return;
        _hover = line;
        draw();
    }


    function pick(loc) {
        const line = nearestLine(context.projection(loc));
        if (!line) {
            flash('none');
            return;
        }
        add(line, loc);
    }


    // the OSM waterways within `pad` metres of a line
    function waterways(graph, coords, pad) {
        let extent = geoExtent();
        coords.forEach(c => { extent = extent.extend(geoExtent(c)); });
        return context.history().intersects(extent.padByMeters(pad))
            .filter(entity => entity.type === 'way' && entity.tags.waterway)
            .map(way => {
                const nodes = graph.childNodes(way);
                return { way: way, nodes: nodes, coords: nodes.map(n => n.loc) };
            });
    }


    function nearestWaterway(ways, loc, within, name) {
        let best = null;
        for (const w of ways) {
            const near = utilNearestOnLine(w.coords, loc);
            const limit = name && w.way.tags.name === name ? NAMED_COVERED_M : within;
            if (near && near.distance < limit && (!best || near.distance < best.near.distance)) {
                best = { w: w, near: near };
            }
        }
        return best;
    }


    // a line's end that meets another topo line is a confluence, not a stream head
    function isConfluence(line, loc) {
        return _lines.some(other => other !== line && utilNearestOnLine(other.coords, loc)?.distance < TOUCH_M);
    }


    // where the new line meets an OSM waterway: one of its nodes, or a new one on the nearest segment
    function junction(cover) {
        const { w, near } = cover;
        const a = w.nodes[near.index];
        const b = w.nodes[near.index + 1];
        if (geoSphericalDistance(a.loc, near.loc) <= SNAP_NODE_M) return { id: a.id };
        if (geoSphericalDistance(b.loc, near.loc) <= SNAP_NODE_M) return { id: b.id };
        const node = new osmNode();
        return { id: node.id, node: node, loc: near.loc, edge: [a.id, b.id] };
    }


    // the line, with each end that meets another topo line cut back to where they come together
    function trimmed(line) {
        let coords = line.coords;
        for (let end = 0; end < 2; end++) {
            const tip = coords[coords.length - 1];
            const other = _lines.find(o => o !== line && utilNearestOnLine(o.coords, tip)?.distance < TOUCH_M);
            if (other) coords = utilTrimBeside(coords, other.coords, BESIDE_M, BESIDE_LENGTH_M);
            coords = coords.slice().reverse();
        }
        return coords;
    }


    function add(line, loc) {
        const graph = context.graph();
        const osm = services.osm;
        const coords = utilDensifyLine(trimmed(line), STEP_M);
        const ways = waterways(graph, coords, NAMED_COVERED_M);
        const name = line.props.name;
        const cover = coords.map(c => nearestWaterway(ways, c, COVERED_M, name));
        const blocked = coords.map((c, i) => !!cover[i] || !!(osm && !osm.isDataLoaded(c)));

        const near = utilNearestOnLine(coords, loc);
        const at = near.t < 0.5 ? near.index : near.index + 1;
        if (blocked[at]) {
            flash(cover[at] ? 'already' : 'not_loaded');
            return;
        }

        const run = utilUncoveredRun(blocked, at);
        const runCoords = utilTidyLine(coords.slice(run.start, run.end + 1));
        const last = coords.length - 1;
        // where the topo line meets another, OSM may have drawn that one a little way off
        const before = run.start > 0 ? cover[run.start - 1]
            : isConfluence(line, coords[0]) ? nearestWaterway(ways, coords[0], JOIN_M) : null;
        const after = run.end < last ? cover[run.end + 1]
            : isConfluence(line, coords[last]) ? nearestWaterway(ways, coords[last], JOIN_M) : null;
        if (!before && !after && utilLineLength(runCoords) < MIN_LENGTH_M) {
            flash('too_short');
            return;
        }

        const nodes = runCoords.map(c => new osmNode({ loc: c }));
        const ends = [before && junction(before), after && junction(after)];
        const ids = nodes.map(n => n.id);
        if (ends[0]) ids.unshift(ends[0].id);
        if (ends[1] && ends[1].id !== ids[0]) ids.push(ends[1].id);

        // NSW lines don't all run downstream, so the heights at its ends decide
        traceRunsUphill(traceElevationSource(context), runCoords).then(uphill => {
            if (context.graph() !== graph || context.mode().id !== mode.id) return;
            const way = new osmWay({ tags: traceStreamTags(line.props), nodes: uphill ? ids.reverse() : ids });

            function action(graph) {
                nodes.forEach(n => { graph = graph.replace(n); });
                ends.forEach(end => {
                    if (end?.node) graph = actionAddMidpoint({ loc: end.loc, edge: end.edge }, end.node)(graph);
                });
                return graph.replace(way);
            }

            const history = context.history();
            const used = history.currentDataUsed();
            history.dataUsed(used.concat(SOURCE_LABEL));
            context.perform(action, t('modes.trace.annotation'));
            history.dataUsed(used);
            context.validator().validate();
        });
    }


    mode.enter = function() {
        context.install(behavior);
        _layer = context.surface()
            .append('g')
            .attr('class', 'layer-trace');
        context.map()
            .on('drawn.trace', draw)
            .on('move.trace', debouncedLoad);
        context.surface()
            .on('pointermove.trace', hover);
        load();
    };


    mode.exit = function() {
        debouncedLoad.cancel();
        context.uninstall(behavior);
        context.map()
            .on('drawn.trace', null)
            .on('move.trace', null);
        context.surface()
            .on('pointermove.trace', null);
        _layer?.remove();
        _layer = null;
        _hover = null;
        _lines = [];
    };


    return mode;
}
