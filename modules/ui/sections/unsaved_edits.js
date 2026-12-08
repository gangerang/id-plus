import { select as d3_select } from 'd3-selection';
import { debounce } from 'es-toolkit';

import { actionDiscardChanges } from '../../actions/discard_changes';
import { modeBrowse } from '../../modes/browse';
import { presetManager } from '../../presets';
import { t } from '../../core/localizer';
import { modeSelect } from '../../modes/select';
import { svgIcon } from '../../svg/icon';
import { uiSection } from '../section';
import { utilDisplayName, utilDisplayType, utilEntityOrMemberSelector } from '../../util';

const ORDER = { created: 0, modified: 1, deleted: 2 };


// The features changed since the last upload: click one to go to it, or discard the changes to it, to the ticked
// ones or to all of them, as one step that undo brings back
export function uiSectionUnsavedEdits(context) {
    const _ticked = new Set();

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
        const ids = new Set(summary.map(d => d.entity.id));
        for (const id of _ticked) {
            if (!ids.has(id)) _ticked.delete(id);
        }

        let bar = selection.selectAll('.unsaved-edits-bar')
            .data(summary.length ? [0] : []);
        bar.exit().remove();
        const barEnter = bar.enter()
            .insert('div', ':first-child')
            .attr('class', 'unsaved-edits-bar');
        const tickAll = barEnter.append('label')
            .attr('class', 'unsaved-edits-tick-all');
        tickAll.append('input')
            .attr('type', 'checkbox')
            .on('change', function() {
                _ticked.clear();
                if (this.checked) ids.forEach(id => _ticked.add(id));
                section.reRender();
            });
        tickAll.append('span')
            .call(t.append('unsaved_edits.tick_all'));
        barEnter.append('button')
            .attr('class', 'button-link unsaved-edits-discard-ticked')
            .on('click', () => discard([..._ticked]));
        barEnter.append('button')
            .attr('class', 'button-link unsaved-edits-discard-all')
            .call(t.append('unsaved_edits.discard_all'))
            .on('click', () => {
                if (window.confirm(t('unsaved_edits.discard_all_confirm', { count: summary.length }))) {
                    discard(summary.map(d => d.entity.id));
                }
            });
        bar = barEnter.merge(bar);
        bar.select('.unsaved-edits-tick-all input')
            .property('checked', _ticked.size > 0 && _ticked.size === ids.size)
            .property('indeterminate', _ticked.size > 0 && _ticked.size < ids.size);
        bar.select('.unsaved-edits-discard-ticked')
            .attr('disabled', _ticked.size ? null : true)
            .text(t('unsaved_edits.discard_ticked', { count: _ticked.size }));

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
        enter.append('input')
            .attr('type', 'checkbox')
            .attr('class', 'unsaved-edit-tick')
            .on('change', function(d3_event, d) {
                if (this.checked) _ticked.add(d.entity.id);
                else _ticked.delete(d.entity.id);
                section.reRender();
            });
        const buttons = enter
            .append('button')
            .attr('class', 'unsaved-edit-go')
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
        enter.append('button')
            .attr('class', 'unsaved-edit-discard')
            .attr('title', t('unsaved_edits.discard'))
            .call(svgIcon('#iD-icon-undo'))
            .on('click', (d3_event, d) => discard([d.entity.id]));

        const all = enter.merge(items)
            .order()
            .classed('deleted', d => d.changeType === 'deleted');
        all.select('.unsaved-edit-tick')
            .property('checked', d => _ticked.has(d.entity.id));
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


    function discard(ids) {
        if (!ids.length) return;
        context.enter(modeBrowse(context));
        context.perform(actionDiscardChanges(ids), t('unsaved_edits.discarded', { count: ids.length }));
        context.validator().validate();
        ids.forEach(id => _ticked.delete(id));
        context.ui().flash
            .duration(4000)
            .label(t.append('unsaved_edits.discarded_flash', { count: ids.length }))();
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
