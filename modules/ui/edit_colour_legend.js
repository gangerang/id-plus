import { debounce } from 'es-toolkit';

import { t } from '../core/localizer';
import {
    AGE_BUCKETS, MINE_COLOUR, OTHER_EDITORS_COLOUR, RECENT_COLOUR, RECENT_DAYS, EDITOR_COLOURS, editorColours
} from '../renderer/edit_colours';

const MAX_EDITORS = EDITOR_COLOURS.length;


// What the colours mean when the map colours features by their edit history
export function uiEditColourLegend(context) {
    let _legend = null;


    function rows() {
        const map = context.map();
        switch (map.colourBy()) {
            case 'mine':
                return [{
                    colour: MINE_COLOUR,
                    text: t(map.myUID() ? 'colour_by.legend.mine' : 'colour_by.legend.mine_logged_out')
                }];
            case 'age':
                return AGE_BUCKETS.map((bucket, i) => ({
                    colour: bucket.colour,
                    text: bucket.years === Infinity ?
                        t('colour_by.legend.age_older', { count: AGE_BUCKETS[i - 1].years }) :
                        t('colour_by.legend.age', { count: bucket.years })
                }));
            case 'recent':
                return [{ colour: RECENT_COLOUR, text: t('colour_by.legend.recent'), days: true }];
            case 'editor': {
                const editors = map.editorsInView();
                if (!editors.length) return [{ text: t('colour_by.legend.editors_none') }];
                const colours = editorColours(editors);
                const shown = editors.slice(0, MAX_EDITORS).map(editor => ({
                    colour: colours.get(editor.uid),
                    text: editor.user,
                    count: editor.count
                }));
                if (editors.length > MAX_EDITORS) {
                    const rest = editors.slice(MAX_EDITORS).reduce((sum, editor) => sum + editor.count, 0);
                    shown.push({
                        colour: OTHER_EDITORS_COLOUR,
                        text: t('colour_by.legend.editors_more', { count: editors.length - MAX_EDITORS }),
                        count: rest
                    });
                }
                return shown;
            }
            default:
                return [];
        }
    }


    function render() {
        if (!_legend) return;
        const data = rows();
        _legend.classed('hide', !data.length);

        const items = _legend.selectAll('.edit-colour-legend-row')
            .data(data);
        items.exit().remove();
        const enter = items.enter()
            .append('div')
            .attr('class', 'edit-colour-legend-row');
        enter.append('span')
            .attr('class', 'edit-colour-swatch');
        enter.append('span')
            .attr('class', 'edit-colour-text');
        enter.append('span')
            .attr('class', 'edit-colour-count');

        const all = enter.merge(items);
        all.select('.edit-colour-swatch')
            .classed('hide', d => !d.colour)
            .style('background', d => d.colour || null);
        all.select('.edit-colour-text')
            .text(d => d.text);
        all.select('.edit-colour-count')
            .text(d => d.count ? String(d.count) : '');

        const select = all.selectAll('select.edit-colour-days')
            .data(d => d.days ? [d] : []);
        select.exit().remove();
        select.enter()
            .append('select')
            .attr('class', 'edit-colour-days')
            .on('change', function() {
                context.map().recentDays(Number(this.value));
            })
            .selectAll('option')
            .data(RECENT_DAYS)
            .enter()
            .append('option')
            .attr('value', d => d)
            .text(d => t('colour_by.legend.days', { count: d }));
        all.selectAll('select.edit-colour-days')
            .property('value', context.map().recentDays());
    }


    return function(selection) {
        _legend = selection
            .append('div')
            .attr('class', 'edit-colour-legend hide');

        const later = debounce(render, 250);
        context.map()
            .on('drawn.edit-colour-legend', () => {
                if (context.map().colourBy() !== 'none') later();
            })
            .on('changeHighlighting.edit-colour-legend', render);
        context.connection()?.on('change.edit-colour-legend', render);
        render();
    };
}
