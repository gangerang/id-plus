import { asyncPrefs, prefs } from '../core/preferences';
import { t } from '../core/localizer';
import { RESCUED, removeBackup, saveBackup, thisSession as session } from '../core/edit_backups';
import { uiRestore } from './restore';

const BACKUP_EVERY_MS = 30 * 1000;
const CHECK_EVERY_MS = 3000;


// Keeps a backup of this session's unsaved edits, and warns when the edits aren't being saved in the browser:
// another tab holds the lock that lets one tab save, edits from an earlier session are still waiting to be
// restored, or the browser refused to store them.
export function uiEditSafety(context) {
    let _dirty = false;
    let _storageError = false;
    let _banner = null;


    function backup() {
        const history = context.history();
        if (!_dirty || context.inIntro() || !history.hasChanges()) return;
        _dirty = false;
        const json = history.toJSON();
        if (!json) return;
        saveBackup(session, json.index, json).catch(err => {
            console.error(err);
            _dirty = true;
        });
    }


    // this tab has just got the lock another tab held: keep that tab's saved edits as a backup before these replace them
    async function takeOver() {
        if (prefs('has_saved_history')) {
            const saved = await asyncPrefs.get('saved_history');
            if (saved) await saveBackup(RESCUED + Date.now().toString(36), saved.index, saved);
        }
        context.history().save();
    }


    function problem() {
        const history = context.history();
        if (context.inIntro()) return null;
        if (history.takeLock() && history.hasChanges()) takeOver().catch(err => console.error(err));
        if (history.hasRestorableChanges()) return 'restore_pending';
        if (!history.hasChanges()) return null;
        if (!history.locked()) return 'other_tab';
        if (_storageError) return 'storage';
        return null;
    }


    function render() {
        if (!_banner) return;
        const key = problem();
        _banner.classed('hide', !key);
        if (!key) return;

        _banner.selectAll('*').remove();
        _banner.append('span')
            .attr('class', 'edit-safety-message')
            .call(t.append('edit_safety.' + key));
        if (key === 'restore_pending') {
            _banner.append('button')
                .attr('class', 'edit-safety-action')
                .call(t.append('edit_safety.choose'))
                .on('click', () => context.container().call(uiRestore(context)));
        }
    }


    return function(selection) {
        _banner = selection
            .append('div')
            .attr('class', 'edit-safety-warning hide')
            .attr('role', 'alert');

        const history = context.history();
        history.on('change.edit-safety', () => {
            _dirty = true;
            render();
        });
        history.on('restore.edit-safety', () => {
            _dirty = true;
            render();
        });
        history.on('storage_error.edit-safety', () => {
            _storageError = true;
            render();
        });
        context.uploader()
            .on('resultSuccess.edit-safety', () => {
                _dirty = false;
                removeBackup(session).catch(err => console.error(err));
            });

        window.setInterval(backup, BACKUP_EVERY_MS);
        window.setInterval(render, CHECK_EVERY_MS);
        window.addEventListener('pagehide', backup);
        render();
    };
}
