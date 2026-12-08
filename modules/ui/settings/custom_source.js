import { dispatch as d3_dispatch } from 'd3-dispatch';

import { t } from '../../core/localizer';
import { uiConfirm } from '../confirm';
import { utilNoAuto, utilRebind } from '../../util';
import { utilIsPMTiles, utilIsVectorTileTemplate } from '../../util/pmtiles';
import { VECTOR_DEFAULT_COLOR } from '../../renderer/maplibre_styles';


// Modal for adding, editing or deleting a saved custom background or overlay
export function uiSettingsCustomSource(context) {
    var dispatch = d3_dispatch('change');
    var _source = null;
    var _overlay = false;

    function render(selection) {
        var def = _source ? _source.definition() : { overlay: _overlay };
        var modal = uiConfirm(selection).okButton();

        modal
            .classed('settings-modal settings-custom-source', true);

        modal.select('.modal-section.header')
            .append('h3')
            .call(t.append(_source ? 'settings.custom_source.edit_header' : 'settings.custom_source.add_header'));

        var form = modal.select('.modal-section.message-text');

        form
            .append('p')
            .attr('class', 'custom-source-disclaimer')
            .call(t.append('settings.custom_background.instructions.license_disclaimer'))
            .append('a')
            .attr('target', '_blank')
            .attr('href', t('settings.custom_background.instructions.license_faq_url'))
            .call(t.append('settings.custom_background.instructions.license_faq'));

        function field(key, klass, build) {
            var wrap = form.append('label')
                .attr('class', 'custom-source-field ' + klass);
            wrap.append('span')
                .attr('class', 'custom-source-label')
                .call(t.append('settings.custom_source.' + key));
            build(wrap);
        }

        field('type', 'field-type-wrap', function(wrap) {
            var select = wrap.append('select')
                .attr('class', 'field-type');
            select.append('option')
                .attr('value', 'background')
                .call(t.append('settings.custom_source.type_background'));
            select.append('option')
                .attr('value', 'overlay')
                .call(t.append('settings.custom_source.type_overlay'));
            select.property('value', def.overlay ? 'overlay' : 'background');
        });

        field('name', 'field-name-wrap', function(wrap) {
            wrap.append('input')
                .attr('type', 'text')
                .attr('class', 'field-name')
                .attr('placeholder', t('settings.custom_source.name_placeholder'))
                .call(utilNoAuto)
                .property('value', def.name || '');
        });

        field('template', 'field-template-wrap', function(wrap) {
            wrap.append('textarea')
                .attr('class', 'field-template')
                .attr('placeholder', 'https://tile.openstreetmap.org/{zoom}/{x}/{y}.png')
                .call(utilNoAuto)
                .property('value', def.template || '')
                .on('input', updateSaveButton);
            wrap.append('span')
                .attr('class', 'custom-source-hint')
                .call(t.append('settings.custom_source.template_hint'));
        });

        field('color', 'field-color-wrap', function(wrap) {
            wrap.append('input')
                .attr('type', 'color')
                .attr('class', 'field-color')
                .property('value', def.color || VECTOR_DEFAULT_COLOR);
            wrap.append('span')
                .attr('class', 'custom-source-hint')
                .call(t.append('settings.custom_source.color_hint'));
        });

        var zoomRow = form.append('div')
            .attr('class', 'custom-source-row');

        [['min_zoom', 'field-min-zoom', def.minZoom], ['max_zoom', 'field-max-zoom', def.maxZoom]]
            .forEach(function(item) {
                var wrap = zoomRow.append('label')
                    .attr('class', 'custom-source-field');
                wrap.append('span')
                    .attr('class', 'custom-source-label')
                    .call(t.append('settings.custom_source.' + item[0]));
                wrap.append('input')
                    .attr('type', 'number')
                    .attr('min', 0)
                    .attr('max', 24)
                    .attr('class', item[1])
                    .property('value', item[2] ?? '');
            });

        field('record_as', 'field-record-as-wrap', function(wrap) {
            var select = wrap.append('select')
                .attr('class', 'field-record-as');
            ['', 'aerial', 'imagery', 'data'].forEach(function(kind) {
                select.append('option')
                    .attr('value', kind)
                    .call(t.append('settings.custom_source.record_as_' + (kind || 'auto')));
            });
            select.property('value', def.recordAs || '');
            wrap.append('span')
                .attr('class', 'custom-source-hint')
                .call(t.append('settings.custom_source.record_as_hint'));
        });

        field('attribution', 'field-attribution-wrap', function(wrap) {
            wrap.append('input')
                .attr('type', 'text')
                .attr('class', 'field-attribution')
                .attr('placeholder', t('settings.custom_source.attribution_placeholder'))
                .call(utilNoAuto)
                .property('value', def.attribution || '');
        });


        var buttonSection = modal.select('.modal-section.buttons');

        if (_source) {
            buttonSection
                .insert('button', '.ok-button')
                .attr('class', 'button delete-button secondary-action')
                .call(t.append('settings.custom_source.delete'))
                .on('click', clickDelete);
        }

        buttonSection
            .insert('button', '.ok-button')
            .attr('class', 'button cancel-button secondary-action')
            .call(t.append('confirm.cancel'))
            .on('click', function() {
                this.blur();
                modal.close();
            });

        buttonSection.select('.ok-button')
            .on('click.save', clickSave);

        updateSaveButton();


        function value(klass) {
            return (form.select(klass).property('value') || '').trim();
        }

        function zoomValue(klass) {
            var n = parseInt(value(klass), 10);
            return isNaN(n) ? undefined : Math.max(0, Math.min(24, n));
        }

        function updateSaveButton() {
            buttonSection.select('.ok-button')
                .attr('disabled', value('.field-template') ? null : true);
        }

        function clickSave() {
            var template = value('.field-template');
            if (!template) return;

            var color = value('.field-color');
            var saved = context.background().saveUserSource({
                id: _source ? _source.id : undefined,
                name: value('.field-name'),
                template: template,
                overlay: value('.field-type') === 'overlay',
                minZoom: zoomValue('.field-min-zoom'),
                maxZoom: zoomValue('.field-max-zoom'),
                attribution: value('.field-attribution') || undefined,
                recordAs: value('.field-record-as') || undefined,
                color: (utilIsPMTiles(template) || utilIsVectorTileTemplate(template)) && color !== VECTOR_DEFAULT_COLOR ? color : undefined
            });
            this.blur();
            modal.close();
            dispatch.call('change', this, saved);
        }

        function clickDelete() {
            context.background().removeUserSource(_source.id);
            this.blur();
            modal.close();
            dispatch.call('change', this, null);
        }
    }

    // pass a saved source to edit it, or null to add a new one
    render.source = function(val) {
        _source = val || null;
        return render;
    };

    // default type when adding a new source
    render.overlay = function(val) {
        _overlay = !!val;
        return render;
    };

    return utilRebind(render, dispatch, 'on');
}
