'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const crypto = require('node:crypto');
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

function loadBackend(list, extra) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
    const propsMap = {};
    let uuidSeq = 0;
    const sandbox = Object.assign({
        __testProps: propsMap,
        SpreadsheetApp: { getActiveSpreadsheet: () => makeSpreadsheet(list) },
        LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
        Utilities: {
            formatDate: d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
            getUuid: () => 'uuid-' + (++uuidSeq) + '-' + Math.random().toString(36).slice(2),
            computeDigest: (algorithm, value) => [...crypto.createHash('sha256').update(String(value)).digest()],
            DigestAlgorithm: { SHA_256: 'SHA_256' },
            Charset: { UTF_8: 'UTF_8' },
        },
        PropertiesService: {
            getScriptProperties: () => ({
                getProperty: k => (Object.prototype.hasOwnProperty.call(propsMap, k) ? propsMap[k] : null),
                setProperty: (k, v) => { propsMap[k] = String(v); },
                deleteProperty: k => { delete propsMap[k]; },
            }),
        },
        Session: { getScriptTimeZone: () => 'Asia/Jerusalem' },
        ContentService: {
            MimeType: { JSON: 'application/json' },
            createTextOutput: s => ({ setMimeType: () => ({ getContent: () => s }) }),
        },
    }, extra || {});
    vm.runInNewContext(src + '\n;globalThis.__api = { setup, setupCalendar, syncCalendar, setupPushNotifications, checkDeadlineReminders, doPost, scriptProps: __testProps };', sandbox);
    return sandbox.__api;
}

function makeCalendarEnv() {
    const calendars = new Map();
    let seq = 0;
    function addCalendar(name, id) {
        const cal = {
            events: new Map(),
            timeZone: 'UTC',
            failCreate: false,
            getId: () => id,
            getName: () => name,
            getTimeZone: () => cal.timeZone,
            setTimeZone: tz => { cal.timeZone = tz; },
            getEventById: eventId => cal.events.get(eventId) || null,
            createAllDayEvent: (title, date, options) => {
                if (cal.failCreate) throw new Error('calendar down');
                const eventId = 'ev' + (++seq);
                const event = {
                    id: eventId,
                    title,
                    description: (options && options.description) || '',
                    date: new Date(date.getFullYear(), date.getMonth(), date.getDate()),
                    getId: () => eventId,
                    getTitle() { return this.title; },
                    setTitle(t) { this.title = t; return this; },
                    getDescription() { return this.description; },
                    setDescription(d) { this.description = d; return this; },
                    setAllDayDate(d) {
                        this.date = new Date(d.getFullYear(), d.getMonth(), d.getDate());
                        return this;
                    },
                    deleteEvent() { cal.events.delete(eventId); },
                };
                cal.events.set(eventId, event);
                return event;
            },
        };
        calendars.set(id, cal);
        return cal;
    }
    let calSeq = 0;
    const propsMap = {};
    return {
        calendars,
        propsMap,
        CalendarApp: {
            createCalendar(name, options) {
                const cal = addCalendar(name, 'cal' + (++calSeq) + '@group.calendar.google.com');
                if (options && options.timeZone) cal.timeZone = options.timeZone;
                return cal;
            },
            getCalendarById: id => calendars.get(id) || null,
            getOwnedCalendarsByName: name => [...calendars.values()].filter(c => c.getName() === name),
        },
        PropertiesService: {
            getScriptProperties: () => ({
                getProperty: k => propsMap[k] || null,
                setProperty: (k, v) => { propsMap[k] = v; },
                deleteProperty: k => { delete propsMap[k]; },
            }),
        },
        Logger: { log: () => {} },
    };
}

function post(api, payload) {
    return JSON.parse(api.doPost({ postData: { contents: JSON.stringify(payload) } }).getContent());
}

test('setup creates tabs, keeps Hebrew defaults, drops the empty starter sheet', () => {
    const list = [makeSheet('Sheet1', [])];
    const api = loadBackend(list);
    api.setup();
    assert.deepStrictEqual(list.map(s => s.name).sort(), ['labels', 'people', 'subteams', 'tasks']);
    const labels = list.find(s => s.name === 'labels');
    assert.deepStrictEqual(labels.rows, [['id', 'name', 'color', 'sort']]);
    const sub = list.find(s => s.name === 'subteams');
    assert.deepStrictEqual(sub.rows[0], ['id', 'name', 'sort']);
    assert.strictEqual(sub.rows[1][1], 'מכניקה');
    assert.strictEqual(sub.rows[2][1], 'חשמל');
    assert.strictEqual(sub.rows[3][1], 'תכנות');
    assert.strictEqual(sub.rows[4][1], 'נהיגה');
    const tasks = list.find(s => s.name === 'tasks');
    assert.deepStrictEqual(tasks.rows[0], ['id', 'subteam_id', 'title', 'deadline', 'done', 'sort', 'description', 'subtasks', 'tags', 'tag_colors', 'assignee', 'calendar_event_id', 'admin_only']);
    const people = list.find(s => s.name === 'people');
    assert.deepStrictEqual(people.rows, [['id', 'name', 'sort', 'is_admin', 'password_salt', 'password_hash']]);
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
    assert.deepStrictEqual(legacy.rows[0], ['id', 'subteam_id', 'title', 'deadline', 'done', 'sort', 'description', 'subtasks', 'tags', 'tag_colors', 'assignee', 'calendar_event_id', 'admin_only']);
    const board = post(api, { action: 'board' });
    const oldTask = board.tasks.find(t => t.id === 'old1');
    assert.strictEqual(oldTask.description, undefined, 'legacy row must stay readable without the new columns');
    assert.strictEqual(oldTask.tags, undefined, 'legacy row must stay readable without tags');
    assert.strictEqual(oldTask.tag_colors, undefined, 'legacy row must stay readable without tag colors');
    assert.strictEqual(oldTask.assignee, undefined, 'legacy row must stay readable without an assignee');
    assert.strictEqual(oldTask.calendar_event_id, undefined, 'legacy row must stay readable without a calendar event id');
    const newTask = board.tasks.find(t => t.id === 'new1');
    assert.strictEqual(newTask.description, '**bold** desc');
    assert.strictEqual(newTask.subtasks, '- [ ] step one');
    assert.strictEqual(newTask.tags, 'דחוף, מכני');
    assert.strictEqual(newTask.tag_colors, '{"דחוף":"red"}');
    assert.strictEqual(newTask.assignee, 'דנה');
    assert.strictEqual(newTask.admin_only, false);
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
    assert.deepStrictEqual(people.rows[0], ['id', 'name', 'sort', 'is_admin', 'password_salt', 'password_hash']);
    board = post(api, { action: 'board' });
    assert.strictEqual(board.people[0].name, 'דנה');
    assert.strictEqual(board.people[0].is_admin, false);
    assert.strictEqual(board.people[0].has_password, false);
});

test('labels are public, migrate on first write, and board returns them', () => {
    const list = [];
    const api = loadBackend(list);
    post(api, {
        action: 'batch',
        ops: [{ op: 'insert', sheet: 'labels', row: { id: 'l1', name: 'דחוף', color: 'red', sort: 1 } }],
    });
    const sheet = list.find(s => s.name === 'labels');
    assert.deepStrictEqual(sheet.rows[0], ['id', 'name', 'color', 'sort']);

    api.setup();
    post(api, { action: 'batch', ops: [{ op: 'insert', sheet: 'people', row: { id: 'admin', name: 'מנהלת', sort: 0 } }] });
    post(api, { action: 'update_user', id: 'admin', password: 'secret' });
    post(api, { action: 'update_user', id: 'admin', is_admin: true });
    post(api, {
        action: 'batch',
        ops: [{ op: 'insert', sheet: 'labels', row: { id: 'l2', name: 'מכני', color: 'blue', sort: 2 } }],
    });

    const board = post(api, { action: 'board' });
    assert.deepStrictEqual(board.labels.map(l => l.name), ['דחוף', 'מכני']);
    assert.strictEqual(board.labels[0].color, 'red');
});

test('label edits require admin access and migrate names and colors on every task', () => {
    const list = [];
    const api = loadBackend(list);
    api.setup();
    post(api, {
        action: 'batch',
        ops: [
            { op: 'insert', sheet: 'labels', row: { id: 'old', name: 'ישן', color: 'red', sort: 0 } },
            { op: 'insert', sheet: 'labels', row: { id: 'existing', name: 'קיים', color: 'green', sort: 1 } },
            { op: 'insert', sheet: 'people', row: { id: 'admin', name: 'מנהלת', sort: 0 } },
            { op: 'insert', sheet: 'people', row: { id: 'member', name: 'חבר', sort: 1 } },
        ],
    });
    post(api, { action: 'update_user', id: 'admin', password: 'secret' });
    post(api, { action: 'update_user', id: 'admin', is_admin: true });
    const adminToken = post(api, { action: 'login', id: 'admin', password: 'secret' }).token;
    const memberToken = post(api, { action: 'login', id: 'member' }).token;
    post(api, {
        action: 'batch', token: adminToken,
        ops: [
            {
                op: 'insert', sheet: 'tasks',
                row: { id: 'public', subteam_id: 'mechanical', title: 'Public', tags: 'ישן, קיים, אחר', tag_colors: '{"ישן":"red","קיים":"purple","אחר":"orange"}' },
            },
            {
                op: 'insert', sheet: 'tasks',
                row: { id: 'private', subteam_id: 'mechanical', title: 'Private', admin_only: true, tags: 'ישן', tag_colors: '{"ישן":"red"}' },
            },
        ],
    });

    const forbidden = post(api, {
        action: 'batch', token: memberToken,
        ops: [{ op: 'update', sheet: 'labels', id: 'old', fields: { name: 'חדש', color: 'blue' } }],
    });
    assert.strictEqual(forbidden.error, 'forbidden');

    post(api, {
        action: 'batch', token: adminToken,
        ops: [{ op: 'update', sheet: 'labels', id: 'old', fields: { name: 'חדש', color: 'blue' } }],
    });
    const board = post(api, { action: 'board', token: adminToken });
    assert.deepStrictEqual(board.labels.map(label => label.name), ['חדש', 'קיים']);
    assert.strictEqual(board.labels[0].color, 'blue');
    const publicTask = board.tasks.find(task => task.id === 'public');
    const privateTask = board.tasks.find(task => task.id === 'private');
    assert.strictEqual(publicTask.tags, 'חדש, קיים, אחר');
    assert.deepStrictEqual(JSON.parse(publicTask.tag_colors), { חדש: 'blue', קיים: 'purple', אחר: 'orange' });
    assert.strictEqual(publicTask.title, 'Public');
    assert.strictEqual(privateTask.tags, 'חדש');
    assert.deepStrictEqual(JSON.parse(privateTask.tag_colors), { חדש: 'blue' });
    assert.strictEqual(privateTask.title, 'Private');

    const duplicate = post(api, {
        action: 'batch', token: adminToken,
        ops: [{ op: 'update', sheet: 'labels', id: 'old', fields: { name: 'קיים', color: 'yellow' } }],
    });
    assert.strictEqual(duplicate.message, 'duplicate_label');
    assert.strictEqual(post(api, { action: 'board', token: adminToken }).labels[0].name, 'חדש');

    const invalidName = post(api, {
        action: 'batch', token: adminToken,
        ops: [{ op: 'update', sheet: 'labels', id: 'old', fields: { name: 'פסיק, בשם' } }],
    });
    assert.strictEqual(invalidName.message, 'invalid_label');
    const invalidColor = post(api, {
        action: 'batch', token: adminToken,
        ops: [{ op: 'update', sheet: 'labels', id: 'old', fields: { color: 'not-a-color' } }],
    });
    assert.strictEqual(invalidColor.message, 'invalid_label_color');
    assert.strictEqual(post(api, { action: 'board', token: adminToken }).labels[0].name, 'חדש');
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

test('admin-only tasks are hidden from non-admin reads and protected on every task write', () => {
    const list = [];
    const api = loadBackend(list);
    api.setup();
    post(api, {
        action: 'batch',
        ops: [
            { op: 'insert', sheet: 'people', row: { id: 'admin', name: 'מנהלת', sort: 0 } },
            { op: 'insert', sheet: 'people', row: { id: 'member', name: 'חבר', sort: 1 } },
        ],
    });
    post(api, { action: 'update_user', id: 'admin', password: 'secret' });
    post(api, { action: 'update_user', id: 'admin', is_admin: true });
    const adminLogin = post(api, { action: 'login', id: 'admin', password: 'secret' });
    const adminToken = adminLogin.token;
    post(api, { action: 'update_user', token: adminToken, id: 'member', password: 'member-secret' });
    const memberToken = post(api, { action: 'login', id: 'member', password: 'member-secret' }).token;

    post(api, {
        action: 'batch',
        ops: [{ op: 'insert', sheet: 'tasks', row: { id: 'public', subteam_id: 'drive', title: 'Public', admin_only: false } }],
    });
    assert.strictEqual(post(api, {
        action: 'batch',
        ops: [{ op: 'insert', sheet: 'tasks', row: { id: 'private', subteam_id: 'drive', title: 'Private', admin_only: true } }],
    }).error, 'forbidden');

    const addedPrivate = post(api, {
        action: 'batch', token: adminToken,
        ops: [{ op: 'insert', sheet: 'tasks', row: { id: 'private', subteam_id: 'drive', title: 'Private', admin_only: true } }],
    });
    assert.strictEqual(addedPrivate.results[0].id, 'private');
    assert.deepStrictEqual(post(api, { action: 'board' }).tasks.map(t => t.id), ['public']);
    assert.deepStrictEqual(post(api, { action: 'board', token: memberToken }).tasks.map(t => t.id), ['public']);
    assert.strictEqual(post(api, { action: 'board', token: adminToken }).tasks.find(t => t.id === 'private').admin_only, true);

    assert.strictEqual(post(api, {
        action: 'batch', token: memberToken,
        ops: [{ op: 'update', sheet: 'tasks', id: 'private', fields: { title: 'Leaked' } }],
    }).error, 'forbidden');
    assert.strictEqual(post(api, {
        action: 'batch', token: memberToken,
        ops: [{ op: 'delete', sheet: 'tasks', id: 'private' }],
    }).error, 'forbidden');
    assert.strictEqual(post(api, {
        action: 'batch',
        ops: [{ op: 'update', sheet: 'tasks', id: 'public', fields: { admin_only: true } }],
    }).error, 'forbidden');

    const mixed = post(api, {
        action: 'batch',
        ops: [
            { op: 'insert', sheet: 'tasks', row: { id: 'should-not-write', subteam_id: 'drive', title: 'Public' } },
            { op: 'insert', sheet: 'tasks', row: { id: 'also-private', subteam_id: 'drive', title: 'Private', admin_only: true } },
        ],
    });
    assert.strictEqual(mixed.error, 'forbidden');
    assert.ok(!post(api, { action: 'board' }).tasks.some(t => t.id === 'should-not-write'), 'rejected batch makes no partial writes');

    post(api, {
        action: 'batch', token: adminToken,
        ops: [{ op: 'update', sheet: 'tasks', id: 'private', fields: { admin_only: false } }],
    });
    assert.ok(post(api, { action: 'board' }).tasks.some(t => t.id === 'private'), 'admin can make a task public');
});

test('admin-only deadline tasks never create or retain shared calendar events', () => {
    const list = [];
    const env = makeCalendarEnv();
    const api = loadBackend(list, env);
    api.setup();
    const calendarId = api.setupCalendar();
    const calendar = env.calendars.get(calendarId);
    post(api, {
        action: 'batch',
        ops: [{ op: 'insert', sheet: 'people', row: { id: 'admin', name: 'מנהלת', sort: 0 } }],
    });
    post(api, { action: 'update_user', id: 'admin', password: 'secret' });
    post(api, { action: 'update_user', id: 'admin', is_admin: true });
    const token = post(api, { action: 'login', id: 'admin', password: 'secret' }).token;
    post(api, {
        action: 'batch', token,
        ops: [
            { op: 'insert', sheet: 'tasks', row: { id: 'private-date', subteam_id: 'drive', title: 'Private', deadline: '2026-02-05', admin_only: true } },
            { op: 'insert', sheet: 'tasks', row: { id: 'public-date', subteam_id: 'drive', title: 'Public', deadline: '2026-02-06' } },
        ],
    });
    assert.strictEqual(calendar.events.size, 1, 'only the public task gets an event');
    post(api, {
        action: 'batch', token,
        ops: [{ op: 'update', sheet: 'tasks', id: 'public-date', fields: { admin_only: true } }],
    });
    assert.strictEqual(calendar.events.size, 0, 'making a task private removes its old public event');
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

test('setupCalendar creates the team calendar and syncs existing deadline tasks', () => {
    const list = [];
    const env = makeCalendarEnv();
    const api = loadBackend(list, env);
    api.setup();
    post(api, {
        action: 'batch',
        ops: [
            {
                op: 'insert', sheet: 'tasks',
                row: {
                    id: 't1', subteam_id: 'mechanical', title: 'להרכיב שלדה', deadline: '2026-01-15',
                    done: false, sort: 0, description: '**חשוב**',
                    subtasks: '- [ ] שלב [@איתי]\n- [x] שלב ב', tags: 'דחוף',
                    tag_colors: '', assignee: 'דנה',
                },
            },
            { op: 'insert', sheet: 'tasks', row: { id: 't2', subteam_id: 'drive', title: 'בלי תאריך', deadline: '', done: false, sort: 1 } },
            { op: 'insert', sheet: 'tasks', row: { id: 't3', subteam_id: 'drive', title: 'הושלמה', deadline: '2026-01-16', done: true, sort: 2 } },
        ],
    });
    assert.strictEqual(env.calendars.size, 0, 'no calendar is touched before setupCalendar');

    const calId = api.setupCalendar();
    assert.strictEqual(env.calendars.size, 1);
    const cal = env.calendars.get(calId);
    assert.strictEqual(cal.getName(), 'FRC 4586 משימות');
    assert.strictEqual(cal.timeZone, 'Asia/Jerusalem');
    assert.strictEqual(env.propsMap.CALENDAR_ID, calId);
    assert.strictEqual(cal.events.size, 1, 'only open tasks with a deadline get events');

    const event = [...cal.events.values()][0];
    assert.strictEqual(event.getTitle(), '[מכניקה] להרכיב שלדה');
    assert.strictEqual(event.date.getFullYear(), 2026);
    assert.strictEqual(event.date.getMonth(), 0);
    assert.strictEqual(event.date.getDate(), 15);
    const desc = event.getDescription();
    assert.match(desc, /תת-צוות: מכניקה/);
    assert.match(desc, /אחראי\/ת: דנה/);
    assert.match(desc, /תגיות: דחוף/);
    assert.match(desc, /\*\*חשוב\*\*/);
    assert.match(desc, /☐ שלב \(איתי\)/);
    assert.match(desc, /☑ שלב ב/);
    assert.match(desc, /https:\/\/primo4586\.github\.io\/robot-tasks\//);

    const board = post(api, { action: 'board' });
    assert.strictEqual(board.tasks.find(t => t.id === 't1').calendar_event_id, event.getId());
    assert.strictEqual(board.tasks.find(t => t.id === 't2').calendar_event_id, '');
    assert.strictEqual(board.tasks.find(t => t.id === 't3').calendar_event_id, '');

    assert.strictEqual(api.setupCalendar(), calId, 'setupCalendar reuses the stored calendar');
    assert.strictEqual(env.calendars.size, 1);
    assert.strictEqual(cal.events.size, 1, 'running setupCalendar again does not duplicate events');
});

test('batch keeps calendar events in sync on updates, completion, and deletes', () => {
    const list = [];
    const env = makeCalendarEnv();
    const api = loadBackend(list, env);
    api.setup();
    api.setupCalendar();
    const cal = [...env.calendars.values()][0];

    post(api, {
        action: 'batch',
        ops: [{
            op: 'insert', sheet: 'tasks',
            row: { id: 'c1', subteam_id: 'drive', title: 'א', deadline: '2026-02-01', done: false, sort: 0 },
        }],
    });
    assert.strictEqual(cal.events.size, 1);
    const first = [...cal.events.values()][0];
    assert.strictEqual(first.getTitle(), '[נהיגה] א');

    post(api, { action: 'batch', ops: [{ op: 'update', sheet: 'tasks', id: 'c1', fields: { title: 'ב', deadline: '2026-02-03' } }] });
    assert.strictEqual(cal.events.size, 1, 'editing a task updates the same event');
    const updated = cal.events.get(first.getId());
    assert.strictEqual(updated.getTitle(), '[נהיגה] ב');
    assert.strictEqual(updated.date.getDate(), 3);

    post(api, { action: 'batch', ops: [{ op: 'update', sheet: 'tasks', id: 'c1', fields: { done: true } }] });
    assert.strictEqual(cal.events.size, 0, 'completing a task removes its event');
    let board = post(api, { action: 'board' });
    assert.strictEqual(board.tasks.find(t => t.id === 'c1').calendar_event_id, '');

    post(api, { action: 'batch', ops: [{ op: 'update', sheet: 'tasks', id: 'c1', fields: { done: false } }] });
    assert.strictEqual(cal.events.size, 1, 'un-completing a task recreates its event');
    board = post(api, { action: 'board' });
    const second = [...cal.events.values()][0];
    assert.strictEqual(board.tasks.find(t => t.id === 'c1').calendar_event_id, second.getId());

    post(api, { action: 'batch', ops: [{ op: 'update', sheet: 'tasks', id: 'c1', fields: { deadline: '' } }] });
    assert.strictEqual(cal.events.size, 0, 'clearing the deadline removes the event');
    board = post(api, { action: 'board' });
    assert.strictEqual(board.tasks.find(t => t.id === 'c1').calendar_event_id, '');

    post(api, { action: 'batch', ops: [{ op: 'update', sheet: 'tasks', id: 'c1', fields: { deadline: '2026-02-05' } }] });
    assert.strictEqual(cal.events.size, 1);
    post(api, { action: 'batch', ops: [{ op: 'delete', sheet: 'tasks', id: 'c1' }] });
    assert.strictEqual(cal.events.size, 0, 'deleting a task removes its event');
});

test('calendar failures never block Sheet writes, and syncCalendar repairs drift', () => {
    const list = [];
    const env = makeCalendarEnv();
    const api = loadBackend(list, env);
    api.setup();
    assert.strictEqual(api.syncCalendar(), 0, 'syncCalendar is a no-op before setupCalendar');

    api.setupCalendar();
    const cal = [...env.calendars.values()][0];
    cal.failCreate = true;
    const result = post(api, {
        action: 'batch',
        ops: [{
            op: 'insert', sheet: 'tasks',
            row: { id: 'd1', subteam_id: 'mechanical', title: 'משימה', deadline: '2026-03-01', done: false, sort: 0 },
        }],
    });
    assert.strictEqual(result.results[0].id, 'd1', 'the task write still succeeds when the calendar fails');
    let board = post(api, { action: 'board' });
    assert.strictEqual(board.tasks.find(t => t.id === 'd1').calendar_event_id, '');
    assert.strictEqual(cal.events.size, 0);

    cal.failCreate = false;
    assert.strictEqual(api.syncCalendar(), 1, 'syncCalendar retries the missing event');
    assert.strictEqual(cal.events.size, 1);
    board = post(api, { action: 'board' });
    const eventId = board.tasks.find(t => t.id === 'd1').calendar_event_id;
    assert.strictEqual(eventId, [...cal.events.keys()][0]);

    const tasksSheet = list.find(s => s.name === 'tasks');
    const doneCol = tasksSheet.rows[0].indexOf('done');
    tasksSheet.rows[1][doneCol] = 'TRUE';
    assert.strictEqual(api.syncCalendar(), 1, 'syncCalendar notices a hand-edited done flag');
    assert.strictEqual(cal.events.size, 0);
    board = post(api, { action: 'board' });
    assert.strictEqual(board.tasks.find(t => t.id === 'd1').calendar_event_id, '');
});

test('accounts: passwords are salted hashes, admin bootstrap locks settings, and login sessions work', () => {
    const list = [];
    const api = loadBackend(list);
    api.setup();
    post(api, {
        action: 'batch',
        ops: [
            { op: 'insert', sheet: 'people', row: { id: 'p1', name: 'דנה', sort: 0 } },
            { op: 'insert', sheet: 'people', row: { id: 'p2', name: 'איתי', sort: 1 } },
        ],
    });

    // Bootstrap: no active admin yet, so the first password + admin can be set.
    const setPwd = post(api, { action: 'update_user', id: 'p1', password: 'סוד-123' });
    assert.strictEqual(setPwd.person.has_password, true);
    assert.strictEqual(setPwd.person.is_admin, false);
    let board = post(api, { action: 'board' });
    const listed = board.people.find(p => p.id === 'p1');
    assert.strictEqual(listed.has_password, true);
    assert.strictEqual(listed.is_admin, false);
    assert.ok(!('password_hash' in listed) && !('password_salt' in listed), 'hashes never leave the backend');
    assert.ok(!JSON.stringify(board).includes('password_hash'));
    assert.ok(!JSON.stringify(board).includes('סוד-123'));

    const peopleSheet = list.find(s => s.name === 'people');
    const h = peopleSheet.rows[0];
    const row = peopleSheet.rows.find(r => r[h.indexOf('id')] === 'p1');
    const salt = row[h.indexOf('password_salt')];
    const hash = row[h.indexOf('password_hash')];
    assert.ok(salt && hash && hash !== 'סוד-123', 'the password must be stored as a hash, never plaintext');

    const promoted = post(api, { action: 'update_user', id: 'p1', is_admin: true });
    assert.strictEqual(promoted.person.is_admin, true);

    // Once an admin exists, settings writes and account changes need an admin token.
    assert.strictEqual(post(api, { action: 'batch', ops: [{ op: 'insert', sheet: 'subteams', row: { id: 'x', name: 'x', sort: 9 } }] }).error, 'forbidden');
    assert.strictEqual(post(api, { action: 'update_user', id: 'p2', is_admin: true }).error, 'forbidden');
    assert.strictEqual(post(api, { action: 'update_user', id: 'p1', is_admin: false }).error, 'forbidden');

    assert.strictEqual(post(api, { action: 'login', id: 'p1', password: 'wrong' }).error, 'invalid_credentials');
    assert.strictEqual(post(api, { action: 'login', id: 'p1', password: '' }).error, 'invalid_credentials');
    assert.strictEqual(post(api, { action: 'login', id: 'p2', password: 'anything' }).error, 'no_password');
    assert.strictEqual(post(api, { action: 'login', id: 'nope', password: 'anything' }).error, 'invalid_credentials');

    const login = post(api, { action: 'login', id: 'p1', password: 'סוד-123' });
    assert.ok(login.token);
    assert.strictEqual(login.person.is_admin, true);
    const token = login.token;
    assert.strictEqual(post(api, { action: 'session', token }).person.id, 'p1');
    assert.strictEqual(post(api, { action: 'session', token: 'bad-token' }).person, null);

    // An admin can manage settings and other accounts.
    const settings = post(api, {
        action: 'batch', token,
        ops: [{ op: 'insert', sheet: 'subteams', row: { id: 'media', name: 'מדיה', sort: 4 } }],
    });
    assert.strictEqual(settings.results[0].id, 'media');
    const secondPwd = post(api, { action: 'update_user', token, id: 'p2', password: 'סוד-123' });
    assert.strictEqual(secondPwd.person.has_password, true);
    const row2 = peopleSheet.rows.find(r => r[h.indexOf('id')] === 'p2');
    assert.notStrictEqual(row2[h.indexOf('password_hash')], hash, 'same password gets a different salt/hash');

    const userLogin = post(api, { action: 'login', id: 'p2', password: 'סוד-123' });
    assert.ok(userLogin.token);
    assert.strictEqual(userLogin.person.is_admin, false);
    assert.strictEqual(post(api, { action: 'update_user', token: userLogin.token, id: 'p2', is_admin: true }).error, 'forbidden');
    assert.strictEqual(post(api, { action: 'batch', token: userLogin.token, ops: [{ op: 'update', sheet: 'people', id: 'p2', fields: { name: 'x' } }] }).error, 'forbidden');

    // Promotion needs a password; the last admin cannot be removed.
    post(api, { action: 'batch', token, ops: [{ op: 'insert', sheet: 'people', row: { id: 'p3', name: 'נועה', sort: 2 } }] });
    assert.strictEqual(post(api, { action: 'update_user', token, id: 'p3', is_admin: true }).error, 'password_required');
    assert.strictEqual(post(api, { action: 'update_user', token, id: 'p1', is_admin: false }).error, 'last_admin');
    const deleteLast = post(api, { action: 'batch', token, ops: [{ op: 'delete', sheet: 'people', id: 'p1' }] });
    assert.match(deleteLast.message, /last_admin/);

    // Normal batch writes cannot forge auth columns.
    post(api, { action: 'batch', token, ops: [{ op: 'update', sheet: 'people', id: 'p3', fields: { name: 'נועה ב', is_admin: true } }] });
    board = post(api, { action: 'board' });
    const forged = board.people.find(p => p.id === 'p3');
    assert.strictEqual(forged.name, 'נועה ב');
    assert.strictEqual(forged.is_admin, false);

    post(api, { action: 'logout', token });
    assert.strictEqual(post(api, { action: 'session', token }).person, null);
    assert.strictEqual(post(api, { action: 'update_user', token, id: 'p3', password: 'x' }).error, 'forbidden');
});

test('passwordless login works only for unpassworded non-admin accounts', () => {
    const list = [];
    const api = loadBackend(list);
    api.setup();
    post(api, {
        action: 'batch',
        ops: [
            { op: 'insert', sheet: 'people', row: { id: 'plain', name: 'ללא סיסמה' } },
            { op: 'insert', sheet: 'people', row: { id: 'locked', name: 'עם סיסמה' } },
            { op: 'insert', sheet: 'people', row: { id: 'bad-admin', name: 'מנהל ללא סיסמה' } },
        ],
    });
    post(api, { action: 'update_user', id: 'locked', password: 'secret' });
    post(api, { action: 'update_user', id: 'locked', is_admin: true });

    const peopleSheet = list.find(sheet => sheet.name === 'people');
    const headers = peopleSheet.rows[0];
    const malformedAdmin = peopleSheet.rows.find(row => row[headers.indexOf('id')] === 'bad-admin');
    malformedAdmin[headers.indexOf('is_admin')] = true;

    const plainLogin = post(api, { action: 'login', id: 'plain', password: '' });
    assert.ok(plainLogin.token);
    assert.deepStrictEqual(plainLogin.person, {
        id: 'plain', name: 'ללא סיסמה', sort: 0, is_admin: false, has_password: false,
    });
    assert.strictEqual(post(api, { action: 'session', token: plainLogin.token }).person.id, 'plain');
    assert.strictEqual(post(api, { action: 'login', id: 'plain', password: 'unexpected' }).error, 'no_password');
    assert.strictEqual(post(api, { action: 'login', id: 'locked', password: '' }).error, 'invalid_credentials');
    assert.strictEqual(post(api, { action: 'login', id: 'locked', password: 'wrong' }).error, 'invalid_credentials');
    assert.strictEqual(post(api, { action: 'login', id: 'locked', password: 'secret' }).person.is_admin, true);
    assert.strictEqual(post(api, { action: 'login', id: 'bad-admin', password: '' }).error, 'password_required');
});

test('push subscriptions require a valid owner session and only expose the VAPID public key', () => {
    const list = [];
    const api = loadBackend(list);
    api.setup();
    post(api, {
        action: 'batch',
        ops: [
            { op: 'insert', sheet: 'people', row: { id: 'p1', name: 'דנה' } },
            { op: 'insert', sheet: 'people', row: { id: 'p2', name: 'איתי' } },
        ],
    });
    const token1 = post(api, { action: 'login', id: 'p1', password: '' }).token;
    const token2 = post(api, { action: 'login', id: 'p2', password: '' }).token;
    assert.strictEqual(post(api, { action: 'push_config', token: token1 }).error, 'push_not_configured');

    api.scriptProps.PUSH_WORKER_URL = 'https://primo-push.workers.dev/send';
    api.scriptProps.PUSH_WORKER_SECRET = 'server-only-secret';
    api.scriptProps.PUSH_VAPID_PUBLIC_KEY = 'G'.repeat(87);
    const config = post(api, { action: 'push_config', token: token1 });
    assert.deepStrictEqual(Object.keys(config), ['publicKey']);
    assert.strictEqual(config.publicKey, 'G'.repeat(87));
    assert.strictEqual(post(api, { action: 'push_config' }).error, 'forbidden');

    const subscription = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/device-1',
        keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) },
    };
    assert.strictEqual(post(api, { action: 'push_subscription', subscription }).error, 'forbidden');
    assert.strictEqual(post(api, {
        action: 'push_subscription', token: token1,
        subscription: { endpoint: 'http://fcm.googleapis.com/device', keys: subscription.keys },
    }).error, 'bad_request');
    assert.strictEqual(post(api, { action: 'push_subscription', token: token1, subscription }).ok, true);

    const subscriptions = list.find(sheet => sheet.name === 'push_subscriptions');
    assert.strictEqual(subscriptions.rows[1][1], 'p1', 'the server records the authenticated owner');
    assert.strictEqual(post(api, {
        action: 'push_unsubscribe', token: token2, endpoint: subscription.endpoint,
    }).removed, false, 'another signed-in person cannot remove this endpoint');
    assert.strictEqual(subscriptions.rows.length, 2);
    assert.strictEqual(post(api, {
        action: 'push_unsubscribe', token: token1, endpoint: subscription.endpoint,
    }).removed, true);
    assert.strictEqual(subscriptions.rows.length, 1);
    post(api, { action: 'push_subscription', token: token1, subscription });
    post(api, { action: 'batch', token: token1, ops: [{ op: 'delete', sheet: 'people', id: 'p1' }] });
    assert.strictEqual(subscriptions.rows.length, 1, 'deleting an account removes its stored push subscription');
});

test('assignment pushes deduplicate replays, filter private tasks, and never send task content', () => {
    const list = [];
    const requests = [];
    const triggerList = [{ getHandlerFunction: () => 'checkDeadlineReminders' }];
    const ScriptApp = {
        getProjectTriggers: () => triggerList.slice(),
        deleteTrigger: trigger => triggerList.splice(triggerList.indexOf(trigger), 1),
        newTrigger: handler => ({
            timeBased() { return this; },
            everyHours() { return this; },
            create() {
                const trigger = { getHandlerFunction: () => handler };
                triggerList.push(trigger);
                return trigger;
            },
        }),
    };
    let responseStatus = 201;
    const api = loadBackend(list, {
        ScriptApp,
        UrlFetchApp: {
            fetch(url, options) {
                requests.push({ url, options });
                return {
                    getResponseCode: () => responseStatus,
                    getContentText: () => responseStatus === 410 ? '{"error":"subscription_expired"}' : '{}',
                };
            },
        },
    });
    api.setup();
    post(api, {
        action: 'batch',
        ops: [
            { op: 'insert', sheet: 'people', row: { id: 'admin', name: 'מנהלת' } },
            { op: 'insert', sheet: 'people', row: { id: 'a', name: 'דנה' } },
            { op: 'insert', sheet: 'people', row: { id: 'b', name: 'איתי' } },
        ],
    });
    post(api, { action: 'update_user', id: 'admin', password: 'admin-secret' });
    post(api, { action: 'update_user', id: 'admin', is_admin: true });
    const adminToken = post(api, { action: 'login', id: 'admin', password: 'admin-secret' }).token;
    const tokenA = post(api, { action: 'login', id: 'a', password: '' }).token;
    const tokenB = post(api, { action: 'login', id: 'b', password: '' }).token;

    api.scriptProps.PUSH_WORKER_URL = 'https://primo-push.workers.dev/send';
    api.scriptProps.PUSH_WORKER_SECRET = 'server-only-secret';
    api.scriptProps.PUSH_VAPID_PUBLIC_KEY = 'G'.repeat(87);
    api.setupPushNotifications();
    api.setupPushNotifications();
    assert.strictEqual(triggerList.length, 1, 'setup leaves exactly one hourly reminder trigger');
    post(api, { action: 'push_subscription', token: tokenA, subscription: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/a',
        keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) },
    } });
    post(api, { action: 'push_subscription', token: tokenB, subscription: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/b',
        keys: { p256dh: 'C'.repeat(87), auth: 'D'.repeat(22) },
    } });
    post(api, { action: 'push_subscription', token: adminToken, subscription: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/admin',
        keys: { p256dh: 'E'.repeat(87), auth: 'F'.repeat(22) },
    } });

    const task = {
        id: 'assigned', subteam_id: 'drive', title: 'Private task name',
        assignee: 'דנה', subtasks: '- [ ] step 1 [@דנה]\n- [ ] step 2 [@איתי]',
    };
    post(api, { action: 'batch', ops: [{ op: 'insert', sheet: 'tasks', row: task }] });
    assert.strictEqual(requests.length, 2, 'one generic assignment push per assigned person');
    requests.forEach(request => {
        const body = JSON.parse(request.options.payload);
        assert.strictEqual(body.kind, 'assigned');
        assert.ok(!JSON.stringify(body).includes('Private task name'));
        assert.ok(!JSON.stringify(body).includes('step 1'));
        assert.strictEqual(request.options.headers.Authorization, 'Bearer server-only-secret');
    });

    post(api, { action: 'batch', ops: [{ op: 'insert', sheet: 'tasks', row: task }] });
    post(api, { action: 'batch', ops: [{
        op: 'update', sheet: 'tasks', id: 'assigned',
        fields: { assignee: 'דנה', subtasks: task.subtasks },
    }] });
    assert.strictEqual(requests.length, 2, 'a retried insert or unchanged update is not a new assignment');

    post(api, { action: 'batch', ops: [{ op: 'insert', sheet: 'tasks', row: {
        id: 'changed-twice', subteam_id: 'drive', title: 'Transitions', assignee: '',
    } }] });
    const beforeTransition = requests.length;
    post(api, { action: 'batch', ops: [
        { op: 'update', sheet: 'tasks', id: 'changed-twice', fields: { assignee: 'איתי' } },
        { op: 'update', sheet: 'tasks', id: 'changed-twice', fields: { assignee: 'דנה' } },
    ] });
    assert.strictEqual(requests.length, beforeTransition + 1,
        'only the final assignee receives a push when a batch changes assignment more than once');
    assert.ok(requests[beforeTransition].options.payload.includes('/fcm/send/a'));

    post(api, { action: 'batch', token: adminToken, ops: [{ op: 'insert', sheet: 'tasks', row: {
        id: 'private-assignment', subteam_id: 'drive', title: 'Admin-only title',
        admin_only: true, assignee: 'דנה', subtasks: '- [ ] private [@מנהלת]',
    } }] });
    assert.strictEqual(requests.length, 4, 'a private assignment notifies only its eligible active admin');
    assert.ok(requests[3].options.payload.includes('/admin'));

    post(api, { action: 'batch', token: adminToken, ops: [
        { op: 'insert', sheet: 'tasks', row: {
            id: 'public-then-private', subteam_id: 'drive', title: 'Private after batch', assignee: 'דנה',
        } },
        { op: 'update', sheet: 'tasks', id: 'public-then-private', fields: { admin_only: true } },
    ] });
    assert.strictEqual(requests.length, 4, 'the final private state also filters queued recipients');

    responseStatus = 503;
    const failedPushWrite = post(api, { action: 'batch', ops: [{
        op: 'insert', sheet: 'tasks',
        row: { id: 'push-failure', subteam_id: 'drive', title: 'Still saved', assignee: 'דנה' },
    }] });
    assert.strictEqual(failedPushWrite.results[0].id, 'push-failure');
    assert.strictEqual(post(api, { action: 'board' }).tasks.find(taskRow => taskRow.id === 'push-failure').assignee, 'דנה');
    assert.strictEqual(list.find(sheet => sheet.name === 'push_subscriptions').rows.length, 4,
        'temporary sender failures retain subscriptions for future notifications');

    responseStatus = 410;
    post(api, { action: 'batch', ops: [{
        op: 'insert', sheet: 'tasks',
        row: { id: 'expired-endpoint', subteam_id: 'drive', title: 'No longer subscribed', assignee: 'דנה' },
    }] });
    assert.strictEqual(list.find(sheet => sheet.name === 'push_subscriptions').rows.length, 3,
        'an expired endpoint is removed after the Worker reports 410');
});

test('scheduled deadline pushes run once per assigned person, task, and deadline', () => {
    const list = [];
    const requests = [];
    const api = loadBackend(list, {
        UrlFetchApp: {
            fetch(url, options) {
                requests.push(JSON.parse(options.payload));
                return { getResponseCode: () => 201 };
            },
        },
    });
    api.setup();
    post(api, {
        action: 'batch',
        ops: [{ op: 'insert', sheet: 'people', row: { id: 'p1', name: 'דנה' } }],
    });
    const token = post(api, { action: 'login', id: 'p1', password: '' }).token;
    api.scriptProps.PUSH_WORKER_URL = 'https://primo-push.workers.dev/send';
    api.scriptProps.PUSH_WORKER_SECRET = 'server-only-secret';
    api.scriptProps.PUSH_VAPID_PUBLIC_KEY = 'G'.repeat(87);
    post(api, { action: 'push_subscription', token, subscription: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/a',
        keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) },
    } });
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const deadline = [
        tomorrow.getFullYear(),
        String(tomorrow.getMonth() + 1).padStart(2, '0'),
        String(tomorrow.getDate()).padStart(2, '0'),
    ].join('-');
    post(api, { action: 'batch', ops: [{ op: 'insert', sheet: 'tasks', row: {
        id: 'due', subteam_id: 'drive', title: 'Deadline title',
        deadline, assignee: 'דנה', done: false,
    } }] });
    const beforeReminders = requests.length;
    const triggerEvent = { triggerUid: 'hourly-trigger' };
    assert.strictEqual(api.checkDeadlineReminders(triggerEvent), 1);
    assert.strictEqual(api.checkDeadlineReminders(triggerEvent), 0);
    const reminders = requests.slice(beforeReminders);
    assert.strictEqual(reminders.length, 1);
    assert.strictEqual(reminders[0].kind, 'deadline');
    assert.strictEqual(JSON.stringify(reminders[0]).includes('Deadline title'), false);
    const saved = list.find(sheet => sheet.name === 'push_reminders');
    assert.strictEqual(saved.rows.length, 2, 'dedup state persists for the same person/task/deadline');
});

test('legacy people rows without auth columns stay readable', () => {
    const legacyPeople = makeSheet('people', [
        ['id', 'name', 'sort'],
        ['p1', 'דנה', '0'],
    ]);
    const api = loadBackend([legacyPeople]);
    const board = post(api, { action: 'board' });
    assert.strictEqual(board.people.length, 1);
    assert.strictEqual(board.people[0].name, 'דנה');
    assert.strictEqual(board.people[0].is_admin, false);
    assert.strictEqual(board.people[0].has_password, false);
});