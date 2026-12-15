import { vi } from 'vitest';

vi.mock('../../../config/id.js', async (importOriginal) => ({
    ...(await importOriginal<object>()),
    stravaHeatUrl: 'https://heat.example.com'
}));

// the test setup has already loaded iD, and this module with it, before the mock above
vi.resetModules();
const { stravaPass } = await import('../../../modules/renderer/strava_pass');

function connection(token: string | null) {
    return { authenticated: () => !!token, getAccessToken: () => token, on: () => {} };
}

function respond(status: number, body: unknown) {
    const fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
    vi.stubGlobal('fetch', fetch);
    return fetch;
}

const later = new Date(Date.now() + 12 * 3600_000).toISOString();

describe('stravaPass', () => {
    beforeEach(() => stravaPass.reset());
    afterEach(() => {
        vi.unstubAllGlobals();
        stravaPass.reset();
    });

    it('asks people to sign in when they are signed out', async () => {
        stravaPass.init(() => connection(null));
        await stravaPass.refresh();
        expect(stravaPass.current()).toBeNull();
        expect(stravaPass.problem()).toEqual({ key: 'background.heatmap.pass.signed_out' });
    });

    it('gets a pass with the OpenStreetMap token and keeps it', async () => {
        const fetch = respond(200, { pass: '111.2000000000.sig', uid: 111, expires: later });
        stravaPass.init(() => connection('token-aaaaaaaa'));
        await stravaPass.refresh();
        expect(fetch).toHaveBeenCalledWith('https://heat.example.com/auth',
            { method: 'POST', headers: { authorization: 'Bearer token-aaaaaaaa' } });
        expect(stravaPass.current()).toBe('111.2000000000.sig');
        expect(stravaPass.problem()).toBeNull();

        // a second refresh uses the pass it has
        await stravaPass.refresh();
        expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('does not reuse a pass after someone else signs in', async () => {
        respond(200, { pass: '111.2000000000.sig', uid: 111, expires: later });
        stravaPass.init(() => connection('token-aaaaaaaa'));
        await stravaPass.refresh();

        const fetch = respond(200, { pass: '222.2000000000.sig', uid: 222, expires: later });
        stravaPass.init(() => connection('token-bbbbbbbb'));
        expect(stravaPass.current()).toBeNull();
        await stravaPass.refresh();
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(stravaPass.current()).toBe('222.2000000000.sig');
    });

    it('says how many changesets are needed when the server refuses', async () => {
        respond(403, { reason: 'changesets', changesets: 4, needed: 10 });
        stravaPass.init(() => connection('token-aaaaaaaa'));
        await stravaPass.refresh();
        expect(stravaPass.current()).toBeNull();
        expect(stravaPass.problem()).toEqual({ key: 'background.heatmap.pass.changesets', params: { count: 4, needed: 10 } });
    });

    it('says the heatmap is unavailable when the server is closed to the user', async () => {
        respond(403, { reason: 'closed', changesets: 40, needed: 10 });
        stravaPass.init(() => connection('token-aaaaaaaa'));
        await stravaPass.refresh();
        expect(stravaPass.problem()).toEqual({ key: 'background.heatmap.pass.closed' });
    });

    it('reports a server it can\'t reach', async () => {
        vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('offline'))));
        stravaPass.init(() => connection('token-aaaaaaaa'));
        await stravaPass.refresh();
        expect(stravaPass.problem()).toEqual({ key: 'background.heatmap.pass.error' });
    });
});
