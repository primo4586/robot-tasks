/**
 * FRC 4586 Primo robot tasks - Google Apps Script backend.
 *
 * The Google Sheet is the datastore and this script is the API. All app logic
 * lives in the site, so new features normally need no change here.
 *
 * Setup: paste into Extensions > Apps Script of the spreadsheet, run setup()
 * once, then deploy as a Web app (Execute as: Me, Who has access: Anyone).
 * See README.md.
 */

var SHEETS = {
  subteams: [['id', 'name', 'sort'],
    ['mechanical', 'מכניקה', '0'],
    ['electrical', 'חשמל', '1'],
    ['programming', 'תכנות', '2'],
    ['drive', 'נהיגה', '3']],
  tasks: [['id', 'subteam_id', 'title', 'deadline', 'done', 'sort', 'description', 'subtasks', 'tags', 'tag_colors', 'assignee', 'calendar_event_id']],
  people: [['id', 'name', 'sort']]
};

var CALENDAR_PROP = 'CALENDAR_ID';
var CALENDAR_NAME = 'FRC 4586 משימות';
var APP_URL = 'https://primo4586.github.io/robot-tasks/';
var subteamNamesCache_ = null;

/** Run once from the editor: creates the tabs with headers and defaults. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SHEETS).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      var data = SHEETS[name];
      sh.getRange(1, 1, data.length, data[0].length).setNumberFormat('@').setValues(data);
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, data[0].length).setFontWeight('bold');
    }
  });
  var first = ss.getSheets()[0];
  if (first.getLastRow() === 0 && !SHEETS[first.getName()]) ss.deleteSheet(first);
}

/* ---------------- HTTP entry points ---------------- */

function doGet() {
  return json_({ ok: true, app: 'frc4586 robot tasks' });
}

function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ error: 'bad_request' }); }
  try {
    switch (req.action) {
      case 'board': return json_({ subteams: readRows_('subteams'), tasks: readRows_('tasks'), people: readRows_('people') });
      case 'batch': return json_({ results: batch_(req.ops || []) });
      default: return json_({ error: 'unknown_action' });
    }
  } catch (err) {
    return json_({ error: 'server_error', message: String(err && err.message || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------------- table access ---------------- */

function sheetFor_(name) {
  if (SHEETS[name] === undefined && !SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name)) {
    throw new Error('no_sheet: ' + name);
  }
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) sh = SpreadsheetApp.getActiveSpreadsheet().insertSheet(name);
  return sh;
}

function headers_(sh) {
  var lastCol = sh.getLastColumn();
  if (lastCol === 0) return [];
  return sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
}

function cell_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  if (v === 'TRUE' || v === 'true') return true;
  if (v === 'FALSE' || v === 'false') return false;
  return v;
}

function readRows_(name) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) return [];
  var values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  var h = values.shift().map(String);
  var out = [];
  values.forEach(function (r) {
    if (!r.some(function (c) { return c !== '' && c !== null; })) return;
    var o = {};
    h.forEach(function (k, j) { if (k) o[k] = cell_(r[j]); });
    out.push(o);
  });
  return out;
}

function toCell_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}

/** ops: [{op:'insert', sheet, row}, {op:'update', sheet, id, fields}, {op:'delete', sheet, id}] */
function batch_(ops) {
  if (!Array.isArray(ops) || ops.length > 200) throw new Error('Too many ops');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    subteamNamesCache_ = null;
    var results = [];
    ops.forEach(function (op) {
      if (Object.keys(SHEETS).indexOf(op.sheet) < 0) throw new Error('forbidden sheet: ' + op.sheet);
      var sh = sheetFor_(op.sheet);
      var h = headers_(sh);
      if (!h.length) {
        h = (SHEETS[op.sheet] ? SHEETS[op.sheet][0] : ['id']).slice();
        sh.getRange(1, 1, 1, h.length).setNumberFormat('@').setValues([h]);
        sh.getRange(1, 1, 1, h.length).setFontWeight('bold');
      }
      var ensure = function (obj) {
        Object.keys(obj).forEach(function (k) {
          if (h.indexOf(k) < 0) { h.push(k); sh.getRange(1, h.length).setValue(k).setFontWeight('bold'); }
        });
      };
      var findRow = function (id) {
        var col = h.indexOf('id');
        if (col < 0 || sh.getLastRow() < 2) return -1;
        var ids = sh.getRange(2, col + 1, sh.getLastRow() - 1, 1).getValues();
        for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
        return -1;
      };
      if (op.op === 'insert') {
        var row = op.row || {};
        if (!row.id) row.id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        ensure(row);
        if (op.sheet === 'tasks') ensure({ calendar_event_id: '' });
        var rowNum = sh.getLastRow() + 1;
        sh.getRange(rowNum, 1, 1, h.length).setNumberFormat('@')
          .setValues([h.map(function (k) { return toCell_(row[k]); })]);
        if (op.sheet === 'tasks') {
          var taskRow = {};
          h.forEach(function (k) { taskRow[k] = row[k]; });
          syncTaskCalendarRow_(sh, h, rowNum, taskRow);
        }
        results.push({ id: row.id });
      } else if (op.op === 'update') {
        var r = findRow(op.id);
        if (r < 0) { results.push({ id: op.id, missing: true }); return; }
        var fields = op.fields || {};
        delete fields.id;
        ensure(fields);
        if (op.sheet === 'tasks') ensure({ calendar_event_id: '' });
        var vals = sh.getRange(r, 1, 1, h.length).getValues()[0];
        h.forEach(function (k, j) { if (k in fields) vals[j] = toCell_(fields[k]); });
        sh.getRange(r, 1, 1, h.length).setNumberFormat('@').setValues([vals]);
        if (op.sheet === 'tasks') {
          var taskUpdate = {};
          h.forEach(function (k, j) { taskUpdate[k] = vals[j]; });
          syncTaskCalendarRow_(sh, h, r, taskUpdate);
        }
        results.push({ id: op.id });
      } else if (op.op === 'delete') {
        var d = findRow(op.id);
        if (d > 0) {
          var deletedEventId = '';
          if (op.sheet === 'tasks') {
            var eventCol = h.indexOf('calendar_event_id');
            if (eventCol >= 0) {
              var eventCell = sh.getRange(d, eventCol + 1, 1, 1).getValues()[0][0];
              deletedEventId = eventCell == null ? '' : String(eventCell).trim();
            }
          }
          sh.deleteRow(d);
          if (deletedEventId) removeTaskCalendarEvent_(deletedEventId);
        }
        results.push({ id: op.id });
      } else {
        throw new Error('unknown op: ' + op.op);
      }
    });
    return results;
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- Google Calendar sync ---------------- */

function isDone_(v) {
  return v === true || v === 'TRUE' || v === 'true';
}

function deadlineDate_(value) {
  if (value === null || value === undefined || value === '') return null;
  if (Object.prototype.toString.call(value) === '[object Date]') {
    if (isNaN(value.getTime())) return null;
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }
  var m = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  var date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return date;
}

function subteamNames_() {
  if (subteamNamesCache_) return subteamNamesCache_;
  var out = {};
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('subteams');
  if (sh && sh.getLastRow() >= 2) {
    var values = sh.getDataRange().getValues();
    var h = values.shift().map(String);
    var idCol = h.indexOf('id');
    var nameCol = h.indexOf('name');
    if (idCol >= 0 && nameCol >= 0) {
      values.forEach(function (r) {
        if (r[idCol]) out[String(r[idCol])] = String(r[nameCol] || '');
      });
    }
  }
  subteamNamesCache_ = out;
  return out;
}

function calendarEventTitle_(task) {
  var title = String(task.title == null ? '' : task.title).trim() || 'משימה';
  var subteam = subteamNames_()[String(task.subteam_id || '')];
  return subteam ? '[' + subteam + '] ' + title : title;
}

function calendarEventDescription_(task) {
  var lines = [];
  var subteam = subteamNames_()[String(task.subteam_id || '')];
  if (subteam) lines.push('תת-צוות: ' + subteam);
  var assignee = String(task.assignee == null ? '' : task.assignee).trim();
  if (assignee) lines.push('אחראי/ת: ' + assignee);
  var tags = String(task.tags == null ? '' : task.tags).trim();
  if (tags) lines.push('תגיות: ' + tags);
  var desc = String(task.description == null ? '' : task.description).trim();
  if (desc) {
    lines.push('');
    lines.push(desc);
  }
  var subtasks = [];
  String(task.subtasks == null ? '' : task.subtasks).split('\n').forEach(function (line) {
    var m = line.match(/^- \[( |x|X)\] ?(.*)$/);
    if (!m) return;
    var body = m[2];
    var who = '';
    var am = body.match(/^(.*)\s+\[@(.*)\]$/);
    if (am) {
      body = am[1];
      who = am[2].trim();
    }
    subtasks.push((m[1] === ' ' ? '☐' : '☑') + ' ' + body + (who ? ' (' + who + ')' : ''));
  });
  if (subtasks.length) {
    lines.push('');
    lines.push('תתי-משימות:');
    lines = lines.concat(subtasks);
  }
  lines.push('');
  lines.push('משימות: ' + APP_URL);
  return lines.join('\n');
}

function scriptProperties_() {
  return typeof PropertiesService !== 'undefined' ? PropertiesService.getScriptProperties() : null;
}

function configuredCalendar_() {
  if (typeof CalendarApp === 'undefined') return null;
  var props = scriptProperties_();
  if (!props) return null;
  var id = props.getProperty(CALENDAR_PROP);
  if (!id) return null;
  try { return CalendarApp.getCalendarById(id); } catch (err) { return null; }
}

function log_(message) {
  if (typeof Logger !== 'undefined') Logger.log(message);
}

/**
 * Run once from the Apps Script editor. Creates (or adopts) the team calendar,
 * stores its id in Script Properties, and syncs all existing tasks.
 */
function setupCalendar() {
  if (typeof CalendarApp === 'undefined' || typeof PropertiesService === 'undefined') {
    throw new Error('CalendarApp is not available');
  }
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty(CALENDAR_PROP);
  var cal = null;
  if (id) {
    try { cal = CalendarApp.getCalendarById(id); } catch (err) { cal = null; }
  }
  if (!cal) {
    var owned = CalendarApp.getOwnedCalendarsByName(CALENDAR_NAME) || [];
    cal = owned.length ? owned[0] : CalendarApp.createCalendar(CALENDAR_NAME, { timeZone: 'Asia/Jerusalem' });
    props.setProperty(CALENDAR_PROP, cal.getId());
  }
  if (cal.getTimeZone() !== 'Asia/Jerusalem') cal.setTimeZone('Asia/Jerusalem');
  subteamNamesCache_ = null;
  var changed = syncCalendar();
  log_('Calendar ready: ' + cal.getName() + ' (' + cal.getId() + '). Events updated: ' + changed);
  return cal.getId();
}

/**
 * Make the calendar match one task: all-day event on the deadline when the
 * task is open, removed when done or without a deadline. Returns the event id.
 */
function syncTaskCalendar_(cal, task) {
  var eventId = String(task.calendar_event_id == null ? '' : task.calendar_event_id).trim();
  var date = deadlineDate_(task.deadline);
  var active = !!date && !isDone_(task.done);
  var existing = null;
  if (eventId) {
    try { existing = cal.getEventById(eventId); } catch (err) { existing = null; }
  }
  if (!active) {
    if (existing) existing.deleteEvent();
    return '';
  }
  var title = calendarEventTitle_(task);
  var description = calendarEventDescription_(task);
  if (existing) {
    existing.setTitle(title);
    existing.setDescription(description);
    existing.setAllDayDate(date);
    return eventId;
  }
  var created = cal.createAllDayEvent(title, date, { description: description });
  return created.getId();
}

function syncTaskCalendarRow_(sh, h, rowNum, task) {
  try {
    var cal = configuredCalendar_();
    if (!cal) return;
    var oldId = String(task.calendar_event_id == null ? '' : task.calendar_event_id).trim();
    var newId = syncTaskCalendar_(cal, task) || '';
    if (newId === oldId) return;
    var col = h.indexOf('calendar_event_id');
    if (col < 0) return;
    sh.getRange(rowNum, col + 1).setNumberFormat('@').setValue(newId);
  } catch (err) {
    // Calendar sync is best effort; the Sheet write has already succeeded.
  }
}

function removeTaskCalendarEvent_(eventId) {
  if (!eventId) return;
  try {
    var cal = configuredCalendar_();
    if (!cal) return;
    var existing = cal.getEventById(String(eventId).trim());
    if (existing) existing.deleteEvent();
  } catch (err) {
    // Calendar sync is best effort.
  }
}

/**
 * Reconcile every task with the calendar. Safe to run any time; used by
 * setupCalendar() and optionally by a time-driven trigger.
 */
function syncCalendar() {
  var cal = configuredCalendar_();
  if (!cal) return 0;
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('tasks');
  if (!sh || sh.getLastRow() < 2) return 0;
  subteamNamesCache_ = null;
  var values = sh.getDataRange().getValues();
  var h = values.shift().map(String);
  if (h.indexOf('id') < 0) return 0;
  var eventCol = h.indexOf('calendar_event_id');
  if (eventCol < 0) {
    h.push('calendar_event_id');
    sh.getRange(1, h.length).setValue('calendar_event_id').setFontWeight('bold');
    eventCol = h.length - 1;
  }
  var changed = 0;
  values.forEach(function (r, i) {
    if (!r.some(function (c) { return c !== '' && c !== null; })) return;
    var task = {};
    h.forEach(function (k, j) { if (k) task[k] = cell_(r[j]); });
    if (!task.id) return;
    var oldId = String(r[eventCol] == null ? '' : r[eventCol]).trim();
    var newId = '';
    try {
      newId = syncTaskCalendar_(cal, task) || '';
    } catch (err) {
      return;
    }
    if (newId !== oldId) {
      sh.getRange(i + 2, eventCol + 1).setNumberFormat('@').setValue(newId);
      changed++;
    }
  });
  return changed;
}
