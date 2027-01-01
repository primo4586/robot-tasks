'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadShared(fetchImpl) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'shared.js'), 'utf8');
    const sandbox = { fetch: fetchImpl, AbortController, setTimeout, clearTimeout };
    vm.runInNewContext(
        src + '\n;globalThis.__api = { newId, formatDate, isOverdue, isDueSoon, apiPost, notificationErrorMessage, normalizeRow, normalizeLabels, normalizePeople, urgencyRank, sortTasks, createBoardCache, descriptionToHtml, htmlToMd, parseSubtasks, serializeSubtasks, renameAssigneeInSubtasks, parseTags, parseTagColors, parseTagEntries, serializeTagEntries, renameTagEntries, mergeLabelCatalog, TAG_COLORS };',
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

test('formatDate shows an unparseable deadline as typed instead of Invalid Date', () => {
    const api = loadShared();
    assert.strictEqual(api.formatDate('2027-13-01'), '2027-13-01');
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

test('apiPost aborts a request that never answers', async () => {
    const hang = (url, opts) => new Promise((resolve, reject) => {
        opts.signal.addEventListener('abort', () => reject(opts.signal.reason));
    });
    const api = loadShared(hang);
    await assert.rejects(api.apiPost({ action: 'board' }, 20), /abort/i);
});

test('notification setup failures identify the failing stage and tell the user what to fix', () => {
    const { notificationErrorMessage } = loadShared();
    assert.match(notificationErrorMessage({ message: 'unknown_action' }), /Code\.gs/);
    assert.match(notificationErrorMessage({ message: 'push_not_configured' }), /Cloudflare Worker/);
    assert.match(notificationErrorMessage({ name: 'InvalidAccessError' }), /VAPID/);
    assert.match(notificationErrorMessage({ name: 'AbortError' }), /לא הגיב/);
    assert.match(notificationErrorMessage({ name: 'TypeError' }, 'browser_subscription'), /מפתח VAPID/);
    assert.match(notificationErrorMessage({ name: 'TypeError' }, 'push_config'), /שרת ההתראות/);
    assert.match(notificationErrorMessage({ name: 'TypeError' }, 'save_subscription'), /שרת ההתראות/);
    assert.match(notificationErrorMessage({ name: 'TypeError' }, 'service_worker'), /\(TypeError:service_worker\)/);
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
    // Additive fields default to empty so old cached rows stay valid.
    assert.strictEqual(row.description, '');
    assert.strictEqual(row.subtasks, '');
    assert.strictEqual(row.tags, '');
    assert.strictEqual(row.tag_colors, '');
    assert.strictEqual(row.assignee, '');
    assert.strictEqual(row.admin_only, false);
    const rich = api.normalizeRow({ id: 8, subteam_id: 'm', title: 'x', deadline: '', done: 0, sort: 0, description: '**hi**', subtasks: '- [ ] a', tags: 'דחוף, מכני', tag_colors: '{"דחוף":"red"}', assignee: ' דנה ' });
    assert.strictEqual(rich.description, '**hi**');
    assert.strictEqual(rich.subtasks, '- [ ] a');
    assert.strictEqual(rich.tags, 'דחוף, מכני');
    assert.strictEqual(rich.tag_colors, '{"דחוף":"red"}');
    assert.strictEqual(rich.assignee, 'דנה');
    assert.strictEqual(api.normalizeRow({ admin_only: 'TRUE' }).admin_only, true);
});

test('normalizePeople sorts, trims and drops blank rows', () => {
    const api = loadShared();
    const people = api.normalizePeople([
        { id: 2, name: ' דנה ', sort: '2' },
        { id: '', name: 'no id', sort: 0 },
        { id: 3, name: '   ', sort: 1 },
        { id: 1, name: 'איתי', sort: '1' },
        { id: 4, name: 'No sort' },
    ]);
    assert.strictEqual(JSON.stringify(people), JSON.stringify([
        { id: '4', name: 'No sort', sort: 0, is_admin: false, has_password: false },
        { id: '1', name: 'איתי', sort: 1, is_admin: false, has_password: false },
        { id: '2', name: 'דנה', sort: 2, is_admin: false, has_password: false },
    ]));
    const admins = api.normalizePeople([{ id: 1, name: 'דנה', sort: 0, is_admin: true, has_password: true }]);
    assert.strictEqual(admins[0].is_admin, true);
    assert.strictEqual(admins[0].has_password, true);
    assert.strictEqual(api.normalizePeople(null).length, 0);
});

test('descriptionToHtml escapes source text first, so markup can never inject HTML', () => {
    const api = loadShared();
    const html = api.descriptionToHtml('<img src=x onerror=alert(1)> and <script>bad()</script>');
    assert.ok(!/<img|<script/i.test(html), 'no raw tags may appear: ' + html);
    assert.ok(html.includes('&lt;img'));
    assert.ok(html.includes('&lt;script&gt;'));
});

test('description markdown subset: bold and bullets', () => {
    const api = loadShared();
    assert.strictEqual(api.descriptionToHtml('**bold** text'), '<div><b>bold</b> text</div>');
    assert.strictEqual(api.descriptionToHtml('- one\n- two'), '<ul><li>one</li><li>two</li></ul>');
    assert.strictEqual(api.descriptionToHtml('plan\n- step **now**'), '<div>plan</div><ul><li>step <b>now</b></li></ul>');
});

test('htmlToMd round-trips the markdown subset', () => {
    const api = loadShared();
    const samples = [
        '**bold** and plain',
        '- one\n- two',
        'plan\n- step **now**\nafter',
        'line1\n\nline3',
        '<script>alert(1)</script>',
        'a & b < c > d',
        'text with **bold** and - not a bullet inline',
        '',
    ];
    for (const md of samples) {
        assert.strictEqual(api.htmlToMd(api.descriptionToHtml(md)), md, 'round trip failed for ' + JSON.stringify(md));
    }
});

test('htmlToMd handles malformed contenteditable structures', () => {
    const api = loadShared();
    // Bare top-level text next to a list block: what typing a first line
    // then Enter actually produces in the editor (caught in browser testing).
    assert.strictEqual(api.htmlToMd('text<ul><li>a</li></ul>'), 'text\n- a');
    assert.strictEqual(api.htmlToMd('text<div><ul><li>a</li><li>b</li></ul></div>'), 'text\n- a\n- b');
    // A list nested inside a block, and a break inside one.
    assert.strictEqual(api.htmlToMd('<div>a<ul><li>x</li></ul></div>'), 'a\n- x');
    assert.strictEqual(api.htmlToMd('<div>a<br>b</div>'), 'a\nb');
    // Adjacent blocks never produce a blank line; a deliberate blank line
    // (empty div holding a <br>) survives.
    assert.strictEqual(api.htmlToMd('<div>a</div><div>b</div>'), 'a\nb');
    assert.strictEqual(api.htmlToMd('<div>a</div><div><br></div><div>b</div>'), 'a\n\nb');
});

test('subtask checklist lines parse and serialize, including an inline assignee', () => {
    const api = loadShared();
    // Compare via JSON: vm-sandbox objects have another realm's prototype,
    // which deepStrictEqual rejects even when the contents match.
    const items = api.parseSubtasks('- [ ] buy milk\n- [x] wash bot [@דנה]\n- [X] capital x [@דנה כהן]\n- [ ] send [@support] message\nnot a checklist line');
    assert.strictEqual(JSON.stringify(items), JSON.stringify([
        { done: false, text: 'buy milk', assignee: '' },
        { done: true, text: 'wash bot', assignee: 'דנה' },
        { done: true, text: 'capital x', assignee: 'דנה כהן' },
        { done: false, text: 'send [@support] message', assignee: '' },
    ]));
    assert.strictEqual(api.serializeSubtasks(items), '- [ ] buy milk\n- [x] wash bot [@דנה]\n- [x] capital x [@דנה כהן]\n- [ ] send [@support] message');
    assert.strictEqual(api.serializeSubtasks([{ done: false, text: 'x', assignee: '' }]), '- [ ] x');
    assert.strictEqual(api.parseSubtasks('').length, 0);
    assert.strictEqual(api.parseSubtasks(undefined).length, 0);
});

test('renaming or clearing a person updates only that person in subtasks', () => {
    const api = loadShared();
    const src = '- [ ] first [@דנה]\nnote line\n- [x] second [@איתי]\n- [ ] third [@דנה]';
    assert.strictEqual(
        api.renameAssigneeInSubtasks(src, 'דנה', 'דנה כהן'),
        '- [ ] first [@דנה כהן]\nnote line\n- [x] second [@איתי]\n- [ ] third [@דנה כהן]'
    );
    assert.strictEqual(
        api.renameAssigneeInSubtasks(src, 'דנה', ''),
        '- [ ] first\nnote line\n- [x] second [@איתי]\n- [ ] third'
    );
    assert.strictEqual(api.renameAssigneeInSubtasks(src, 'אף אחד', 'x'), src);
    assert.strictEqual(api.renameAssigneeInSubtasks('', 'דנה', 'x'), '');
});

test('tags are trimmed, deduped, and keep their chosen color', () => {
    const api = loadShared();
    assert.strictEqual(JSON.stringify(api.TAG_COLORS), JSON.stringify(['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'gray']));
    const tags = api.parseTags(' דחוף , מכני ,, דחוף , English ');
    assert.strictEqual(JSON.stringify(tags), JSON.stringify(['דחוף', 'מכני', 'English']));
    assert.strictEqual(JSON.stringify(api.parseTagEntries('דחוף, מכני', '{"דחוף":"red","מכני":"purple"}')),
        JSON.stringify([{ name: 'דחוף', color: 'red' }, { name: 'מכני', color: 'purple' }]));
    // Old rows and bad color data fall back to gray.
    assert.strictEqual(JSON.stringify(api.parseTagEntries('ישן, חדש', '')),
        JSON.stringify([{ name: 'ישן', color: 'gray' }, { name: 'חדש', color: 'gray' }]));
    assert.strictEqual(api.parseTagEntries('a, b', '{"a":"chartreuse","b":"blue"}')[0].color, 'gray');
    assert.strictEqual(api.parseTagEntries('a', 'not json')[0].color, 'gray');
    // Gray overrides are omitted; names are trimmed, deduped and comma-safe.
    const out = api.serializeTagEntries([
        { name: ' a ', color: 'red' }, { name: 'a', color: 'blue' },
        { name: ' b ', color: 'gray' }, { name: 'c,d', color: 'pink' }, { name: '', color: 'red' },
    ]);
    assert.strictEqual(out.tags, 'a, b, c d');
    assert.strictEqual(out.tag_colors, '{"a":"red","c d":"pink"}');
    assert.strictEqual(api.serializeTagEntries([]).tag_colors, '');
    assert.strictEqual(api.parseTags(null).length, 0);
});

test('renaming a label updates its color and deduplicates task tags', () => {
    const api = loadShared();
    const renamed = api.renameTagEntries([
        { name: 'חדש', color: 'purple' },
        { name: 'ישן', color: 'red' },
        { name: 'קיים', color: 'green' },
    ], 'ישן', 'חדש', 'blue');
    assert.strictEqual(JSON.stringify(renamed), JSON.stringify([
        { name: 'חדש', color: 'blue' },
        { name: 'קיים', color: 'green' },
    ]));
});

test('labels normalize from the sheet and merge legacy task tags', () => {
    const api = loadShared();
    const labels = api.normalizeLabels([
        { id: 'l2', name: ' דחוף ', color: 'red', sort: '2' },
        { id: 'l1', name: 'מכני', color: 'bad', sort: 1 },
        { id: '', name: 'x' },
        { id: 'l3', name: 'a,b', color: 'blue', sort: 0 },
    ]);
    assert.deepStrictEqual(labels.map(l => [l.id, l.name, l.color, l.sort]), [
        ['l3', 'a b', 'blue', 0],
        ['l1', 'מכני', 'gray', 1],
        ['l2', 'דחוף', 'red', 2],
    ]);
    const merged = api.mergeLabelCatalog(labels, [
        { tags: 'דחוף, ישן', tag_colors: '{"דחוף":"blue","ישן":"green"}' },
    ]);
    assert.strictEqual(JSON.stringify(merged.map(l => [l.name, l.color])), JSON.stringify([
        ['a b', 'blue'],
        ['מכני', 'gray'],
        ['דחוף', 'red'],
        ['ישן', 'green'],
    ]));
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