/**
 * FRC 4586 Primo robot tasks - Google Apps Script backend.
 *
 * The Google Sheet is the datastore and this script is the API. The browser
 * owns the UI; this script owns account checks, writes, push delivery, and
 * calendar sync.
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
  tasks: [['id', 'subteam_id', 'title', 'deadline', 'done', 'sort', 'description', 'subtasks', 'tags', 'tag_colors', 'assignee', 'calendar_event_id', 'admin_only']],
  people: [['id', 'name', 'sort', 'is_admin', 'password_salt', 'password_hash']],
  labels: [['id', 'name', 'color', 'sort']]
};
var LABEL_COLORS_ = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'gray'];

var CALENDAR_PROP = 'CALENDAR_ID';
var CALENDAR_NAME = 'FRC 4586 משימות';
var APP_URL = 'https://primo4586.github.io/robot-tasks/';
var SESSION_PREFIX = 'SESSION_';
var PUSH_SUBSCRIPTIONS_SHEET = 'push_subscriptions';
var PUSH_REMINDERS_SHEET = 'push_reminders';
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
      case 'board': {
        var admin = isAdminSession_(req.token);
        var tasks = readRows_('tasks')
          .filter(function (task) { return admin || !isTrue_(task.admin_only); })
          .map(function (task) {
            task.admin_only = isTrue_(task.admin_only);
            return task;
          });
        return json_({ subteams: readRows_('subteams'), tasks: tasks, people: publicPeople_(), labels: readRows_('labels') });
      }
      case 'batch': {
        var ops = req.ops || [];
        if (batchTouchesSettings_(ops) && !isAdminOrBootstrap_(req.token)) return json_({ error: 'forbidden' });
        try {
          return json_({ results: batch_(ops, req.token) });
        } catch (err) {
          if (String(err && err.message || err) === 'forbidden') return json_({ error: 'forbidden' });
          throw err;
        }
      }
      case 'login': return json_(login_(req));
      case 'logout': logout_(req.token); return json_({ ok: true });
      case 'session': {
        var person = sessionPerson_(req.token);
        return json_({ person: person ? publicPerson_(person) : null });
      }
      case 'update_user': return json_(updateUser_(req));
      case 'push_config': return json_(pushConfig_(req));
      case 'push_subscription': return json_(savePushSubscription_(req));
      case 'push_unsubscribe': return json_(removePushSubscription_(req));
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

function isTrue_(v) {
  return v === true || v === 'TRUE' || v === 'true';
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

/* ---------------- accounts and admin access ---------------- */

var PEOPLE_AUTH_FIELDS = ['is_admin', 'password_salt', 'password_hash', 'has_password'];

function publicPerson_(p) {
  return {
    id: String(p.id == null ? '' : p.id),
    name: String(p.name == null ? '' : p.name).trim(),
    sort: Number(p.sort) || 0,
    is_admin: isTrue_(p.is_admin),
    has_password: !!(p.password_hash && String(p.password_hash).trim())
  };
}

function publicPeople_() {
  return readRows_('people')
    .map(publicPerson_)
    .filter(function (p) { return p.id && p.name; });
}

function isActiveAdmin_(person) {
  return isTrue_(person && person.is_admin) && !!(person && person.password_hash && String(person.password_hash).trim());
}

function isAdminSession_(token) {
  return isActiveAdmin_(sessionPerson_(token));
}

function stripPeopleAuth_(obj) {
  PEOPLE_AUTH_FIELDS.forEach(function (k) { delete obj[k]; });
}

function bytesToHex_(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i] & 0xff;
    out += ('0' + b.toString(16)).slice(-2);
  }
  return out;
}

function hashPassword_(password, salt) {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(salt) + ':' + String(password),
    Utilities.Charset.UTF_8
  );
  return bytesToHex_(bytes);
}

function newSalt_() {
  var uuid = typeof Utilities !== 'undefined' && Utilities.getUuid ? Utilities.getUuid() : String(Math.random());
  return String(uuid).replace(/-/g, '');
}

function newSessionToken_() {
  return newSalt_() + String(Date.now()).toString(36);
}

function sessionPerson_(token) {
  if (!token) return null;
  var props = scriptProperties_();
  if (!props) return null;
  var id = props.getProperty(SESSION_PREFIX + String(token));
  if (!id) return null;
  var people = readRows_('people');
  for (var i = 0; i < people.length; i++) {
    if (String(people[i].id) === String(id)) return people[i];
  }
  return null;
}

function isAdminOrBootstrap_(token) {
  var people = readRows_('people');
  var hasAdmin = people.some(isActiveAdmin_);
  if (!hasAdmin) return true;
  var person = sessionPerson_(token);
  return !!(person && isActiveAdmin_(person));
}

function batchTouchesSettings_(ops) {
  return Array.isArray(ops) && ops.some(function (op) {
    return op && (op.sheet === 'people' || op.sheet === 'subteams' ||
      (op.sheet === 'labels' && op.op === 'delete'));
  });
}

function validateLabelUpdates_(ops) {
  var updates = ops.filter(function (op) { return op && op.sheet === 'labels' && op.op === 'update'; });
  if (!updates.length) return;
  var labels = readRows_('labels');
  var names = {};
  labels.forEach(function (label) { names['$' + String(label.id)] = String(label.name || '').trim(); });
  var nameChanged = false;
  updates.forEach(function (op) {
    var id = String(op.id == null ? '' : op.id);
    var label = labels.find(function (item) { return String(item.id) === id; });
    if (!label) return;
    var fields = op.fields || {};
    if (Object.prototype.hasOwnProperty.call(fields, 'name')) {
      var name = String(fields.name == null ? '' : fields.name).trim();
      if (!name || name.length > 60 || name.indexOf(',') >= 0) throw new Error('invalid_label');
      names['$' + id] = name;
      if (name !== String(label.name || '').trim()) nameChanged = true;
    }
    if (Object.prototype.hasOwnProperty.call(fields, 'color') &&
        LABEL_COLORS_.indexOf(String(fields.color)) < 0) throw new Error('invalid_label_color');
  });
  if (!nameChanged) return;
  var seen = {};
  labels.forEach(function (label) {
    var id = '$' + String(label.id);
    var name = names[id];
    if (!name) return;
    var key = '$' + name;
    if (seen[key] && seen[key] !== id) throw new Error('duplicate_label');
    seen[key] = id;
  });
}

function migrateLabelTasks_(oldName, newName, color) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('tasks');
  if (!sh) return;
  var h = headers_(sh);
  var tagsCol = h.indexOf('tags');
  var colorsCol = h.indexOf('tag_colors');
  if (tagsCol < 0 || sh.getLastRow() < 2) return;
  for (var rowNum = 2; rowNum <= sh.getLastRow(); rowNum++) {
    var values = sh.getRange(rowNum, 1, 1, h.length).getValues()[0];
    var oldTags = String(values[tagsCol] == null ? '' : values[tagsCol]);
    var tags = oldTags.split(',').map(function (tag) { return tag.trim(); });
    if (tags.indexOf(oldName) < 0) continue;
    var seen = {};
    var nextTags = [];
    tags.forEach(function (tag) {
      var name = tag === oldName ? newName : tag;
      var key = '$' + name;
      if (!name || seen[key]) return;
      seen[key] = true;
      nextTags.push(name);
    });
    var nextTagText = nextTags.join(', ');
    values[tagsCol] = nextTagText;
    sh.getRange(rowNum, tagsCol + 1).setNumberFormat('@').setValue(nextTagText);
    if (colorsCol >= 0) {
      var colors = {};
      try {
        var parsed = JSON.parse(String(values[colorsCol] == null ? '' : values[colorsCol]));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) colors = parsed;
      } catch (err) {}
      delete colors[oldName];
      if (color === 'gray') delete colors[newName];
      else colors[newName] = color;
      var nextColorText = Object.keys(colors).length ? JSON.stringify(colors) : '';
      values[colorsCol] = nextColorText;
      sh.getRange(rowNum, colorsCol + 1).setNumberFormat('@').setValue(nextColorText);
    }
    var task = {};
    h.forEach(function (key, col) { task[key] = cell_(values[col]); });
    syncTaskCalendarRow_(sh, h, rowNum, task);
  }
}

function login_(req) {
  var people = readRows_('people');
  var person = null;
  for (var i = 0; i < people.length; i++) {
    if (String(people[i].id) === String(req.id)) { person = people[i]; break; }
  }
  if (!person) return { error: 'invalid_credentials' };
  var salt = person.password_salt == null ? '' : String(person.password_salt);
  var hash = person.password_hash == null ? '' : String(person.password_hash).trim();
  if (hash) {
    if (!req.password || !salt || hashPassword_(String(req.password), salt) !== hash) {
      return { error: 'invalid_credentials' };
    }
  } else {
    if (isTrue_(person.is_admin)) return { error: 'password_required' };
    if (String(req.password == null ? '' : req.password).trim()) return { error: 'no_password' };
  }
  var props = scriptProperties_();
  if (!props) return { error: 'server_error' };
  var token = newSessionToken_();
  props.setProperty(SESSION_PREFIX + token, String(person.id));
  return { token: token, person: publicPerson_(person) };
}

function logout_(token) {
  if (!token) return;
  var props = scriptProperties_();
  if (props) props.deleteProperty(SESSION_PREFIX + String(token));
}

function ensureColumn_(sh, h, name) {
  var idx = h.indexOf(name);
  if (idx < 0) {
    idx = h.length;
    h.push(name);
    sh.getRange(1, h.length).setValue(name).setFontWeight('bold');
  }
  return idx;
}

function updateUser_(req) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var people = readRows_('people');
    var actor = sessionPerson_(req.token);
    if (people.some(isActiveAdmin_) && !(actor && isActiveAdmin_(actor))) return { error: 'forbidden' };
    var id = req.id == null ? '' : String(req.id);
    var target = null;
    var targetIndex = -1;
    for (var i = 0; i < people.length; i++) {
      if (String(people[i].id) === id) { target = people[i]; targetIndex = i; break; }
    }
    if (!target) return { error: 'not_found' };

    var nextAdmin = isTrue_(target.is_admin);
    var nextSalt = target.password_salt == null ? '' : String(target.password_salt);
    var nextHash = target.password_hash == null ? '' : String(target.password_hash).trim();
    if (req.password) {
      nextSalt = newSalt_();
      nextHash = hashPassword_(String(req.password), nextSalt);
    }
    if (Object.prototype.hasOwnProperty.call(req, 'is_admin')) nextAdmin = isTrue_(req.is_admin);
    if (nextAdmin && !nextHash) return { error: 'password_required' };
    if (isActiveAdmin_(target) && !nextAdmin) {
      var otherAdmins = people.filter(function (p, i) { return i !== targetIndex && isActiveAdmin_(p); }).length;
      if (otherAdmins === 0) return { error: 'last_admin' };
    }

    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('people');
    if (!sh) return { error: 'not_found' };
    var h = headers_(sh);
    var idCol = h.indexOf('id');
    if (idCol < 0) return { error: 'not_found' };
    var values = sh.getDataRange().getValues();
    var rowNum = -1;
    for (var r = 1; r < values.length; r++) {
      if (String(values[r][idCol]) === id) { rowNum = r + 1; break; }
    }
    if (rowNum < 0) return { error: 'not_found' };

    var adminCol = ensureColumn_(sh, h, 'is_admin');
    var saltCol = ensureColumn_(sh, h, 'password_salt');
    var hashCol = ensureColumn_(sh, h, 'password_hash');
    sh.getRange(rowNum, adminCol + 1).setValue(nextAdmin);
    sh.getRange(rowNum, saltCol + 1).setNumberFormat('@').setValue(nextSalt);
    sh.getRange(rowNum, hashCol + 1).setNumberFormat('@').setValue(nextHash);

    return {
      person: publicPerson_({
        id: target.id, name: target.name, sort: target.sort,
        is_admin: nextAdmin, password_hash: nextHash
      })
    };
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- push subscriptions and notifications ---------------- */

function ensurePushSheet_(name, columns) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, columns.length).setNumberFormat('@').setValues([columns]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, columns.length).setFontWeight('bold');
  }
  var h = headers_(sh);
  columns.forEach(function (column) {
    if (h.indexOf(column) < 0) {
      h.push(column);
      sh.getRange(1, h.length).setValue(column).setFontWeight('bold');
    }
  });
  return sh;
}

function pushSettings_() {
  var props = scriptProperties_();
  if (!props) return null;
  var settings = {
    url: String(props.getProperty('PUSH_WORKER_URL') || '').trim(),
    secret: String(props.getProperty('PUSH_WORKER_SECRET') || ''),
    publicKey: String(props.getProperty('PUSH_VAPID_PUBLIC_KEY') || '').trim()
  };
  if (!/^https:\/\/[^/?#@]+\/send$/.test(settings.url) ||
      !settings.secret || !/^[A-Za-z0-9_-]{87}$/.test(settings.publicKey)) return null;
  return settings;
}

function pushConfig_(req) {
  if (!sessionPerson_(req.token)) return { error: 'forbidden' };
  var settings = pushSettings_();
  if (!settings) return { error: 'push_not_configured' };
  return { publicKey: settings.publicKey };
}

function validPushEndpoint_(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return false;
  var match = endpoint.match(/^https:\/\/([^/?#]+)(?:[/?#]|$)/i);
  return !!(match && match[1] && match[1].indexOf('@') < 0);
}

function validPushSubscription_(subscription) {
  return !!(subscription && validPushEndpoint_(subscription.endpoint) &&
    subscription.keys &&
    typeof subscription.keys.p256dh === 'string' &&
    /^[A-Za-z0-9_-]{87}$/.test(subscription.keys.p256dh) &&
    typeof subscription.keys.auth === 'string' &&
    /^[A-Za-z0-9_-]{22}$/.test(subscription.keys.auth));
}

function pushSubscriptionId_(endpoint) {
  return bytesToHex_(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, endpoint, Utilities.Charset.UTF_8
  ));
}

function savePushSubscription_(req) {
  var subscription = req.subscription;
  if (!validPushSubscription_(subscription)) return { error: 'bad_request' };
  if (!pushSettings_()) return { error: 'push_not_configured' };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var person = sessionPerson_(req.token);
    if (!person) return { error: 'forbidden' };
    var sh = ensurePushSheet_(PUSH_SUBSCRIPTIONS_SHEET, ['id', 'person_id', 'endpoint', 'p256dh', 'auth']);
    var h = headers_(sh);
    var rows = readRows_(PUSH_SUBSCRIPTIONS_SHEET);
    var id = pushSubscriptionId_(subscription.endpoint);
    var rowNum = -1;
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].endpoint) === subscription.endpoint) {
        rowNum = i + 2;
        break;
      }
    }
    var values = [id, String(person.id), subscription.endpoint, subscription.keys.p256dh, subscription.keys.auth];
    if (rowNum < 0) rowNum = sh.getLastRow() + 1;
    sh.getRange(rowNum, 1, 1, h.length).setNumberFormat('@')
      .setValues([h.map(function (key) {
        var index = ['id', 'person_id', 'endpoint', 'p256dh', 'auth'].indexOf(key);
        return index < 0 ? '' : values[index];
      })]);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function removePushSubscription_(req) {
  if (!validPushEndpoint_(req.endpoint)) return { error: 'bad_request' };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var person = sessionPerson_(req.token);
    if (!person) return { error: 'forbidden' };
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PUSH_SUBSCRIPTIONS_SHEET);
    if (!sh) return { ok: true, removed: false };
    var h = headers_(sh);
    var personCol = h.indexOf('person_id');
    var endpointCol = h.indexOf('endpoint');
    if (personCol < 0 || endpointCol < 0) return { ok: true, removed: false };
    var values = sh.getDataRange().getValues();
    for (var i = values.length - 1; i > 0; i--) {
      if (String(values[i][personCol]) === String(person.id) &&
          String(values[i][endpointCol]) === req.endpoint) {
        sh.deleteRow(i + 1);
        return { ok: true, removed: true };
      }
    }
    return { ok: true, removed: false };
  } finally {
    lock.releaseLock();
  }
}

function pushSubscriptionsFor_(personId) {
  return readRows_(PUSH_SUBSCRIPTIONS_SHEET).filter(function (row) {
    return String(row.person_id) === String(personId);
  });
}

function deletePushSubscriptionRow_(subscription) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PUSH_SUBSCRIPTIONS_SHEET);
  if (!sh || sh.getLastRow() < 2) return;
  var h = headers_(sh);
  var idCol = h.indexOf('id');
  if (idCol < 0) return;
  var ids = sh.getRange(2, idCol + 1, Math.max(0, sh.getLastRow() - 1), 1).getValues();
  for (var i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]) === String(subscription.id)) sh.deleteRow(i + 2);
  }
}

function deletePushDataForPerson_(personId) {
  [PUSH_SUBSCRIPTIONS_SHEET, PUSH_REMINDERS_SHEET].forEach(function (name) {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
    if (!sh || sh.getLastRow() < 2) return;
    var h = headers_(sh);
    var personCol = h.indexOf('person_id');
    if (personCol < 0) return;
    var values = sh.getDataRange().getValues();
    for (var i = values.length - 1; i > 0; i--) {
      if (String(values[i][personCol]) === String(personId)) sh.deleteRow(i + 1);
    }
  });
}

function deliverPush_(subscription, kind) {
  var settings = pushSettings_();
  if (!settings || typeof UrlFetchApp === 'undefined') return false;
  try {
    var response = UrlFetchApp.fetch(settings.url, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + settings.secret },
      payload: JSON.stringify({
        subscription: {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth }
        },
        kind: kind
      }),
      muteHttpExceptions: true
    });
    var status = response.getResponseCode();
    var result = {};
    try { result = JSON.parse(response.getContentText()); } catch (err) {}
    if ((status === 404 || status === 410) && result.error === 'subscription_expired') {
      deletePushSubscriptionRow_(subscription);
      return false;
    }
    return status >= 200 && status < 300;
  } catch (err) {
    log_('Push send failed.');
    return false;
  }
}

function notifyPerson_(personId, kind) {
  var subscriptions = pushSubscriptionsFor_(personId);
  var delivered = false;
  subscriptions.forEach(function (subscription) {
    if (deliverPush_(subscription, kind)) delivered = true;
  });
  return delivered;
}

function assignedNames_(task) {
  var names = [];
  var taskAssignee = String(task.assignee == null ? '' : task.assignee).trim();
  if (taskAssignee) names.push(taskAssignee);
  String(task.subtasks == null ? '' : task.subtasks).split('\n').forEach(function (line) {
    var match = line.match(/^- \[( |x|X)\] ?(.*)$/);
    if (!match) return;
    var assignee = match[2].match(/^(.*)\s+\[@([^\]]+)\]$/);
    if (assignee && assignee[2].trim()) names.push(assignee[2].trim());
  });
  return names;
}

function subtaskAssignments_(value) {
  var assignments = {};
  String(value == null ? '' : value).split('\n').forEach(function (line) {
    var match = line.match(/^- \[( |x|X)\] ?(.*)$/);
    if (!match) return;
    var assignee = match[2].match(/^(.*)\s+\[@([^\]]+)\]$/);
    if (!assignee || !assignee[2].trim()) return;
    var key = assignee[1].trim() + '\u0000' + assignee[2].trim();
    assignments[key] = true;
  });
  return assignments;
}

function queueAssignmentEvents_(oldTask, task, events) {
  var newlyAssigned = [];
  var oldAssignee = String(oldTask && oldTask.assignee || '').trim();
  var newAssignee = String(task.assignee || '').trim();
  if (newAssignee && newAssignee !== oldAssignee) newlyAssigned.push(newAssignee);
  var oldSubtasks = subtaskAssignments_(oldTask && oldTask.subtasks);
  var newSubtasks = subtaskAssignments_(task.subtasks);
  Object.keys(newSubtasks).forEach(function (assignment) {
    if (!oldSubtasks[assignment]) newlyAssigned.push(assignment.split('\u0000')[1]);
  });
  if (!newlyAssigned.length) return;
  var people = readRows_('people');
  var isPrivate = isTrue_(task.admin_only);
  newlyAssigned.forEach(function (name) {
    people.forEach(function (person) {
      if (String(person.name || '').trim() !== name || (isPrivate && !isActiveAdmin_(person))) return;
      var personId = String(person.id);
      var taskId = String(task.id);
      if (!events.some(function (candidate) {
        return candidate.event.personId === personId &&
          candidate.taskId === taskId && candidate.event.kind === 'assigned';
      })) {
        events.push({ taskId: taskId, event: { personId: personId, kind: 'assigned' } });
      }
    });
  });
}

function sendPushEvents_(events, tasksById) {
  var people = readRows_('people');
  events.forEach(function (candidate) {
    var task = tasksById[candidate.taskId];
    var event = candidate.event;
    var person = people.find(function (item) { return String(item.id) === event.personId; });
    if (!task || !person ||
        assignedNames_(task).indexOf(String(person.name || '').trim()) < 0 ||
        (isTrue_(task.admin_only) && !isActiveAdmin_(person))) return;
    notifyPerson_(event.personId, event.kind);
  });
}

function pushReminderId_(personId, taskId, deadline) {
  return bytesToHex_(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(personId) + '\n' + String(taskId) + '\n' + String(deadline),
    Utilities.Charset.UTF_8
  ));
}

function checkDeadlineReminders(now) {
  var settings = pushSettings_();
  if (!settings) return 0;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    ensurePushSheet_(PUSH_SUBSCRIPTIONS_SHEET, ['id', 'person_id', 'endpoint', 'p256dh', 'auth']);
    var reminderSheet = ensurePushSheet_(PUSH_REMINDERS_SHEET, ['id', 'person_id', 'task_id', 'deadline']);
    var seen = {};
    readRows_(PUSH_REMINDERS_SHEET).forEach(function (row) { seen[String(row.id)] = true; });
    var people = readRows_('people');
    var today = Object.prototype.toString.call(now) === '[object Date]' ?
      deadlineDate_(now) :
      deadlineDate_(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'));
    if (!today) return 0;
    var lastDay = new Date(today);
    lastDay.setDate(lastDay.getDate() + 3);
    var notified = 0;
    readRows_('tasks').forEach(function (task) {
      if (!task.id || isDone_(task.done)) return;
      var deadline = deadlineDate_(task.deadline);
      if (!deadline || deadline < today || deadline > lastDay) return;
      var names = assignedNames_(task);
      var taskPeople = [];
      names.forEach(function (name) {
        people.forEach(function (person) {
          if (!person.id || String(person.name || '').trim() !== name ||
              (isTrue_(task.admin_only) && !isActiveAdmin_(person))) return;
          var personId = String(person.id);
          if (taskPeople.indexOf(personId) < 0) taskPeople.push(personId);
        });
      });
      taskPeople.forEach(function (personId) {
        var id = pushReminderId_(personId, task.id, task.deadline);
        if (seen[id] || !pushSubscriptionsFor_(personId).length) return;
        if (notifyPerson_(personId, 'deadline')) {
          var h = headers_(reminderSheet);
          var row = { id: id, person_id: personId, task_id: String(task.id), deadline: String(task.deadline) };
          reminderSheet.getRange(reminderSheet.getLastRow() + 1, 1, 1, h.length).setNumberFormat('@')
            .setValues([h.map(function (key) { return row[key] || ''; })]);
          seen[id] = true;
          notified++;
        }
      });
    });
    return notified;
  } finally {
    lock.releaseLock();
  }
}

function setupPushNotifications() {
  if (!pushSettings_()) throw new Error('push_not_configured');
  ensurePushSheet_(PUSH_SUBSCRIPTIONS_SHEET, ['id', 'person_id', 'endpoint', 'p256dh', 'auth']);
  ensurePushSheet_(PUSH_REMINDERS_SHEET, ['id', 'person_id', 'task_id', 'deadline']);
  var triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'checkDeadlineReminders') ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger('checkDeadlineReminders').timeBased().everyHours(1).create();
  return 'Push notifications ready; deadline checks run hourly.';
}

/** ops: [{op:'insert', sheet, row}, {op:'update', sheet, id, fields}, {op:'delete', sheet, id}] */
function assertTaskAccess_(ops, token) {
  var admin = isAdminSession_(token);
  var privateById = {};
  readRows_('tasks').forEach(function (task) {
    privateById['$' + String(task.id)] = isTrue_(task.admin_only);
  });
  ops.forEach(function (op) {
    if (!op || op.sheet !== 'tasks') return;
    var id = op.id == null ? '' : String(op.id);
    var key = '$' + id;
    if (op.op === 'insert') {
      var insertedPrivate = isTrue_(op.row && op.row.admin_only);
      if (insertedPrivate && !admin) throw new Error('forbidden');
      if (id) privateById[key] = insertedPrivate;
    } else if (op.op === 'update') {
      var fields = op.fields || {};
      var wasPrivate = !!privateById[key];
      var becomesPrivate = Object.prototype.hasOwnProperty.call(fields, 'admin_only')
        ? isTrue_(fields.admin_only)
        : wasPrivate;
      if ((wasPrivate || becomesPrivate) && !admin) throw new Error('forbidden');
      if (id) privateById[key] = becomesPrivate;
    } else if (op.op === 'delete') {
      if (privateById[key] && !admin) throw new Error('forbidden');
      delete privateById[key];
    }
  });
}

/** ops: [{op:'insert', sheet, row}, {op:'update', sheet, id, fields}, {op:'delete', sheet, id}] */
function batch_(ops, token) {
  if (!Array.isArray(ops) || ops.length > 200) throw new Error('Too many ops');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  var results = [];
  var assignmentEvents = [];
  try {
    subteamNamesCache_ = null;
    assertTaskAccess_(ops, token);
    validateLabelUpdates_(ops);
    var tasksById = {};
    readRows_('tasks').forEach(function (task) { tasksById[String(task.id)] = task; });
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
        if (op.sheet === 'people') stripPeopleAuth_(row);
        if (!row.id) row.id = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        ensure(row);
        if (op.sheet === 'tasks') ensure({ calendar_event_id: '', admin_only: false });
        var rowNum = sh.getLastRow() + 1;
        sh.getRange(rowNum, 1, 1, h.length).setNumberFormat('@')
          .setValues([h.map(function (k) { return toCell_(row[k]); })]);
        if (op.sheet === 'tasks') {
          var taskRow = {};
          h.forEach(function (k) { taskRow[k] = row[k]; });
          syncTaskCalendarRow_(sh, h, rowNum, taskRow);
          queueAssignmentEvents_(tasksById[String(row.id)] || null, taskRow, assignmentEvents);
          tasksById[String(row.id)] = taskRow;
        }
        results.push({ id: row.id });
      } else if (op.op === 'update') {
        var r = findRow(op.id);
        if (r < 0) { results.push({ id: op.id, missing: true }); return; }
        var fields = op.fields || {};
        if (op.sheet === 'people') stripPeopleAuth_(fields);
        delete fields.id;
        ensure(fields);
        if (op.sheet === 'tasks') ensure({ calendar_event_id: '', admin_only: false });
        var vals = sh.getRange(r, 1, 1, h.length).getValues()[0];
        var previousTask = {};
        h.forEach(function (k, j) { previousTask[k] = cell_(vals[j]); });
        h.forEach(function (k, j) { if (k in fields) vals[j] = toCell_(fields[k]); });
        sh.getRange(r, 1, 1, h.length).setNumberFormat('@').setValues([vals]);
        if (op.sheet === 'tasks') {
          var taskUpdate = {};
          h.forEach(function (k, j) { taskUpdate[k] = vals[j]; });
          syncTaskCalendarRow_(sh, h, r, taskUpdate);
          queueAssignmentEvents_(previousTask, taskUpdate, assignmentEvents);
          tasksById[String(op.id)] = taskUpdate;
        } else if (op.sheet === 'labels' &&
                   (Object.prototype.hasOwnProperty.call(fields, 'name') ||
                    Object.prototype.hasOwnProperty.call(fields, 'color'))) {
          var oldLabelName = String(previousTask.name == null ? '' : previousTask.name).trim();
          var newLabelName = String(previousTask.name == null ? '' : vals[h.indexOf('name')]).trim();
          var newLabelColor = String(previousTask.color == null ? '' : vals[h.indexOf('color')]);
          if (LABEL_COLORS_.indexOf(newLabelColor) < 0) newLabelColor = 'gray';
          if (oldLabelName) migrateLabelTasks_(oldLabelName, newLabelName, newLabelColor);
        }
        results.push({ id: op.id });
      } else if (op.op === 'delete') {
        var d = findRow(op.id);
        if (d > 0) {
          if (op.sheet === 'people') {
            var peopleRows = readRows_('people');
            var deleting = peopleRows.find(function (p) { return String(p.id) === String(op.id); });
            if (deleting && isActiveAdmin_(deleting) &&
                peopleRows.filter(isActiveAdmin_).length === 1) {
              throw new Error('last_admin');
            }
          }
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
          if (op.sheet === 'tasks') delete tasksById[String(op.id)];
          if (op.sheet === 'people') deletePushDataForPerson_(op.id);
        }
        results.push({ id: op.id });
      } else {
        throw new Error('unknown op: ' + op.op);
      }
    });
  } finally {
    lock.releaseLock();
  }
  sendPushEvents_(assignmentEvents, tasksById);
  return results;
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
  var active = !!date && !isDone_(task.done) && !isTrue_(task.admin_only);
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
