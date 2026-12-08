import { select as d3_select } from 'd3-selection';
import { debounce } from 'es-toolkit';

import { presetManager } from '../../presets';
import { t } from '../../core/localizer';
import { modeSelect } from '../../modes/select';
import { svgIcon } from '../../svg/icon';
import { uiSection } from '../section';
import { utilDisplayName, utilDisplayType, utilEntityOrMemberSelector } from '../../util';

const ORDER = { created: 0, modified: 1, deleted: 2 };


// The features changed since the last upload: click one to go to it
export function uiSectionUnsavedEdits(context) {
    const section = uiSection('unsaved-edits', context)
        .label(() => t.append('inspector.title_count', {
            title: t.append('unsaved_edits.title'),
            count: context.history().difference().summary().length
        }))
        .disclosureContent(renderDisclosureContent)
        .expandedByDefault(false);


    function renderDisclosureContent(selection) {
        const summary = context.history().difference().summary()
            .sort((a, b) => ORDER[a.changeType] - ORDER[b.changeType]);

        let list = selection.selectAll('ul.unsaved-edits-list')
            .data([0]);
        list = list.enter()
            .append('ul')
            .attr('class', 'changeset-list unsaved-edits-list')
            .merge(list);

        const items = list.selectAll('li')
            .data(summary, d => d.entity.id + d.changeType);
        items.exit().remove();

        const enter = items.enter()
            .append('li')
            .attr('class', 'change-item');
        const buttons = enter
            .append('button')
            .on('mouseover', mouseover)
            .on('mouseout', mouseout)
            .on('click', click);
        buttons.append('span')
            .attr('class', 'unsaved-edit-icon');
        buttons.append('span')
            .attr('class', 'change-type');
        buttons.append('strong')
            .attr('class', 'entity-type');
        buttons.append('span')
            .attr('class', 'entity-name');

        const all = enter.merge(items)
            .order()
            .classed('deleted', d => d.changeType === 'deleted');
        all.select('.unsaved-edit-icon')
            .each(function(d) {
                d3_select(this).selectAll('*').remove();
                d3_select(this).call(svgIcon('#iD-icon-' + d.entity.geometry(d.graph), 'pre-text ' + d.changeType));
            });
        all.select('.change-type')
            .each(function(d) {
                d3_select(this).selectAll('*').remove();
                d3_select(this).call(t.append('commit.' + d.changeType, { suffix: ' ' }));
            });
        all.select('.entity-type')
            .text(d => {
                const preset = presetManager.match(d.entity, d.graph);
                return (preset && preset.name()) || utilDisplayType(d.entity.id);
            });
        all.select('.entity-name')
            .text(d => {
                const name = utilDisplayName(d.entity) || '';
                return name ? ': ' + name : '';
            });

        selection.selectAll('.unsaved-edits-none')
            .data(summary.length ? [] : [0])
            .join('p')
            .attr('class', 'unsaved-edits-none')
            .text(t('unsaved_edits.none'));
    }


    function mouseover(d3_event, d) {
        if (d.changeType === 'deleted') return;
        context.surface().selectAll(utilEntityOrMemberSelector([d.entity.id], context.graph()))
            .classed('hover', true);
    }


    function mouseout() {
        context.surface().selectAll('.hover')
            .classed('hover', false);
    }


    function click(d3_event, d) {
        if (d.changeType === 'deleted' || !context.hasEntity(d.entity.id)) return;
        context.map().zoomToEase(d.entity);
        context.enter(modeSelect(context, [d.entity.id]));
    }


    context.history()
        .on('change.unsaved-edits', debounce(() => section.reRender(), 250))
        .on('restore.unsaved-edits', () => section.reRender())
        .on('reset.unsaved-edits', () => section.reRender());

    return section;
}
