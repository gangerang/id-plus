import { t, localizer } from '../../core/localizer';
import { RESCUED, listBackups, onBackupsChange, thisSession } from '../../core/edit_backups';
import { modeBrowse } from '../../modes/browse';
import { uiSection } from '../section';


// The backups of unsaved edits kept in this browser, newest first, each of which can be loaded back
export function uiSectionEditBackups(context) {
    const section = uiSection('edit-backups', context)
        .label(() => t.append('edit_backups.title'))
        .disclosureContent(renderDisclosureContent)
        .expandedByDefault(false);

    let _backups = null;
    let _loadedAt = 0;
    onBackupsChange(() => {
        if (_backups !== null) load();
    });


    function load() {
        _loadedAt = Date.now();
        listBackups()
            .then(backups => {
                _backups = backups;
                section.reRender();
            })
            .catch(err => {
                console.error(err);
                _backups = [];
                section.reRender();
            });
    }


    function restore(backup) {
        const history = context.history();
        if (history.hasChanges() && !window.confirm(t('edit_backups.replace'))) return;
        context.enter(modeBrowse(context));
        history.fromJSON(backup.history, true);
        context.ui().flash
            .duration(3000)
            .label(t.append('edit_backups.restored', { count: backup.edits }))();
    }


    function renderDisclosureContent(selection) {
        if (Date.now() - _loadedAt > 5000) load();

        selection.selectAll('.edit-backups-hint')
            .data([0])
            .enter()
            .append('p')
            .attr('class', 'edit-backups-hint')
            .call(t.append('edit_backups.description'));

        let list = selection.selectAll('ul.edit-backups-list')
            .data([0]);
        list = list.enter()
            .append('ul')
            .attr('class', 'layer-list edit-backups-list')
            .merge(list);

        const items = list.selectAll('li')
            .data(_backups || [], d => d.session + d.time);
        items.exit().remove();
        const enter = items.enter()
            .append('li')
            .attr('class', 'edit-backup');
        enter.append('span')
            .attr('class', 'edit-backup-label')
            .text(d => {
                const item = t('edit_backups.item', {
                    when: new Date(d.time).toLocaleString(localizer.localeCode(), {
                        weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'
                    }),
                    count: d.edits
                });
                if (d.session === thisSession) return item + ' ' + t('edit_backups.this_tab');
                if (d.session.startsWith(RESCUED)) return item + ' ' + t('edit_backups.other_tab');
                return item;
            });
        enter.append('button')
            .attr('class', 'edit-backup-restore')
            .call(t.append('edit_backups.restore'))
            .on('click', (d3_event, d) => restore(d));

        selection.selectAll('.edit-backups-empty')
            .data(_backups && !_backups.length ? [0] : [])
            .join('p')
            .attr('class', 'edit-backups-empty')
            .call(sel => sel.selectAll('*').remove())
            .text(t('edit_backups.none'));

        selection.selectAll('.edit-backups-refresh')
            .data([0])
            .enter()
            .append('button')
            .attr('class', 'edit-backups-refresh button-link')
            .call(t.append('edit_backups.refresh'))
            .on('click', load);
    }

    return section;
}
