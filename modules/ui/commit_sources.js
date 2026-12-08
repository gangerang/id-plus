import { dispatch as d3_dispatch } from 'd3-dispatch';

import { t } from '../core/localizer';
import { utilRebind } from '../util';

const AERIAL = 'aerial imagery';


// splits a `;` list tag into its values
export function tagList(value) {
    return (value || '').split(';').map(s => s.trim()).filter(Boolean);
}


// The imagery and datasets the edits were made with, each ticked if it is in the changeset's tags:
// imagery in `imagery_used`, datasets in `source`. Unticking one takes it out of its tag
export function uiCommitSources(context) {
    const dispatch = d3_dispatch('change');
    let _tags = {};
    let _autoAerial = false;


    function render(selection) {
        const counts = context.history().sourceCounts();
        const groups = [
            { key: 'imagery_used', title: 'commit.sources.imagery', rows: counts.imagery },
            { key: 'source', title: 'commit.sources.data', rows: counts.data }
        ].filter(group => group.rows.length);

        let section = selection.selectAll('.commit-sources')
            .data(groups.length ? [0] : []);
        section.exit().remove();
        const sectionEnter = section.enter()
            .append('div')
            .attr('class', 'modal-section commit-sources');
        sectionEnter.append('h3')
            .call(t.append('commit.sources.title'));
        sectionEnter.append('p')
            .attr('class', 'commit-sources-hint')
            .call(t.append('commit.sources.hint'));
        section = sectionEnter.merge(section);

        let group = section.selectAll('.commit-sources-group')
            .data(groups, d => d.key);
        group.exit().remove();
        const groupEnter = group.enter()
            .append('div')
            .attr('class', 'commit-sources-group');
        groupEnter.append('h4');
        groupEnter.append('ul')
            .attr('class', 'layer-list');
        group = groupEnter.merge(group);
        group.select('h4')
            .each(function(d) {
                this.textContent = '';
                this.appendChild(document.createTextNode(t(d.title) + ' '));
                const code = document.createElement('code');
                code.textContent = d.key;
                this.appendChild(code);
            });

        const items = group.select('ul').selectAll('li')
            .data(d => d.rows.map(row => ({ ...row, key: d.key })), d => d.key + '|' + d.source);
        items.exit().remove();
        const enter = items.enter()
            .append('li');
        const label = enter.append('label');
        label.append('input')
            .attr('type', 'checkbox')
            .on('change', toggle);
        label.append('span')
            .attr('class', 'commit-source-name');
        label.append('span')
            .attr('class', 'commit-source-count');

        const all = enter.merge(items);
        all.select('input')
            .property('checked', isTicked);
        all.classed('active', isTicked);
        all.select('.commit-source-name')
            .text(d => d.source);
        all.select('.commit-source-count')
            .text(d => t('commit.sources.count', { count: d.count, edits: counts.edits }));
    }


    function isTicked(d) {
        return tagList(_tags[d.key]).includes(d.source);
    }


    function toggle(d3_event, d) {
        const values = tagList(_tags[d.key]).filter(value => value !== d.source);
        if (this.checked) values.push(d.source);
        const changed = { [d.key]: values.length ? values.join(';') : undefined };

        // 'aerial imagery' added for the edits stays in `source` while any aerial imagery is ticked
        if (d.key === 'imagery_used' && _autoAerial) {
            const aerial = values.some(name => context.background().isAerialImagery(name));
            const source = tagList(_tags.source).filter(value => value !== AERIAL);
            if (aerial) source.push(AERIAL);
            changed.source = source.length ? source.join(';') : undefined;
        }
        dispatch.call('change', this, changed);
    }


    // whether 'aerial imagery' was added to `source` for the edits, rather than chosen
    render.autoAerial = function(val) {
        if (!arguments.length) return _autoAerial;
        _autoAerial = !!val;
        return render;
    };


    render.tags = function(val) {
        if (!arguments.length) return _tags;
        _tags = val || {};
        return render;
    };


    return utilRebind(render, dispatch, 'on');
}
