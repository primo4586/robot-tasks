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