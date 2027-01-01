const API_URL = 'https://script.google.com/macros/s/AKfycbwJNVNPS085lVbFN3nRVfIWnjmxau3I8oS4z-n_SB9gOIEuUreGmRhnJeCTmkBEpY99/exec';

const DEFAULT_SUBTEAMS = [
    { id: 'mechanical', name: 'מכניקה' },
    { id: 'electrical', name: 'חשמל' },
    { id: 'programming', name: 'תכנות' },
    { id: 'drive', name: 'נהיגה' },
];

// Board cache so a page can paint the last known board instantly
// instead of waiting for the slow Apps Script round trip.
function createBoardCache(storage, key) {
    return {
        read() {
            try {
                const data = JSON.parse(storage.getItem(key));
                if (data && Array.isArray(data.subteams)) return data;
            } catch (e) {}
            return null;
        },
        write(data) {
            storage.setItem(key, JSON.stringify(data));
        },
    };
}

// Cache the app shell so both pages can open without a network connection;
// board data already lives in the localStorage cache.
if (typeof window !== 'undefined' && 'serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
    });
}

function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function formatDate(isoDate) {
    const d = new Date(isoDate + 'T00:00:00');
    // A hand-typed Sheet deadline can be unparseable; show it as typed, not "Invalid Date".
    if (isNaN(d)) return isoDate;
    return d.toLocaleDateString('he-IL', { month: 'short', day: 'numeric', year: 'numeric' });
}

function isOverdue(task) {
    if (!task.deadline || task.done) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return new Date(task.deadline + 'T00:00:00') < today;
}

function isDueSoon(task) {
    if (!task.deadline || task.done) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const limit = new Date(today);
    limit.setDate(limit.getDate() + 3);
    return new Date(task.deadline + 'T00:00:00') <= limit;
}

async function apiPost(payload, timeoutMs = 15000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const res = await fetch(API_URL, { method: 'POST', body: JSON.stringify(payload), signal: ctrl.signal });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        return data;
    } finally {
        clearTimeout(timer);
    }
}

function notificationErrorMessage(error, stage) {
    const code = error && error.message;
    const name = error && error.name;
    if (code === 'permission_denied' || name === 'NotAllowedError') {
        return 'ההתראות לא הופעלו. אפשר לאשר אותן בהגדרות הדפדפן.';
    }
    if (code === 'secure_context_required') {
        return 'התראות דורשות אתר מאובטח בכתובת HTTPS.';
    }
    if (code === 'service_worker_timeout') {
        return 'ההתראות לא הופעלו כי רכיב השירות לא נטען. רעננו את האתר ונסו שוב.';
    }
    if (code === 'unknown_action') {
        return 'שרת ההתראות עדיין לא עודכן. פרסמו גרסה חדשה של Code.gs באפליקציית Apps Script.';
    }
    if (code === 'push_not_configured') {
        return 'התראות עדיין לא הוגדרו. בדקו את Cloudflare Worker ואת Script Properties.';
    }
    if (code === 'bad_request' || name === 'InvalidAccessError') {
        return 'פרטי VAPID אינם תקינים או שאינם תואמים בין האתר ל-Worker.';
    }
    if (code === 'forbidden') {
        return 'צריך להתחבר מחדש כדי לנהל התראות.';
    }
    if (name === 'InvalidStateError') {
        return 'רכיב ההתראות עדיין נטען. רעננו את האתר ונסו שוב.';
    }
    if (name === 'AbortError' || name === 'NetworkError') {
        return 'שירות ההתראות לא הגיב. בדקו חיבור ונסו שוב.';
    }
    if (name === 'TypeError' && stage === 'browser_subscription') {
        return 'הדפדפן דחה את מפתח ההתראות. בדקו שמפתח VAPID הציבורי והפרטי תואמים.';
    }
    if (name === 'TypeError' && (stage === 'push_config' || stage === 'save_subscription')) {
        return 'לא הצלחנו להתחבר לשרת ההתראות. בדקו את החיבור ואת פרסום Code.gs.';
    }
    const diagnostic = [name, stage].filter(Boolean).join(':') ||
        (typeof code === 'string' && /^[a-z_]+$/.test(code) ? code : '');
    return 'לא הצלחנו לעדכן את ההתראות. בדקו חיבור והרשאות ונסו שוב.' +
        (diagnostic ? ' (' + diagnostic + ')' : '');
}

function normalizeRow(row) {
    return {
        id: String(row.id),
        subteam_id: String(row.subteam_id),
        title: String(row.title),
        deadline: row.deadline ? String(row.deadline) : null,
        done: !!row.done,
        sort: Number(row.sort) || 0,
        description: row.description ? String(row.description) : '',
        subtasks: row.subtasks ? String(row.subtasks) : '',
        tags: row.tags ? String(row.tags) : '',
        tag_colors: row.tag_colors ? String(row.tag_colors) : '',
        assignee: row.assignee ? String(row.assignee).trim() : '',
        admin_only: row.admin_only === true || row.admin_only === 'TRUE' || row.admin_only === 'true',
    };
}

function normalizeLabels(rows) {
    return (rows || [])
        .map(row => ({
            id: String(row && row.id != null ? row.id : ''),
            name: row && row.name != null ? String(row.name).replace(/,/g, ' ').trim() : '',
            color: row && TAG_COLORS.includes(row.color) ? row.color : DEFAULT_TAG_COLOR,
            sort: Number(row && row.sort) || 0,
        }))
        .filter(label => label.id && label.name)
        .sort((a, b) => a.sort - b.sort);
}

function normalizePeople(rows) {
    return (rows || [])
        .map(row => ({
            id: String(row && row.id != null ? row.id : ''),
            name: row && row.name != null ? String(row.name).trim() : '',
            sort: Number(row && row.sort) || 0,
            is_admin: !!(row && row.is_admin),
            has_password: !!(row && row.has_password),
        }))
        .filter(person => person.id && person.name)
        .sort((a, b) => a.sort - b.sort)
        .map(person => ({
            id: person.id,
            name: person.name,
            sort: person.sort,
            is_admin: person.is_admin,
            has_password: person.has_password,
        }));
}

// Task descriptions are stored as a small Markdown subset: **bold** inline,
// lines starting with "- " are bullets. The converters escape all HTML first,
// so user text can never inject markup into the page.

function escapeHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function inlineHtml(escaped) {
    return escaped.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
}

function descriptionToHtml(text) {
    const lines = String(text == null ? '' : text).split('\n');
    const out = [];
    let items = null;
    const flush = () => {
        if (items) {
            out.push('<ul>' + items.join('') + '</ul>');
            items = null;
        }
    };
    lines.forEach(raw => {
        if (raw.startsWith('- ')) {
            if (!items) items = [];
            items.push('<li>' + inlineHtml(escapeHtml(raw.slice(2))) + '</li>');
        } else {
            flush();
            const escaped = inlineHtml(escapeHtml(raw));
            out.push('<div>' + (escaped ? escaped : '<br>') + '</div>');
        }
    });
    flush();
    return out.join('');
}

// contenteditable output is not always well-formed (bare top-level text next
// to a list block, blocks nested inside divs), so this is a small stateful
// tokenizer rather than a regex pipeline: every block boundary asks for a
// newline only when the output is not already at the start of a line. That
// single rule absorbs seams (</div><div>) and missing separators (text<div>)
// alike, and keeps deliberate blank lines (a <br> inside an empty div).
function htmlToMd(html) {
    const s = String(html == null ? '' : html);
    let out = '';
    let atLineStart = true;
    const pushBreak = () => {
        if (!atLineStart) { out += '\n'; atLineStart = true; }
    };
    const BLOCK = /^(?:div|p|h[1-6]|blockquote|pre)$/i;
    const INLINE = /^(?:b|strong)$/i;
    let i = 0;
    while (i < s.length) {
        const lt = s.indexOf('<', i);
        if (lt === -1) { out += s.slice(i); atLineStart = false; break; }
        const text = s.slice(i, lt);
        if (text) { out += text; atLineStart = false; }
        const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/.exec(s.slice(lt));
        if (!m) { out += '<'; atLineStart = false; i = lt + 1; continue; }
        i = lt + m[0].length;
        const closing = m[1] === '/';
        const name = m[2].toLowerCase();
        if (name === 'br') {
            out += '\n'; atLineStart = true;
        } else if (name === 'li') {
            pushBreak();
            if (!closing) { out += '- '; atLineStart = false; }
        } else if (name === 'ul' || name === 'ol') {
            // Pure container: the li tags carry the line structure.
        } else if (INLINE.test(name)) {
            out += '**';
        } else if (BLOCK.test(name)) {
            pushBreak();
        } else {
            // Unknown tag: treat as a block boundary; dedup keeps it harmless.
            pushBreak();
        }
    }
    out = out.replace(/&nbsp;/gi, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&amp;/g, '&');
    return out.split('\n').map(l => l.trim()).join('\n')
        .replace(/^\n+|\n+$/g, '');
}

// Subtasks are stored as checklist lines: "- [ ] text" / "- [x] text".
// An assignee rides at the end of the line as " [@name]" so it belongs to
// that line (old clients keep the suffix when they toggle or edit it).

const SUBTASK_RE = /^- \[( |x|X)\] ?(.*)$/;

function splitSubtaskAssignee(body) {
    const m = body.match(/^(.*)\s+\[@(.*)\]$/);
    if (!m) return { text: body, assignee: '' };
    const assignee = m[2].trim();
    if (!assignee) return { text: body, assignee: '' };
    return { text: m[1], assignee };
}

function parseSubtasks(text) {
    const items = [];
    String(text == null ? '' : text).split('\n').forEach(line => {
        const m = line.match(SUBTASK_RE);
        if (!m) return;
        const body = splitSubtaskAssignee(m[2]);
        items.push({ done: m[1] !== ' ', text: body.text, assignee: body.assignee });
    });
    return items;
}

function serializeSubtasks(items) {
    return (items || []).map(it => {
        const assignee = String(it.assignee == null ? '' : it.assignee).trim();
        return '- [' + (it.done ? 'x' : ' ') + '] ' + it.text + (assignee ? ' [@' + assignee + ']' : '');
    }).join('\n');
}

function renameAssigneeInSubtasks(text, fromName, toName) {
    if (!fromName) return text;
    const nextName = String(toName == null ? '' : toName).trim();
    let changed = false;
    const lines = String(text == null ? '' : text).split('\n').map(line => {
        const m = line.match(SUBTASK_RE);
        if (!m) return line;
        const body = splitSubtaskAssignee(m[2]);
        if (body.assignee !== fromName) return line;
        changed = true;
        const done = m[1] !== ' ';
        return '- [' + (done ? 'x' : ' ') + '] ' + body.text + (nextName ? ' [@' + nextName + ']' : '');
    });
    return changed ? lines.join('\n') : text;
}

// Tags are a free-form comma-separated list of names in one cell; their
// chosen colors live in a separate JSON cell keyed by tag name, so the names
// stay readable by older clients. Gray is the default and is not stored.
const TAG_COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'gray'];
const TAG_COLOR_LABELS = {
    red: 'אדום',
    orange: 'כתום',
    yellow: 'צהוב',
    green: 'ירוק',
    blue: 'כחול',
    purple: 'סגול',
    pink: 'ורוד',
    gray: 'אפור',
};
const DEFAULT_TAG_COLOR = 'gray';

function parseTags(text) {
    const tags = [];
    String(text == null ? '' : text).split(',').forEach(raw => {
        const tag = raw.trim();
        if (tag && !tags.includes(tag)) tags.push(tag);
    });
    return tags;
}

function parseTagColors(text) {
    const colors = {};
    if (!text) return colors;
    try {
        const data = JSON.parse(String(text));
        if (data && typeof data === 'object' && !Array.isArray(data)) {
            Object.keys(data).forEach(name => {
                if (TAG_COLORS.includes(data[name])) colors[name] = data[name];
            });
        }
    } catch (e) {
        // Bad color data falls back to the default; the tag names still show.
    }
    return colors;
}

function parseTagEntries(tagsText, colorsText) {
    const colors = parseTagColors(colorsText);
    return parseTags(tagsText).map(name => ({
        name,
        color: TAG_COLORS.includes(colors[name]) ? colors[name] : DEFAULT_TAG_COLOR,
    }));
}

function serializeTagEntries(entries) {
    const names = [];
    const colors = {};
    (entries || []).forEach(entry => {
        const name = String(entry && entry.name != null ? entry.name : '').replace(/,/g, ' ').trim();
        if (!name || names.includes(name)) return;
        names.push(name);
        const color = TAG_COLORS.includes(entry.color) ? entry.color : DEFAULT_TAG_COLOR;
        if (color !== DEFAULT_TAG_COLOR) colors[name] = color;
    });
    return {
        tags: names.join(', '),
        tag_colors: Object.keys(colors).length ? JSON.stringify(colors) : '',
    };
}

function renameTagEntries(entries, fromName, toName, color) {
    const renamed = [];
    (entries || []).forEach(entry => {
        const name = entry.name === fromName ? toName : entry.name;
        const existing = renamed.find(item => item.name === name);
        if (existing) {
            if (name === toName) existing.color = color;
            return;
        }
        renamed.push({ name, color: name === toName ? color : entry.color });
    });
    return renamed;
}

// The label picker shows the saved label catalog plus any tags still living
// only on old tasks, so existing labels stay visible before the labels tab is
// populated. Saved catalog colors win.
function mergeLabelCatalog(labels, tasks) {
    const byName = new Map();
    (labels || []).forEach(label => {
        if (!label || !label.name) return;
        byName.set(label.name, {
            name: label.name,
            color: TAG_COLORS.includes(label.color) ? label.color : DEFAULT_TAG_COLOR,
        });
    });
    (tasks || []).forEach(task => {
        parseTagEntries(task && task.tags, task && task.tag_colors).forEach(entry => {
            if (!byName.has(entry.name)) byName.set(entry.name, entry);
        });
    });
    return [...byName.values()];
}

function createTagList(tagsText, colorsText) {
    const entries = parseTagEntries(tagsText, colorsText);
    if (entries.length === 0) return null;
    const list = document.createElement('div');
    list.className = 'task-tags';
    entries.forEach(entry => {
        const chip = document.createElement('span');
        chip.className = 'tag tag-color-' + entry.color;
        chip.textContent = entry.name;
        list.appendChild(chip);
    });
    return list;
}

function createAssigneeBadge(name) {
    const text = String(name == null ? '' : name).trim();
    if (!text) return null;
    const badge = document.createElement('span');
    badge.className = 'assignee-badge';
    badge.title = 'אחראי/ת: ' + text;
    badge.textContent = '👤 ' + text;
    return badge;
}

function createAdminOnlyBadge() {
    const badge = document.createElement('span');
    badge.className = 'admin-only-badge';
    badge.textContent = '🔒 מנהלים בלבד';
    return badge;
}

// The one reveal/collapse bar shared by the manage card and the dashboard
// row. A full-width button with a label and rotating chevron, so the state
// (closed = "הצג פרטים", open = "הסתר פרטים" on navy) is impossible to miss.
function createExpandBar() {
    const bar = document.createElement('button');
    bar.type = 'button';
    bar.className = 'task-expand-bar';

    const label = document.createElement('span');
    label.className = 'expand-label';
    bar.appendChild(label);

    const ns = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(ns, 'svg');
    icon.setAttribute('class', 'expand-chev');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M6 9.5l6 6 6-6');
    icon.appendChild(path);
    bar.appendChild(icon);

    setExpandBar(bar, false);
    return bar;
}

function setExpandBar(bar, open) {
    bar.setAttribute('aria-expanded', String(open));
    bar.querySelector('.expand-label').textContent = open ? 'הסתר פרטים' : 'הצג פרטים';
}

function urgencyRank(task) {
    if (task.done) return 3;
    if (!task.deadline) return 2;
    if (isOverdue(task)) return 0;
    if (isDueSoon(task)) return 1;
    return 2;
}

function sortTasks(tasks) {
    return tasks.slice().sort((a, b) => {
        const rank = urgencyRank(a) - urgencyRank(b);
        if (rank !== 0) return rank;
        const da = a.deadline || '9999-12-31';
        const db = b.deadline || '9999-12-31';
        if (da !== db) return da < db ? -1 : 1;
        return a.sort - b.sort;
    });
}
