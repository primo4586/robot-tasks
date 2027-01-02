'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('index.html is Hebrew RTL and loads shared.js before app.js', () => {
    const html = read('index.html');
    assert.match(html, /<html lang="he" dir="rtl">/);
    const shared = html.indexOf('shared.js?v=');
    const app = html.indexOf('app.js?v=');
    assert.ok(shared !== -1, 'shared.js reference missing');
    assert.ok(app !== -1, 'app.js reference missing');
    assert.ok(shared < app, 'shared.js must load before app.js');
    assert.match(html, /styles\.css\?v=/);
});

test('label management button opens the separate catalog dialog', () => {
    const html = read('index.html');
    assert.match(html, /id="label-picker-btn"[^>]*aria-haspopup="dialog"[^>]*>ניהול תגיות<\/button>/);
    assert.match(html, /id="label-picker-modal" class="modal label-picker-modal"/);
});

test('dashboard.html is Hebrew RTL and loads shared.js before dashboard.js', () => {
    const html = read('dashboard.html');
    assert.match(html, /<html lang="he" dir="rtl">/);
    const shared = html.indexOf('shared.js?v=');
    const dash = html.indexOf('dashboard.js?v=');
    assert.ok(shared !== -1, 'shared.js reference missing');
    assert.ok(dash !== -1, 'dashboard.js reference missing');
    assert.ok(shared < dash, 'shared.js must load before dashboard.js');
    assert.match(html, /styles\.css\?v=/);
});

test('pure logic lives in shared.js, not duplicated in the page scripts', () => {
    const app = read('app.js');
    const dash = read('dashboard.js');
    for (const fn of ['function normalizeRow', 'function sortTasks', 'function formatDate', 'function isOverdue']) {
        assert.ok(!app.includes(fn), fn + ' should live in shared.js only');
        assert.ok(!dash.includes(fn), fn + ' should live in shared.js only');
    }
});

test('every asset on a page shares one cache version', () => {
    for (const f of ['index.html', 'dashboard.html']) {
        const versions = [...read(f).matchAll(/\?v=(\d+)/g)].map(m => m[1]);
        assert.ok(versions.length >= 3, f + ' should reference versioned assets');
        assert.strictEqual(new Set(versions).size, 1, f + ' asset versions differ, bump them together');
    }
});

test('pages preconnect to the Apps Script hosts so the first fetch starts early', () => {
    for (const f of ['index.html', 'dashboard.html']) {
        const html = read(f);
        assert.match(html, /<link rel="preconnect" href="https:\/\/script\.google\.com" crossorigin>/);
        assert.match(html, /<link rel="preconnect" href="https:\/\/script\.googleusercontent\.com" crossorigin>/);
    }
});

test('Google Fonts CSS never blocks first paint', () => {
    for (const f of ['index.html', 'dashboard.html']) {
        const html = read(f);
        const withScripts = html.replace(/<noscript>[\s\S]*?<\/noscript>/g, '');
        const blocking = [...withScripts.matchAll(/<link\b[^>]*>/g)]
            .map(m => m[0])
            .filter(tag => /fonts\.googleapis\.com/.test(tag) && /rel="stylesheet"/.test(tag));
        assert.deepStrictEqual(blocking, [], f + ' has a render-blocking Google Fonts stylesheet');
        assert.match(html, /<link rel="preload" as="style" href="https:\/\/fonts\.googleapis\.com\/css2\?family=Heebo:/);
        assert.match(html, /<noscript><link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2\?family=Heebo:/);
    }
});

test('app.js paints the cached board before the first remote fetch', () => {
    const app = read('app.js');
    const init = app.slice(app.indexOf('async function init'));
    const cacheAt = init.indexOf('Local.read()');
    const syncAt = init.indexOf('syncNow');
    assert.ok(cacheAt !== -1, 'init should read the board cache');
    assert.ok(syncAt !== -1, 'init should sync with remote');
    assert.ok(cacheAt < syncAt, 'init must paint from cache before awaiting the network');
});

test('Enter in a subtask field adds and focuses the next subtask', () => {
    const app = read('app.js');
    const handler = app.slice(app.indexOf("input.addEventListener('keydown'"));
    assert.match(handler, /modalSubtasks\.splice\(i \+ 1, 0, \{ done: false, text: '', assignee: '' \}\)/);
    assert.match(handler, /e\.stopPropagation\(\)/);
    assert.match(handler, /document\.querySelectorAll\('#subtask-rows input\[type="text"\]'\)\[i \+ 1\]\.focus\(\)/);
});

test('service worker shell is complete and matches the page asset version', () => {
    const pages = ['index.html', 'dashboard.html'];
    const versions = new Set();
    for (const f of pages) {
        for (const m of read(f).matchAll(/\?v=(\d+)/g)) versions.add(m[1]);
    }
    assert.strictEqual(versions.size, 1);
    const sw = read('sw.js');
    const swVersion = (sw.match(/const SW_VERSION = (\d+);/) || [])[1];
    assert.strictEqual(swVersion, [...versions][0], 'SW_VERSION must match the page asset version');
    for (const asset of ['index.html', 'dashboard.html', 'logo.png']) {
        assert.ok(sw.includes("'" + asset + "'"), 'sw.js shell list missing ' + asset);
    }
    for (const asset of ['styles.css', 'shared.js', 'app.js', 'dashboard.js']) {
        assert.ok(sw.includes("'" + asset + "?v=' + SW_VERSION"), 'sw.js shell list missing ' + asset);
    }
});

test('offline writes are queued and synced when the connection returns', () => {
    const app = read('app.js');
    assert.match(app, /function readQueue\(/);
    assert.match(app, /function flushPending\(/);
    assert.match(app, /function syncNow\(/);
    assert.match(app, /addEventListener\('online'/);
    assert.match(read('dashboard.js'), /addEventListener\('online'/);
    assert.match(read('shared.js'), /serviceWorker\.register\('sw\.js'/);
    assert.ok(!read('index.html').includes('offline-note'), 'no offline warning banner');
    assert.ok(!app.includes('disabled = offline'), 'offline must not disable controls');
});