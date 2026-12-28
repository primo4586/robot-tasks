'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeSheet(name, rows) {
    return {
        name,
        rows,
        getName: () => name,
        getLastRow: () => rows.length,
        getLastColumn: () => (rows[0] ? rows[0].length : 0),
        getDataRange: () => ({ getValues: () => rows.map(r => r.slice()) }),
        setFrozenRows: () => {},
        deleteRow: r => { rows.splice(r - 1, 1); },
        getRange: (r, c, numRows, numCols) => {
            numRows = numRows || 1;
            numCols = numCols || 1;
            const range = {
                setNumberFormat: () => range,
                setFontWeight: () => range,
                setValue: v => {
                    while (rows.length <= r - 1) rows.push([]);
                    rows[r - 1][c - 1] = v;
                    return range;
                },
                setValues: vals => {
                    for (let i = 0; i < numRows; i++) {
                        const ri = r - 1 + i;
                        while (rows.length <= ri) rows.push([]);
                        while (rows[ri].length < numCols) rows[ri].push('');
                        for (let j = 0; j < numCols; j++) rows[ri][c - 1 + j] = vals[i][j];
                    }
                    return range;
                },
                getValues: () => {
                    const out = [];
                    for (let i = 0; i < numRows; i++) out.push((rows[r - 1 + i] || []).slice(c - 1, c - 1 + numCols));
                    return out;
                },
            };
            return range;
        },
    };
}

function makeSpreadsheet(list) {
    return {
        getSheetByName: n => list.find(s => s.name === n) || null,
        insertSheet: n => {
            const s = makeSheet(n, []);
            list.push(s);
            return s;
        },
        getSheets: () => list,
        deleteSheet: s => {
            const i = list.indexOf(s);
            if (i >= 0) list.splice(i, 1);
        },
    };
}

function loadBackend(list) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
    const sandbox = {
        SpreadsheetApp: { getActiveSpreadsheet: () => makeSpreadsheet(list) },
        LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
        Utilities: {
            formatDate: d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
        },
        Session: { getScriptTimeZone: () => 'Asia/Jerusalem' },
        ContentService: {
            MimeType: { JSON: 'application/json' },
            createTextOutput: s => ({ setMimeType: () => ({ getContent: () => s }) }),
        },
    };
    vm.runInNewContext(src + '\n;globalThis.__api = { setup, doPost };', sandbox);
    return sandbox.__api;
}

function post(api, payload) {
    return JSON.parse(api.doPost({ postData: { contents: JSON.stringify(payload) } }).getContent());
}

test('setup creates tabs, keeps Hebrew defaults, drops the empty starter sheet', () => {
    const list = [makeSheet('Sheet1', [])];
    const api = loadBackend(list);
    api.setup();
    assert.deepStrictEqual(list.map(s => s.name).sort(), ['people', 'subteams', 'tasks']);
    const sub = list.find(s => s.name === 'subteams');
    assert.deepStrictEqual(sub.rows[0], ['id', 'name', 'sort']);
    assert.strictEqual(sub.rows[1][1], 'מכניקה');
    assert.strictEqual(sub.rows[2][1], 'חשמל');
    assert.strictEqual(sub.rows[3][1], 'תכנות');
    assert.strictEqual(sub.rows[4][1], 'נהיגה');
    const tasks = list.find(s => s.name === 'tasks');
    assert.deepStrictEqual(tasks.rows[0], ['id', 'subteam_id', 'title', 'deadline', 'done', 'sort', 'description', 'subtasks', 'tags', 'tag_colors', 'assignee']);
    const people = list.find(s => s.name === 'people');
    assert.deepStrictEqual(people.rows, [['id', 'name', 'sort']]);
});

test('batch ensure() appends the new columns to a legacy tasks sheet', () => {
    const legacy = makeSheet('tasks', [
        ['id', 'subteam_id', 'title', 'deadline', 'done', 'sort'],
        ['old1', 'mechanical', 'old task', '', 'FALSE', '0'],
    ]);
    const api = loadBackend([legacy]);
    post(api, {
        action: 'batch',
        ops: [{
            op: 'insert', sheet: 'tasks',
            row: { id: 'new1', subteam_id: 'drive', title: 'new', deadline: '', done: false, sort: 1, description: '**bold** desc', subtasks: '- [ ] step one', tags: 'דחוף, מכני', tag_colors: '{"דחוף":"red"}', assignee: 'דנה' },
        }],
    });
    assert.deepStrictEqual(legacy.rows[0], ['id', 'subteam_id', 'title', 'deadline', 'done', 'sort', 'description', 'subtasks', 'tags', 'tag_colors', 'assignee']);
    const board = post(api, { action: 'board' });
    const oldTask = board.tasks.find(t => t.id === 'old1');
    assert.strictEqual(oldTask.description, undefined, 'legacy row must stay readable without the new columns');
    assert.strictEqual(oldTask.tags, undefined, 'legacy row must stay readable without tags');
    assert.strictEqual(oldTask.tag_colors, undefined, 'legacy row must stay readable without tag colors');
    assert.strictEqual(oldTask.assignee, undefined, 'legacy row must stay readable without an assignee');
    const newTask = board.tasks.find(t => t.id === 'new1');
    assert.strictEqual(newTask.description, '**bold** desc');
    assert.strictEqual(newTask.subtasks, '- [ ] step one');
    assert.strictEqual(newTask.tags, 'דחוף, מכני');
    assert.strictEqual(newTask.tag_colors, '{"דחוף":"red"}');
    assert.strictEqual(newTask.assignee, 'דנה');
});

test('board returns people and batch creates a missing people tab with headers', () => {
    const legacy = makeSheet('tasks', [
        ['id', 'subteam_id', 'title', 'deadline', 'done', 'sort'],
    ]);
    const list = [legacy];
    const api = loadBackend(list);
    let board = post(api, { action: 'board' });
    assert.deepStrictEqual(board.people, []);

    post(api, {
        action: 'batch',
        ops: [{ op: 'insert', sheet: 'people', row: { id: 'p1', name: 'דנה', sort: 1 } }],
    });
    const people = list.find(s => s.name === 'people');
    assert.deepStrictEqual(people.rows[0], ['id', 'name', 'sort']);
    board = post(api, { action: 'board' });
    assert.strictEqual(board.people[0].name, 'דנה');
});

test('board returns rows with string booleans converted', () => {
    const list = [];
    const api = loadBackend(list);
    api.setup();
    post(api, {
        action: 'batch',
        ops: [{ op: 'insert', sheet: 'tasks', row: { id: 'x1', subteam_id: 'mechanical', title: 'בדיקה', deadline: '', done: 'TRUE', sort: 0 } }],
    });
    const board = post(api, { action: 'board' });
    const task = board.tasks.find(t => t.id === 'x1');
    assert.strictEqual(task.done, true);
    assert.strictEqual(task.title, 'בדיקה');
    assert.ok(board.subteams.length >= 4);
});

test('batch update changes fields and delete removes the row', () => {
    const list = [];
    const api = loadBackend(list);
    api.setup();
    post(api, {
        action: 'batch',
        ops: [{ op: 'insert', sheet: 'tasks', row: { id: 'x2', subteam_id: 'mechanical', title: 'a', deadline: '', done: false, sort: 0 } }],
    });
    post(api, { action: 'batch', ops: [{ op: 'update', sheet: 'tasks', id: 'x2', fields: { done: true, title: 'b' } }] });
    let board = post(api, { action: 'board' });
    let task = board.tasks.find(t => t.id === 'x2');
    assert.strictEqual(task.done, true);
    assert.strictEqual(task.title, 'b');

    post(api, { action: 'batch', ops: [{ op: 'delete', sheet: 'tasks', id: 'x2' }] });
    board = post(api, { action: 'board' });
    assert.strictEqual(board.tasks.find(t => t.id === 'x2'), undefined);
});

test('batch rejects forbidden sheets and unknown ops', () => {
    const list = [];
    const api = loadBackend(list);
    api.setup();
    const forbidden = post(api, { action: 'batch', ops: [{ op: 'insert', sheet: 'secrets', row: {} }] });
    assert.match(forbidden.error, /server_error/);
    assert.match(forbidden.message, /forbidden sheet/);

    const unknown = post(api, { action: 'batch', ops: [{ op: 'explode', sheet: 'tasks', row: {} }] });
    assert.match(unknown.message, /unknown op/);

    const badAction = post(api, { action: 'launch_missiles' });
    assert.strictEqual(badAction.error, 'unknown_action');
});