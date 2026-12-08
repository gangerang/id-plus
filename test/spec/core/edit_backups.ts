import { MAX_BACKUPS, MAX_BACKUP_AGE_MS, pruneBackups, withBackup, type EditBackup } from '../../../modules/core/edit_backups';

const backup = (session: string, time: number): EditBackup => ({ session, time, edits: 1, history: {} });

describe('edit backups', () => {
    const now = Date.UTC(2026, 11, 9);

    it('keeps one copy per session, replacing it as the session goes on', () => {
        let backups = withBackup([], backup('a', now - 2000), now);
        backups = withBackup(backups, backup('b', now - 1000), now);
        backups = withBackup(backups, backup('a', now), now);
        expect(backups.map(b => [b.session, b.time])).toEqual([['a', now], ['b', now - 1000]]);
    });

    it('drops copies older than a week', () => {
        const backups = pruneBackups([backup('old', now - MAX_BACKUP_AGE_MS - 1), backup('new', now - 1000)], now);
        expect(backups.map(b => b.session)).toEqual(['new']);
    });

    it('keeps only the newest sessions', () => {
        const many = Array.from({ length: MAX_BACKUPS + 3 }, (_, i) => backup('s' + i, now - i * 1000));
        const backups = pruneBackups(many, now);
        expect(backups).toHaveLength(MAX_BACKUPS);
        expect(backups[0].session).toBe('s0');
    });

    it('doesn\'t push out a lost session when a new one starts', () => {
        let backups = [backup('lost', now - 60 * 60 * 1000)];
        for (let i = 0; i < 20; i++) backups = withBackup(backups, backup('new', now - 1000 + i), now);
        expect(backups.map(b => b.session)).toEqual(['new', 'lost']);
    });
});
