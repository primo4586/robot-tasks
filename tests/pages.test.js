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
    const fetchAt = init.indexOf('refreshFromRemote');
    assert.ok(cacheAt !== -1, 'init should read the board cache');
    assert.ok(fetchAt !== -1, 'init should refresh from remote');
    assert.ok(cacheAt < fetchAt, 'init must paint from cache before awaiting the network');
});