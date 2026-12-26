'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadShared(fetchImpl) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'shared.js'), 'utf8');
    const sandbox = { fetch: fetchImpl };
    vm.runInNewContext(
        src + '\n;globalThis.__api = { newId, formatDate, isOverdue, isDueSoon, apiPost, normalizeRow, urgencyRank, sortTasks, createBoardCache, DEFAULT_SUBTEAMS };',
        sandbox
    );
    return sandbox.__api;
}

function fakeStorage(seed) {
    const store = new Map(seed || []);
    return {
        getItem: k => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, v),
    };
}

function localISO(d) {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function daysFromNow(n) {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return localISO(d);
}

test('formatDate renders day and year', () => {
    const api = loadShared();
    const s = api.formatDate('2027-01-15');
    assert.match(s, /2027/);
    assert.match(s, /15/);
});

test('isOverdue: only undone tasks with a past deadline', () => {
    const api = loadShared();
    assert.strictEqual(api.isOverdue({ deadline: daysFromNow(-1), done: false }), true);
    assert.strictEqual(api.isOverdue({ deadline: daysFromNow(0), done: false }), false);
    assert.strictEqual(api.isOverdue({ deadline: daysFromNow(3), done: false }), false);
    assert.strictEqual(api.isOverdue({ deadline: daysFromNow(-1), done: true }), false);
    assert.strictEqual(api.isOverdue({ deadline: null, done: false }), false);
});

test('isDueSoon: within three days, never for done tasks', () => {
    const api = loadShared();
    assert.strictEqual(api.isDueSoon({ deadline: daysFromNow(1), done: false }), true);
    assert.strictEqual(api.isDueSoon({ deadline: daysFromNow(3), done: false }), true);
    assert.strictEqual(api.isDueSoon({ deadline: daysFromNow(10), done: false }), false);
    assert.strictEqual(api.isDueSoon({ deadline: daysFromNow(1), done: true }), false);
    assert.strictEqual(api.isDueSoon({ deadline: null, done: false }), false);
});

test('newId returns unique strings', () => {
    const api = loadShared();
    const a = api.newId();
    const b = api.newId();
    assert.strictEqual(typeof a, 'string');
    assert.notStrictEqual(a, b);
});

test('apiPost resolves data, throws on HTTP error and on error payload', async () => {
    const ok = loadShared(async () => ({ ok: true, json: async () => ({ subteams: [] }) }));
    assert.deepStrictEqual(await ok.apiPost({ action: 'board' }), { subteams: [] });

    const bad = loadShared(async () => ({ ok: false, status: 500 }));
    await assert.rejects(bad.apiPost({}), /HTTP 500/);

    const errPayload = loadShared(async () => ({ ok: true, json: async () => ({ error: 'no_sheet' }) }));
    await assert.rejects(errPayload.apiPost({}), /no_sheet/);
});

test('normalizeRow coerces sheet strings to stable types', () => {
    const api = loadShared();
    const row = api.normalizeRow({ id: 7, subteam_id: 'm', title: 'x', deadline: '', done: 1, sort: '3' });
    assert.strictEqual(row.id, '7');
    assert.strictEqual(row.subteam_id, 'm');
    assert.strictEqual(row.title, 'x');
    assert.strictEqual(row.deadline, null);
    assert.strictEqual(row.done, true);
    assert.strictEqual(row.sort, 3);
});

test('sortTasks orders overdue, soon, later, no-deadline, done last; input untouched', () => {
    const api = loadShared();
    const tasks = [
        { id: 'done', deadline: '2020-01-01', done: true, sort: 0 },
        { id: 'none', deadline: null, done: false, sort: 0 },
        { id: 'far', deadline: '2027-06-01', done: false, sort: 0 },
        { id: 'soon', deadline: daysFromNow(1), done: false, sort: 0 },
        { id: 'over', deadline: daysFromNow(-2), done: false, sort: 0 },
    ];
    const order = api.sortTasks(tasks).map(t => t.id);
    assert.deepStrictEqual(order, ['over', 'soon', 'far', 'none', 'done']);
    assert.deepStrictEqual(tasks.map(t => t.id), ['done', 'none', 'far', 'soon', 'over']);
});

test('board cache round-trips subteams and tasks', () => {
    const api = loadShared();
    const cache = api.createBoardCache(fakeStorage(), 'k');
    assert.strictEqual(cache.read(), null, 'empty cache reads as null');
    cache.write({
        subteams: [{ id: 'm', name: 'מכניקה' }],
        tasks: { m: [{ id: '1', title: 'לבדוק', done: false, sort: 0 }] },
    });
    const back = cache.read();
    assert.strictEqual(back.subteams.length, 1);
    assert.strictEqual(back.subteams[0].name, 'מכניקה');
    assert.strictEqual(back.tasks.m[0].title, 'לבדוק');
});

test('corrupt cache reads as null instead of throwing', () => {
    const api = loadShared();
    const cache = api.createBoardCache(fakeStorage([['k', '{not-json']]), 'k');
    assert.strictEqual(cache.read(), null);
});

test('legacy plain-array cache upgrades with default subteams', () => {
    const api = loadShared();
    const cache = api.createBoardCache(fakeStorage([['k', JSON.stringify([{ id: '1', title: 'x' }])]]), 'k');
    const back = cache.read();
    assert.strictEqual(back.subteams.length, api.DEFAULT_SUBTEAMS.length);
    assert.strictEqual(back.subteams[0].name, api.DEFAULT_SUBTEAMS[0].name);
    assert.strictEqual(back.tasks.length, 1);
    assert.strictEqual(back.tasks[0].title, 'x');
});