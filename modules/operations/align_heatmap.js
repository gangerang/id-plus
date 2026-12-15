import { t } from '../core/localizer';
import { behaviorOperation } from '../behavior/operation';
import { uiCmd } from '../ui/cmd';
import { traceHeatProblem, traceHeatSource } from '../renderer/trace_heat';
import { utilLineLength, utilTidyLine } from '../util/trace_lines';
import { alignTarget, alignWayAction } from './align_topo';

const ICON = '#maki-shoe';
// how far the heatmap's line may be from the way
const CORRIDOR_M = 30;
const MAX_M = 5000;


// any road, track or path
function heatKind(entity) {
    return entity?.type === 'way' && !entity.isClosed() && entity.tags.highway ? 'track' : null;
}


// Moves a road, track or path, or the stretch of one between two selected points, onto the brightest line of the
// Strava heatmap overlay that's showing. The heatmap is recorded with the edit as imagery used, as it's on screen.
export function operationAlignHeatmap(context, selectedIDs) {
    const target = alignTarget(context.graph(), selectedIDs, heatKind);
    const isPart = target ? target.from > 0 || target.to < target.way.nodes.length - 1 : false;

    function flash(key) {
        context.ui().flash
            .duration(4000)
            .iconName(ICON)
            .iconClass('operation disabled')
            .label(message(key))();
    }

    // the message for a reason it can't align, which for a heatmap that's on but has no pass says why
    function message(key) {
        const problem = key === 'no_heatmap' && traceHeatProblem(context);
        return problem ? t.append(problem.key, problem.params) : t.append('operations.align_heatmap.' + key);
    }


    const operation = function() {
        const heat = traceHeatSource(context);
        if (!heat) {
            flash('no_heatmap');
            return;
        }
        const graph = context.graph();
        const way = graph.entity(target.way.id);
        const all = graph.childNodes(way).map(n => n.loc);
        const coords = all.slice(target.from, target.to + 1);
        const offset = utilLineLength(all.slice(0, target.from + 1));
        const length = utilLineLength(coords);
        if (length > MAX_M) {
            flash('too_long');
            return;
        }

        heat.route(coords, { corridor: CORRIDOR_M })
            .then(path => {
                if (context.graph() !== graph) return;
                if (!path) {
                    flash('not_found');
                    return;
                }
                const action = alignWayAction(graph, way, { path: utilTidyLine(path), start: offset, end: offset + length });
                if (!action) {
                    flash('out_of_order');
                    return;
                }
                context.perform(action, operation.annotation());
                context.validator().validate();
            })
            .catch(err => {
                console.error(err);
                flash('not_found');
            });
    };


    operation.available = function() {
        return Boolean(target);
    };


    operation.disabled = function() {
        if (!traceHeatSource(context)) return 'no_heatmap';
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
        if (disabled) return message(disabled);
        return t.append(`operations.align_heatmap.description${isPart ? '_part' : ''}`);
    };


    operation.annotation = function() {
        return t('operations.align_heatmap.annotation');
    };


    operation.icon = () => ICON;
    operation.id = 'align_heatmap';
    operation.keys = [uiCmd('⇧' + t('operations.align_heatmap.key'))];
    operation.title = t.append('operations.align_heatmap.title');
    operation.behavior = behaviorOperation(context).which(operation);

    return operation;
}
