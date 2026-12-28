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
    vm.runInNewContext(src + '\n;globalThis.__api = { setup, setupCalendar, syncCalendar, doPost };', sandbox);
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
    assert.deepStrictEqual(list.map(s => s.name).sort(), ['people', 'subteams', 'tasks']);
    const sub = list.find(s => s.name === 'subteams');
    assert.deepStrictEqual(sub.rows[0], ['id', 'name', 'sort']);
    assert.strictEqual(sub.rows[1][1], 'מכניקה');
    assert.strictEqual(sub.rows[2][1], 'חשמל');
    assert.strictEqual(sub.rows[3][1], 'תכנות');
    assert.strictEqual(sub.rows[4][1], 'נהיגה');
    const tasks = list.find(s => s.name === 'tasks');
    assert.deepStrictEqual(tasks.rows[0], ['id', 'subteam_id', 'title', 'deadline', 'done', 'sort', 'description', 'subtasks', 'tags', 'tag_colors', 'assignee', 'calendar_event_id']);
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
    assert.deepStrictEqual(legacy.rows[0], ['id', 'subteam_id', 'title', 'deadline', 'done', 'sort', 'description', 'subtasks', 'tags', 'tag_colors', 'assignee', 'calendar_event_id']);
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