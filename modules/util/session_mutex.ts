// A per-domain session mutex backed by a cookie and dead man's
// switch. If the session crashes, the mutex will auto-release
// after 5 seconds.
//
// The cookie holds the id of the session that owns the lock. Browsers slow the timers of background tabs, so the
// cookie can lapse while its owner is still open; the owner takes it back if no other session has claimed it, and
// stops counting itself as locked if one has.

// This accepts a string and returns an object that complies with utilSessionMutexType
export function utilSessionMutex(name: string) {
    const mutex = function() {};
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    var intervalID: number | null;

    function holder() {
        return document.cookie.replace(new RegExp('(?:(?:^|.*;)\\s*' + name + '\\s*\\=\\s*([^;]*).*$)|^.*$'), '$1');
    }

    function renew() {
        // in unit tests, we need to abort if the test has already completed
        if (typeof window === 'undefined') return;

        const current = holder();
        if (current && current !== id) {
            release();
            return;
        }

        var expires = new Date();
        expires.setSeconds(expires.getSeconds() + 5);
        document.cookie = name + '=' + id + '; expires=' + expires.toUTCString() + '; sameSite=strict';
    }

    function release() {
        if (!intervalID) return;
        clearInterval(intervalID);
        intervalID = null;
    }

    mutex.lock = function () {
        if (mutex.locked()) return true;
        if (holder()) return false;
        intervalID = window.setInterval(renew, 4000);
        renew();
        return true;
    };

    mutex.unlock = function () {
        if (!mutex.locked()) return;
        document.cookie = name + '=; expires=Thu, 01 Jan 1970 00:00:00 GMT; sameSite=strict';
        release();
    };

    mutex.locked = function () {
        if (intervalID) renew();
        return !!intervalID;
    };

    return mutex;
}

export interface utilSessionMutex extends ReturnType<typeof utilSessionMutex> {};
