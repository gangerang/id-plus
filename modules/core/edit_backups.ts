import { del, get, set } from 'idb-keyval';

// Copies of unsaved edits, kept in the browser apart from iD's own saved history: one per editing session, updated
// as the edits change, so a session's last edits survive whatever happens to iD's copy. Only uploading them
// removes a session's copy.

const KEY = 'edit_backups';
export const MAX_BACKUPS = 10;
export const MAX_BACKUP_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// backups rescued from another tab's saved edits have ids starting with this
export const RESCUED = 'saved-';

// the id of this tab's editing session
export const thisSession = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);

export interface EditBackup {
    // the editing session the edits came from
    session: string;
    time: number;
    // how many edits there are to undo
    edits: number;
    // iD's serialised history
    history: unknown;
}


// newest first, without any older than a week, and at most MAX_BACKUPS
export function pruneBackups(backups: EditBackup[], now: number): EditBackup[] {
    return backups
        .filter(b => now - b.time <= MAX_BACKUP_AGE_MS)
        .sort((a, b) => b.time - a.time)
        .slice(0, MAX_BACKUPS);
}


// `backups` with the copy for `backup.session` replaced by `backup`
export function withBackup(backups: EditBackup[], backup: EditBackup, now: number): EditBackup[] {
    return pruneBackups(backups.filter(b => b.session !== backup.session).concat([backup]), now);
}


let _queue: Promise<unknown> = Promise.resolve();
const _listeners = new Set<() => void>();

// calls `listener` whenever this tab changes the backups
export function onBackupsChange(listener: () => void) {
    _listeners.add(listener);
}

// one change at a time, so two quick saves can't lose each other's copy
function update(change: (backups: EditBackup[]) => EditBackup[]): Promise<void> {
    const next = _queue.then(async () => {
        const backups = (await get<EditBackup[]>(KEY)) || [];
        await set(KEY, change(backups));
        _listeners.forEach(listener => listener());
    });
    _queue = next.catch(() => {});
    return next;
}


export function listBackups(): Promise<EditBackup[]> {
    return get<EditBackup[]>(KEY).then(backups => pruneBackups(backups || [], Date.now()));
}


export function saveBackup(session: string, edits: number, history: unknown): Promise<void> {
    const now = Date.now();
    return update(backups => withBackup(backups, { session, time: now, edits, history }, now));
}


export function removeBackup(session: string): Promise<void> {
    return update(backups => backups.filter(b => b.session !== session));
}


export function clearBackups(): Promise<void> {
    return del(KEY).then(() => _listeners.forEach(listener => listener()));
}
