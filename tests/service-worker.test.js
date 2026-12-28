'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadServiceWorker() {
    const listeners = {};
    const notifications = [];
    const focused = [];
    const self = {
        location: { origin: 'https://primo4586.github.io' },
        addEventListener: (type, handler) => { listeners[type] = handler; },
        registration: {
            scope: 'https://primo4586.github.io/robot-tasks/',
            showNotification: (title, options) => {
                notifications.push({ title, options });
                return Promise.resolve();
            },
        },
        clients: {
            matchAll: async () => [{ url: 'https://primo4586.github.io/robot-tasks/', focus: () => focused.push(true) }],
            openWindow: () => { throw new Error('an existing page should be focused'); },
        },
    };
    const source = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
    vm.runInNewContext(source, {
        self,
        caches: { open: async () => ({ addAll: async () => {} }), keys: async () => [] },
        URL,
        Response,
        fetch: async () => ({ ok: true, clone: () => ({}) }),
    });
    return { listeners, notifications, focused };
}

test('service worker shows only generic push copy and focuses the app on click', async () => {
    const { listeners, notifications, focused } = loadServiceWorker();
    let wait;
    listeners.push({
        data: { json: () => ({ kind: 'deadline', taskTitle: 'must not be shown' }) },
        waitUntil: promise => { wait = promise; },
    });
    await wait;
    assert.strictEqual(notifications[0].title, 'Primo · משימות');
    assert.strictEqual(notifications[0].options.body, 'יש לך משימה שמתקרבת למועד היעד.');
    assert.ok(!JSON.stringify(notifications[0]).includes('must not be shown'));

    listeners.notificationclick({
        notification: { close() {} },
        waitUntil: promise => { wait = promise; },
    });
    await wait;
    assert.deepStrictEqual(focused, [true]);
});
