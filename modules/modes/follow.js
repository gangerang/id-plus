import { debounce } from 'es-toolkit';
import { select as d3_select } from 'd3-selection';

import { t } from '../core/localizer';
import { actionAddMidpoint } from '../actions/add_midpoint';
import { behaviorDraw } from '../behavior/draw';
import { geoExtent, geoSphericalDistance } from '../geo';
import { osmNode, osmWay } from '../osm';
import { alignWayAction } from '../operations/align_topo';
import { traceElevationSource, traceRunsUphill } from '../renderer/trace_elevation';
import { traceStreamTags, traceTopoSource } from '../renderer/trace_topo';
import { utilKeybinding } from '../util/keybinding';
import {
    utilDensifyLine, utilLineLength, utilMeasureOnLine, utilNearestOnLine, utilSimplifyLine, utilSliceLine, utilTidyLine
} from '../util/trace_lines';
import { modeBrowse } from './browse';

const TOPO_LABEL = 'NSW Spatial Services Hydro Line';
const ELEVATION_LABEL = 'Bushwalking Maps elevation';
const SNAP_PX = 12;
// the cursor's track is kept a point every this many metres
const TRAIL_STEP_M = 2;
// how far either side of the cursor's track the valley floor is looked for
const CORRIDOR_M = 25;
// how far around the cursor the line may end, on the lowest ground there
const END_RADIUS_M = 12;
// a stretch of terrain this long is kept as it is, so the line behind the cursor stops shifting
const FREEZE_M = 60;
const SNAP_NODE_M = 3;
// topo streams whose ends are this close meet
const TOUCH_M = 2;
const MIN_LENGTH_M = 10;
// a line started on a waterway that keeps this close to it realigns it
const BESIDE_M = 40;

function screenDistance(p, a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const k = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
    return Math.hypot(p[0] - a[0] - k * dx, p[1] - a[1] - k * dy);
}


// Draw a waterway by following it with the cursor: click to start, move along the stream, click to finish. The line
// keeps to the Bushwalkers Topo stream while the cursor is on one, and to the valley floor everywhere else. Started
// at a waterway's end, it extends that waterway; started and finished on the same waterway, it realigns that stretch.
export function modeFollow(context) {
    const mode = {
        id: 'follow',
        button: 'follow',
        icon: '#iD-waterway-river',
        title: t.append('modes.follow.title'),
        description: t.append('modes.follow.description'),
        key: '5'
    };

    let _target = null;
    let _lines = [];
    let _layer = null;
    let _request = 0;
    let _cursor = null;
    let _hover = null;
    // while following: where it started, the stretches kept so far, the one under way, and the cursor's track
    let _start = null;
    let _anchor = null;
    let _kept = [];
    let _preview = null;
    let _trail = [];
    let _route = 0;
    let _boarding = false;
    let _frame = null;

    const behavior = behaviorDraw(context)
        .on('click', click)
        .on('clickWay', click)
        .on('clickNode', click)
        .on('undo', back)
        .on('cancel', stop)
        .on('finish', () => (_anchor ? finish(_cursor?.px) : browse()));

    const keybinding = utilKeybinding('follow')
        .on('⎋', escape, true);

    const debouncedLoad = debounce(load, 300);


    // the waterway selected when the mode was entered, whose stretches it realigns
    mode.target = function(selectedIDs) {
        const entity = selectedIDs?.length === 1 ? context.hasEntity(selectedIDs[0]) : null;
        _target = entity?.type === 'way' && entity.tags.waterway && !entity.isClosed() ? entity.id : null;
        return mode;
    };


    function browse() {
        context.enter(modeBrowse(context));
    }


    function escape(d3_event) {
        d3_event.preventDefault();
        d3_event.stopImmediatePropagation();
        if (_anchor) stop();
        else browse();
    }


    function flash(message) {
        context.ui().flash
            .duration(3000)
            .iconName(mode.icon)
            .iconClass('operation')
            .label(t.append('modes.follow.' + message))();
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
                draw();
            })
            .catch(err => console.error(err));
    }


    // the topo stream nearest a screen point, preferring `prefer` while the point is near it
    function nearestLine(point, prefer) {
        let best = null;
        let bestD = SNAP_PX;
        for (const line of _lines) {
            if (!line.px) continue;
            for (let i = 0; i < line.px.length - 1; i++) {
                const d = screenDistance(point, line.px[i], line.px[i + 1]) - (line === prefer ? SNAP_PX : 0);
                if (d < bestD) {
                    best = line;
                    bestD = d;
                }
            }
        }
        return best;
    }


    // what a click at a screen point would start from or finish on: the end of an OSM waterway, a point on one, a
    // topo stream, or just the ground there
    function snapAt(point) {
        const projection = context.projection;
        const graph = context.graph();
        const loc = projection.invert(point);
        const box = geoExtent(
            projection.invert([point[0] - SNAP_PX, point[1] + SNAP_PX]),
            projection.invert([point[0] + SNAP_PX, point[1] - SNAP_PX])
        );
        let end = null;
        let on = null;
        for (const way of context.history().intersects(box)) {
            if (way.type !== 'way' || !way.tags.waterway || way.isClosed()) continue;
            const nodes = graph.childNodes(way);
            const px = nodes.map(n => projection(n.loc));
            const preferred = way.id === _target ? SNAP_PX : 0;
            for (const i of [0, nodes.length - 1]) {
                const d = Math.hypot(px[i][0] - point[0], px[i][1] - point[1]) - preferred;
                if (d < SNAP_PX && (!end || d < end.d)) {
                    end = { kind: 'end', way: way, node: nodes[i], loc: nodes[i].loc, d: d };
                }
            }
            for (let i = 0; i < px.length - 1; i++) {
                const d = screenDistance(point, px[i], px[i + 1]) - preferred;
                if (d < SNAP_PX && (!on || d < on.d)) on = { kind: 'on', way: way, d: d };
            }
        }
        if (end) return end;
        if (on) {
            const coords = graph.childNodes(on.way).map(n => n.loc);
            return { ...on, loc: utilNearestOnLine(coords, loc).loc };
        }
        const line = nearestLine(point);
        if (line) return { kind: 'topo', line: line, loc: utilNearestOnLine(line.coords, loc).loc };
        return { kind: 'free', loc: loc };
    }


    function draw() {
        if (!_layer) return;
        const projection = context.projection;
        const path = coords => 'M' + coords.map(c => projection(c)).map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L');
        _lines.forEach(line => { line.px = line.coords.map(c => projection(c)); });

        const topo = _layer.selectAll('path.trace-line')
            .data(_lines);
        topo.exit().remove();
        topo.enter()
            .append('path')
            .attr('class', 'trace-line')
            .merge(topo)
            .attr('d', d => 'M' + d.px.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L'))
            .classed('hover', d => d === _hover);

        const graph = context.graph();
        const target = _target && graph.hasEntity(_target);
        const targetPath = _layer.selectAll('path.follow-target')
            .data(target ? [graph.childNodes(target).map(n => n.loc)] : []);
        targetPath.exit().remove();
        targetPath.enter()
            .append('path')
            .attr('class', 'follow-target')
            .merge(targetPath)
            .attr('d', path);

        const pieces = _kept.concat(_preview ? [_preview] : []).filter(p => p.coords.length > 1);
        const drawn = _layer.selectAll('path.follow-line')
            .data(pieces);
        drawn.exit().remove();
        drawn.enter()
            .append('path')
            .merge(drawn)
            .attr('class', d => 'follow-line ' + d.source)
            .attr('d', d => path(d.coords));

        const marks = _layer.selectAll('circle.follow-snap')
            .data(snapMark() ? [snapMark()] : []);
        marks.exit().remove();
        marks.enter()
            .append('circle')
            .attr('r', 6)
            .merge(marks)
            .attr('class', d => 'follow-snap ' + d.kind)
            .attr('cx', d => projection(d.loc)[0])
            .attr('cy', d => projection(d.loc)[1]);

        _layer.selectAll('path.hover').raise();
        _layer.selectAll('path.follow-target, path.follow-line, circle.follow-snap').raise();
    }


    // where a click would start, before following; where the line has got to, while following
    function snapMark() {
        if (_anchor) {
            const last = _preview?.coords[_preview.coords.length - 1] || _anchor.loc;
            return { kind: _preview?.source || 'free', loc: last };
        }
        return _cursor?.snap || null;
    }


    function pointermove(d3_event) {
        const point = context.map().mouse(d3_event);
        if (!point) return;
        _cursor = { px: point, loc: context.projection.invert(point) };
        if (!_anchor) {
            _cursor.snap = snapAt(point);
            _hover = _cursor.snap.kind === 'topo' ? _cursor.snap.line : null;
            draw();
            return;
        }
        if (!_frame) {
            _frame = window.requestAnimationFrame(() => {
                _frame = null;
                follow();
            });
        }
    }


    function click() {
        const point = context.map().mouse();
        if (!point) return;
        if (_anchor) {
            finish(point);
            return;
        }
        _start = snapAt(point);
        _anchor = { loc: _start.loc, line: _start.kind === 'topo' ? _start.line : null };
        _trail = [_start.loc];
        _kept = [];
        _preview = null;
        draw();
    }


    function keep(piece) {
        if (piece?.coords.length > 1) _kept.push(piece);
        const end = piece?.coords[piece.coords.length - 1] || _anchor.loc;
        _anchor = { loc: end, line: null };
        _trail = [end];
        _preview = null;
    }


    // the valley floor from the anchor along the cursor's track, or the track itself without heights
    function route(trail, exact) {
        const dem = traceElevationSource(context);
        if (!dem) return Promise.resolve({ coords: trail.slice(), source: 'free' });
        return dem.valley(trail, { corridor: CORRIDOR_M, endRadius: exact ? 0 : END_RADIUS_M })
            .then(coords => (coords ? { coords: utilSimplifyLine(coords, 1), source: 'terrain' }
                : { coords: trail.slice(), source: 'free' }))
            .catch(() => ({ coords: trail.slice(), source: 'free' }));
    }


    // the stretch of a topo stream between the points on it nearest `from` and `to`, starting exactly at `from`
    function along(line, from, to) {
        const a = utilMeasureOnLine(line.coords, from).measure;
        const b = utilMeasureOnLine(line.coords, to).measure;
        const coords = a <= b ? utilSliceLine(line.coords, a, b) : utilSliceLine(line.coords, b, a).reverse();
        if (coords.length) coords[0] = from;
        return coords;
    }


    // where two topo streams meet, an end of one on the other, nearest `loc`; null if they don't
    function meeting(a, b, loc) {
        const ends = [];
        for (const [line, other] of [[a, b], [b, a]]) {
            for (const end of [line.coords[0], line.coords[line.coords.length - 1]]) {
                if (utilNearestOnLine(other.coords, end).distance < TOUCH_M) ends.push(end);
            }
        }
        ends.sort((p, q) => geoSphericalDistance(p, loc) - geoSphericalDistance(q, loc));
        return ends[0] || null;
    }


    function follow() {
        if (!_anchor || !_cursor || _boarding) return;
        const { px, loc } = _cursor;
        if (geoSphericalDistance(_trail[_trail.length - 1], loc) >= TRAIL_STEP_M) _trail.push(loc);

        const line = nearestLine(px, _anchor.line);
        _hover = _anchor.line || line;
        // once on a topo stream the line stays on it, carrying on into the streams that join it; to leave it,
        // finish and start again
        if (_anchor.line) {
            const next = line && line !== _anchor.line ? meeting(_anchor.line, line, loc) : null;
            if (next) {
                keep({ coords: along(_anchor.line, _anchor.loc, next), source: 'topo', line: _anchor.line });
                _anchor.line = line;
                _hover = line;
            }
            _preview = { coords: along(_anchor.line, _anchor.loc, loc), source: 'topo', line: _anchor.line };
            draw();
            return;
        }

        const request = ++_route;
        if (line) {
            // onto a topo stream: the valley floor to it, then along it
            const onto = utilNearestOnLine(line.coords, loc).loc;
            _boarding = true;
            route(_trail.concat([onto]), true).then(piece => {
                _boarding = false;
                if (request !== _route || !_anchor) return;
                keep(piece);
                _anchor.line = line;
                follow();
            });
            return;
        }
        route(_trail, false).then(piece => {
            if (request !== _route || !_anchor) return;
            _preview = piece;
            if (utilLineLength(_trail) > FREEZE_M) keep(piece);
            draw();
        });
    }


    // Backspace drops the last stretch kept
    function back() {
        if (!_anchor) return;
        _route++;
        _boarding = false;
        _kept.pop();
        const last = _kept[_kept.length - 1];
        const loc = last ? last.coords[last.coords.length - 1] : _start.loc;
        _anchor = { loc: loc, line: last ? null : _anchor.line };
        _trail = [loc];
        _preview = null;
        follow();
        draw();
    }


    function stop() {
        _route++;
        _boarding = false;
        _start = null;
        _anchor = null;
        _preview = null;
        _kept = [];
        _trail = [];
        draw();
    }


    function waterwayJunction(graph, way, loc) {
        const nodes = graph.childNodes(way);
        const near = utilNearestOnLine(nodes.map(n => n.loc), loc);
        const a = nodes[near.index];
        const b = nodes[near.index + 1];
        if (geoSphericalDistance(a.loc, near.loc) <= SNAP_NODE_M) return { id: a.id };
        if (b && geoSphericalDistance(b.loc, near.loc) <= SNAP_NODE_M) return { id: b.id };
        const node = new osmNode();
        return { id: node.id, node: node, loc: near.loc, edge: [a.id, b.id] };
    }


    function addJunctions(graph, junctions) {
        junctions.forEach(j => {
            if (j?.node) graph = actionAddMidpoint({ loc: j.loc, edge: j.edge }, j.node)(graph);
        });
        return graph;
    }


    function perform(action, annotation, pieces) {
        const history = context.history();
        const used = history.currentImageryUsed();
        const sources = [];
        if (pieces.some(p => p.source === 'topo')) sources.push(TOPO_LABEL);
        if (pieces.some(p => p.source === 'terrain')) sources.push(ELEVATION_LABEL);
        history.imageryUsed(used.concat(sources));
        context.perform(action, annotation);
        history.imageryUsed(used);
        context.validator().validate();
    }


    // whether a line runs along a waterway: mostly within BESIDE_M of it, and covering most of its own length along it
    // rather than heading away like a tributary
    function beside(way, coords) {
        const wayCoords = context.graph().childNodes(way).map(n => n.loc);
        const points = utilDensifyLine(coords, 5);
        const near = points.filter(p => utilNearestOnLine(wayCoords, p).distance < BESIDE_M);
        const span = Math.abs(utilMeasureOnLine(wayCoords, coords[coords.length - 1]).measure -
            utilMeasureOnLine(wayCoords, coords[0]).measure);
        return near.length >= points.length * 0.8 && span >= utilLineLength(coords) * 0.6;
    }


    // `point` is where the click finished it, which decides what the line ends on
    function finish(point) {
        const pieces = _kept.concat(_preview ? [_preview] : []).filter(p => p.coords.length > 1);
        const coords = [];
        pieces.forEach(p => p.coords.forEach((c, i) => {
            if (!i && coords.length) return;
            coords.push(c);
        }));
        const start = _start;
        stop();
        if (coords.length < 2 || utilLineLength(coords) < MIN_LENGTH_M) {
            flash('too_short');
            return;
        }

        const end = snapAt(point || context.projection(coords[coords.length - 1]));
        // the line ends on the waterway clicked, not wherever the topo or the valley floor left it
        if ((end.kind === 'on' || end.kind === 'end') && !(start.way && end.way.id === start.way.id) &&
            geoSphericalDistance(coords[coords.length - 1], end.loc) > 1) {
            coords.push(end.loc);
        }
        const realigns = way => way && (!_target || _target === way.id);
        if (start.way && end.way && start.way.id === end.way.id && realigns(start.way)) {
            align(start.way, coords, pieces);
        } else if (start.way && realigns(start.way) && beside(start.way, coords)) {
            // started on a waterway and followed it, so it's that waterway being realigned wherever it finished
            align(start.way, coords, pieces);
        } else if (start.kind === 'end') {
            extend(start, coords, end, pieces);
        } else if (end.kind === 'end') {
            extend(end, coords.slice().reverse(), start, pieces);
        } else {
            add(coords, start, end, pieces);
        }
    }


    function align(way, coords, pieces) {
        const graph = context.graph();
        const wayCoords = graph.childNodes(way).map(n => n.loc);
        let from = utilMeasureOnLine(wayCoords, coords[0]).measure;
        let to = utilMeasureOnLine(wayCoords, coords[coords.length - 1]).measure;
        let path = coords;
        if (from > to) {
            path = coords.slice().reverse();
            [from, to] = [to, from];
        }
        if (to - from < MIN_LENGTH_M) {
            flash('too_short');
            return;
        }
        const action = alignWayAction(graph, way, { path: utilTidyLine(path), start: from, end: to });
        if (!action) {
            flash('out_of_order');
            return;
        }
        perform(action, t('modes.follow.aligned'), pieces);
    }


    function extend(from, coords, other, pieces) {
        const graph = context.graph();
        const way = from.way;
        const tidy = utilTidyLine(coords).slice(1);
        const join = other.way && other.way.id !== way.id ? waterwayJunction(graph, other.way, tidy[tidy.length - 1]) : null;
        const nodes = (join ? tidy.slice(0, -1) : tidy).map(c => new osmNode({ loc: c }));
        const ids = nodes.map(n => n.id).concat(join ? [join.id] : []);
        const atFirst = way.first() === from.node.id;

        perform(graph => {
            nodes.forEach(n => { graph = graph.replace(n); });
            graph = addJunctions(graph, [join]);
            const current = graph.entity(way.id);
            return graph.replace(current.update({
                nodes: atFirst ? ids.slice().reverse().concat(current.nodes) : current.nodes.concat(ids)
            }));
        }, t('modes.follow.extended'), pieces);
    }


    function add(coords, start, end, pieces) {
        const graph = context.graph();
        const tidy = utilTidyLine(coords);
        const junction = s => {
            if (s.kind === 'end') return { id: s.node.id };
            if (s.kind === 'on') return waterwayJunction(graph, s.way, s.loc);
            return null;
        };
        const ends = [junction(start), junction(end)];
        const inner = tidy.slice(ends[0] ? 1 : 0, ends[1] ? -1 : tidy.length);
        const nodes = inner.map(c => new osmNode({ loc: c }));
        const ids = nodes.map(n => n.id);
        if (ends[0]) ids.unshift(ends[0].id);
        if (ends[1] && ends[1].id !== ids[0]) ids.push(ends[1].id);
        if (ids.length < 2) {
            flash('too_short');
            return;
        }

        // named after the topo stream it mostly followed
        const along = new Map();
        pieces.filter(p => p.source === 'topo').forEach(p => along.set(p.line, (along.get(p.line) || 0) + utilLineLength(p.coords)));
        const main = [...along.entries()].sort((a, b) => b[1] - a[1])[0];
        const tags = main && main[1] > utilLineLength(coords) / 2 ? traceStreamTags(main[0].props) : { waterway: 'stream' };

        traceRunsUphill(traceElevationSource(context), tidy).then(uphill => {
            if (context.graph() !== graph || context.mode().id !== mode.id) return;
            const way = new osmWay({ tags: tags, nodes: uphill ? ids.reverse() : ids });
            perform(graph => {
                nodes.forEach(n => { graph = graph.replace(n); });
                graph = addJunctions(graph, ends);
                return graph.replace(way);
            }, t('modes.follow.annotation'), pieces);
        });
    }


    mode.enter = function() {
        context.install(behavior);
        _layer = context.surface()
            .append('g')
            .attr('class', 'layer-trace layer-follow');
        context.map()
            .on('drawn.follow', draw)
            .on('move.follow', debouncedLoad);
        context.surface()
            .on('pointermove.follow', pointermove);
        d3_select(document)
            .call(keybinding);
        load();
    };


    mode.exit = function() {
        debouncedLoad.cancel();
        if (_frame) window.cancelAnimationFrame(_frame);
        _frame = null;
        stop();
        context.uninstall(behavior);
        context.map()
            .on('drawn.follow', null)
            .on('move.follow', null);
        context.surface()
            .on('pointermove.follow', null);
        d3_select(document)
            .call(keybinding.unbind);
        _layer?.remove();
        _layer = null;
        _hover = null;
        _cursor = null;
        _lines = [];
        _target = null;
    };


    return mode;
}
