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
  tasks: [['id', 'subteam_id', 'title', 'deadline', 'done', 'sort', 'description', 'subtasks', 'tags', 'tag_colors', 'assignee']],
  people: [['id', 'name', 'sort']]
};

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
        sh.getRange(sh.getLastRow() + 1, 1, 1, h.length).setNumberFormat('@')
          .setValues([h.map(function (k) { return toCell_(row[k]); })]);
        results.push({ id: row.id });
      } else if (op.op === 'update') {
        var r = findRow(op.id);
        if (r < 0) { results.push({ id: op.id, missing: true }); return; }
        var fields = op.fields || {};
        delete fields.id;
        ensure(fields);
        var vals = sh.getRange(r, 1, 1, h.length).getValues()[0];
        h.forEach(function (k, j) { if (k in fields) vals[j] = toCell_(fields[k]); });
        sh.getRange(r, 1, 1, h.length).setNumberFormat('@').setValues([vals]);
        results.push({ id: op.id });
      } else if (op.op === 'delete') {
        var d = findRow(op.id);
        if (d > 0) sh.deleteRow(d);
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
