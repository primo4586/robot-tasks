const configured = API_URL !== 'PASTE_WEB_APP_URL_HERE';
const POLL_MS = 10 * 1000; // 10s

const Local = createBoardCache(localStorage, 'frc4586-tasks');
const PENDING_KEY = 'frc4586-pending-ops';
const AUTH_KEY = 'frc4586-auth';

function readAuth() {
    try {
        const data = JSON.parse(localStorage.getItem(AUTH_KEY));
        if (data && data.token && data.person && data.person.id) return data;
    } catch (e) {}
    return null;
}

let pushTransition = 0;

function setAuth(value) {
    const previous = auth;
    auth = value || null;
    let cleanup = Promise.resolve();
    if (previous && (!auth || auth.token !== previous.token)) {
        pushTransition++;
        cleanup = clearPushSubscription(previous.token);
    }
    if (auth) localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
    else localStorage.removeItem(AUTH_KEY);
    return cleanup;
}

let auth = readAuth();

const state = {
    subteams: [],
    tasks: {},
    people: [],
    labels: [],
    activeSubteam: null,
};

// Task ids whose details the student opened. Kept outside state so the 10s
// poll re-render (and ticking a subtask) never snaps a card shut.
const expandedTasks = new Set();

function tasksFor(subteamId) {
    if (!state.tasks[subteamId]) state.tasks[subteamId] = [];
    return state.tasks[subteamId];
}

function applyBoard(subteams, tasks, people, labels) {
    state.subteams = subteams;
    state.tasks = isAdminSession() ? tasks : Object.fromEntries(
        Object.entries(tasks).map(([id, list]) => [id, list.filter(task => !task.admin_only)])
    );
    state.people = people || [];
    state.labels = normalizeLabels(labels);
    if (auth && auth.person) {
        const me = state.people.find(p => p.id === auth.person.id);
        if (me && me.name && me.name !== auth.person.name) {
            setAuth({ token: auth.token, person: Object.assign({}, auth.person, { name: me.name }) });
        }
    }
    if (!state.subteams.some(s => s.id === state.activeSubteam)) {
        state.activeSubteam = state.subteams[0] ? state.subteams[0].id : null;
    }
}

function cacheBoard() {
    Local.write({ subteams: state.subteams, tasks: state.tasks, people: state.people, labels: state.labels });
}

function hidePrivateTasks() {
    let removed = false;
    let editingPrivateTask = false;
    Object.keys(state.tasks).forEach(id => {
        const tasks = state.tasks[id];
        if (tasks.some(task => task.admin_only)) removed = true;
        if (editingTaskId && tasks.some(task => task.id === editingTaskId && task.admin_only)) {
            editingPrivateTask = true;
        }
        state.tasks[id] = tasks.filter(task => !task.admin_only);
    });
    if (removed) {
        if (editingPrivateTask) closeModal();
        cacheBoard();
        render();
    }
}

let writeEpoch = 0;
let boardLoaded = false;
let syncing = null;
let syncAgain = false;

// Writes made offline (or while the server is unreachable) sit in this
// localStorage queue and replay in order on the next successful sync.
function readQueue() {
    try {
        const queue = JSON.parse(localStorage.getItem(PENDING_KEY));
        if (Array.isArray(queue)) return queue;
    } catch (e) {}
    return [];
}

function writeQueue(queue) {
    if (queue.length === 0) localStorage.removeItem(PENDING_KEY);
    else localStorage.setItem(PENDING_KEY, JSON.stringify(queue));
}

function dropPrivateTaskOps() {
    const queue = readQueue();
    const kept = queue.filter(op => !isAdminOnlyTaskOp(op));
    if (kept.length !== queue.length) writeQueue(kept);
    return queue.length - kept.length;
}

async function refreshFromRemote() {
    if (readQueue().length > 0) return;
    const epoch = writeEpoch;
    const data = await apiPost({ action: 'board', token: auth ? auth.token : '' });
    // A write may have started while this fetch was in flight; the answer
    // is then older than local state, so do not repaint over it.
    if (writeEpoch !== epoch || readQueue().length > 0) return;
    const tasks = {};
    (data.tasks || []).forEach(row => {
        const task = normalizeRow(row);
        if (!tasks[task.subteam_id]) tasks[task.subteam_id] = [];
        tasks[task.subteam_id].push(task);
    });
    Object.values(tasks).forEach(list => list.sort((a, b) => a.sort - b.sort));
    const subteams = (data.subteams || [])
        .slice()
        .sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0))
        .map(s => ({ id: String(s.id), name: String(s.name) }));
    const people = normalizePeople(data.people);
    const labels = normalizeLabels(data.labels);
    applyBoard(subteams, tasks, people, labels);
    cacheBoard();
    boardLoaded = true;
    render();
}

function isSettingsOp(op) {
    return !!op && (op.sheet === 'people' || op.sheet === 'subteams' ||
        (op.sheet === 'labels' && op.op === 'delete'));
}

function isAdminOnlyTaskOp(op) {
    if (!op || op.sheet !== 'tasks') return false;
    const marked = value => value === true || value === 'TRUE' || value === 'true';
    if (marked(op._admin_only) || marked(op.row && op.row.admin_only) || marked(op.fields && op.fields.admin_only)) return true;
    const id = String(op.id || (op.row && op.row.id) || '');
    return Object.values(state.tasks).some(list => list.some(task => task.id === id && task.admin_only));
}

async function flushPending() {
    let warned = false;
    while (readQueue().length > 0) {
        if (navigator.onLine === false) return;
        const batch = readQueue().slice(0, 200);
        try {
            await apiPost({ action: 'batch', ops: batch, token: auth ? auth.token : '' });
            const queue = readQueue();
            queue.splice(0, batch.length);
            writeQueue(queue);
        } catch (err) {
            if (err && err.message === 'forbidden' &&
                batch.some(op => isSettingsOp(op) || isAdminOnlyTaskOp(op))) {
                // Protected offline edits must not wedge public task edits behind them.
                const rest = readQueue().slice(batch.length);
                const kept = batch.filter(op => !isSettingsOp(op) && !isAdminOnlyTaskOp(op));
                writeQueue(kept.concat(rest));
                if (!warned) {
                    warned = true;
                    const hasSettings = batch.some(isSettingsOp);
                    const hasPrivateTasks = batch.some(isAdminOnlyTaskOp);
                    alert(hasSettings && hasPrivateTasks
                        ? 'שינויי ההגדרות והמשימות למנהלים בלבד לא נשמרו כי נדרשת התחברות של חשבון מנהל/ת.'
                        : hasPrivateTasks
                            ? 'המשימות למנהלים בלבד לא נשמרו כי נדרשת התחברות של חשבון מנהל/ת.'
                            : 'שינויי ההגדרות לא נשמרו כי נדרשת התחברות של חשבון מנהל/ת.');
                }
                continue;
            }
            throw err;
        }
    }
}

function syncNow() {
    if (!configured) return Promise.resolve();
    if (syncing) {
        syncAgain = true;
        return syncing;
    }
    syncing = (async () => {
        try {
            do {
                syncAgain = false;
                await flushPending();
                if (readQueue().length === 0 && navigator.onLine !== false) {
                    await refreshFromRemote();
                }
            } while (syncAgain);
        } catch (e) {
            // Offline or server hiccup: keep the local board and queued
            // edits; the next poll, focus or online event retries.
        } finally {
            syncing = null;
        }
    })();
    return syncing;
}

function commit(ops) {
    if (!configured || !ops || ops.length === 0) return;
    writeEpoch++;
    const queue = readQueue();
    queue.push(...ops.map(op => {
        if (!op || op.sheet !== 'tasks') return op;
        const id = String(op.id || (op.row && op.row.id) || '');
        const task = Object.values(state.tasks).flat().find(item => item.id === id);
        return isAdminOnlyTaskOp(op) || (task && task.admin_only)
            ? Object.assign({}, op, { _admin_only: true })
            : op;
    }));
    writeQueue(queue);
    syncNow();
}

function isActiveAdmin(person) {
    return !!(person && person.is_admin && person.has_password);
}

function hasActiveAdmin() {
    return state.people.some(isActiveAdmin);
}

function isAdminSession() {
    return !!(auth && auth.person && isActiveAdmin(auth.person));
}

function canManageSettings() {
    if (!configured) return true;
    return isAdminSession() || !hasActiveAdmin();
}

function renderAuthUI() {
    const authBtn = document.getElementById('auth-btn');
    const manageBtn = document.getElementById('manage-btn');
    if (!authBtn || !manageBtn) return;
    if (!configured) {
        authBtn.hidden = true;
        manageBtn.hidden = false;
        return;
    }
    authBtn.hidden = false;
    if (auth && auth.person) {
        authBtn.textContent = '👤 ' + auth.person.name + ' · יציאה';
        authBtn.title = 'יציאה מהחשבון';
    } else {
        authBtn.textContent = '🔑 התחברות';
        authBtn.title = 'התחברות לחשבון';
    }
    manageBtn.hidden = !(canManageSettings() || subteamModal.classList.contains('active'));
}

function authErrorMessage(code) {
    if (code === 'password_required') return 'כדי להפוך לחשבון מנהל/ת צריך קודם לקבוע סיסמה.';
    if (code === 'last_admin') return 'צריך להשאיר לפחות חשבון מנהל/ת אחד.';
    if (code === 'forbidden') return 'רק חשבון מנהל/ת יכול לשנות את ההגדרות. התחברו מחדש.';
    if (code === 'not_found') return 'המשתמש לא נמצא. רעננו את הדף ונסו שוב.';
    return 'לא הצלחנו לשמור. נסו שוב.';
}

async function saveUserAuth(person, changes) {
    try {
        // Make sure a just-added person exists on the server before we
        // try to attach a password or admin flag to them. syncNow also
        // serializes against any flush already in flight.
        await syncNow();
        const data = await apiPost(Object.assign({
            action: 'update_user',
            token: auth ? auth.token : '',
            id: person.id,
        }, changes));
        const updated = data.person || {};
        person.is_admin = !!updated.is_admin;
        person.has_password = !!updated.has_password;
        const current = state.people.find(p => p.id === person.id);
        if (current && current !== person) {
            current.is_admin = !!updated.is_admin;
            current.has_password = !!updated.has_password;
        }
        cacheBoard();
        if (auth && auth.person && auth.person.id === person.id) {
            setAuth({ token: auth.token, person: Object.assign({}, auth.person, updated) });
        }
        if (!isAdminSession()) {
            if (dropPrivateTaskOps()) alert('שינויים שלא הסתנכרנו במשימות למנהלים בלבד הוסרו מהמכשיר לאחר שינוי ההרשאה.');
            hidePrivateTasks();
            if (subteamModal.classList.contains('active')) closeSubteamModal();
        }
        return updated;
    } catch (err) {
        const code = err && err.message;
        alert(authErrorMessage(code));
        if (code === 'forbidden') refreshSession();
        return null;
    }
}

async function refreshSession() {
    if (!auth || !auth.token) return;
    try {
        const data = await apiPost({ action: 'session', token: auth.token });
        if (!data.person) {
            const wasOpen = subteamModal.classList.contains('active');
            setAuth(null);
            if (dropPrivateTaskOps()) alert('שינויים שלא הסתנכרנו במשימות למנהלים בלבד הוסרו מהמכשיר לאחר שההרשאה הסתיימה.');
            hidePrivateTasks();
            if (wasOpen) closeSubteamModal();
        } else {
            setAuth({ token: auth.token, person: data.person });
            if (!isAdminSession()) {
                if (dropPrivateTaskOps()) alert('שינויים שלא הסתנכרנו במשימות למנהלים בלבד הוסרו מהמכשיר לאחר שינוי ההרשאה.');
                hidePrivateTasks();
                if (subteamModal.classList.contains('active')) closeSubteamModal();
            }
        }
    } catch (e) {
        // Offline: keep the local session until the network returns.
    }
    renderAuthUI();
    updateNotificationsButton();
}

window.addEventListener('storage', e => {
    if (e.key !== AUTH_KEY) return;
    const previousAuth = auth;
    auth = readAuth();
    if (previousAuth && (!auth || auth.token !== previousAuth.token)) {
        pushTransition++;
        clearPushSubscription(previousAuth.token);
    }
    if (!isAdminSession()) {
        if (dropPrivateTaskOps()) alert('שינויים שלא הסתנכרנו במשימות למנהלים בלבד הוסרו מהמכשיר לאחר היציאה.');
        hidePrivateTasks();
    }
    renderAuthUI();
    updateNotificationsButton();
    syncNow();
});

function renderTabs() {
    const tabs = document.getElementById('subteam-tabs');
    tabs.innerHTML = '';

    state.subteams.forEach(subteam => {
        const btn = document.createElement('button');
        btn.className = 'subteam-btn' + (subteam.id === state.activeSubteam ? ' active' : '');
        btn.textContent = subteam.name;
        btn.addEventListener('click', () => {
            state.activeSubteam = subteam.id;
            render();
        });
        tabs.appendChild(btn);
    });
}

function render() {
    renderAuthUI();
    if (!state.activeSubteam) return;
    const subteam = state.subteams.find(s => s.id === state.activeSubteam);
    document.getElementById('current-subteam').textContent = 'משימות ' + subteam.name;
    document.getElementById('add-task-btn').disabled = false;

    renderTabs();

    const list = document.getElementById('task-list');
    const tasks = tasksFor(state.activeSubteam);

    if (tasks.length === 0) {
        list.innerHTML = '<div class="empty-state">אין משימות עדיין. הוסיפו משימה כדי להתחיל!</div>';
        return;
    }

    list.innerHTML = '';
    const entries = tasks.map((task, index) => ({ task, index }));
    const active = entries.filter(e => !e.task.done);
    const done = entries.filter(e => e.task.done);

    active.forEach(e => list.appendChild(taskItem(e.task, e.index)));

    if (done.length > 0) {
        const divider = document.createElement('div');
        divider.className = 'done-divider';
        divider.textContent = 'הושלמו';
        list.appendChild(divider);
        done.forEach(e => list.appendChild(taskItem(e.task, e.index)));
    }
}

function renderLoading() {
    document.getElementById('add-task-btn').disabled = true;
    const list = document.getElementById('task-list');
    list.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'loading-state';
    const spinner = document.createElement('div');
    spinner.className = 'spinner';
    const text = document.createElement('div');
    text.textContent = 'טוען את המשימות מהלוח המשותף…';
    box.appendChild(spinner);
    box.appendChild(text);
    list.appendChild(box);
}

function renderStartupError() {
    document.getElementById('add-task-btn').disabled = true;
    const list = document.getElementById('task-list');
    list.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'error-state';
    const text = document.createElement('div');
    text.textContent = 'לא הצלחנו לטעון את המשימות. בדקו את החיבור ונסו שוב.';
    const retry = document.createElement('button');
    retry.className = 'btn-primary';
    retry.textContent = 'נסה שוב';
    retry.addEventListener('click', () => init());
    box.appendChild(text);
    box.appendChild(retry);
    list.appendChild(box);
}

function taskItem(task, index) {
    const item = document.createElement('div');
    item.className = 'task-item' + (task.done ? ' completed' : '');
    item.draggable = true;
    item.dataset.index = index;

    const handle = document.createElement('span');
    handle.className = 'drag-handle';
    handle.textContent = '⠿';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'task-checkbox';
    checkbox.checked = task.done;
    checkbox.addEventListener('change', () => toggleTask(index));

    const content = document.createElement('div');
    content.className = 'task-content';

    // Title row carries the edit/delete buttons so they never float
    // mid-card; all details live in one collapsible body.
    const head = document.createElement('div');
    head.className = 'task-head';
    const title = document.createElement('div');
    title.className = 'task-title';
    title.textContent = task.title;
    head.appendChild(title);
    if (task.admin_only) head.appendChild(createAdminOnlyBadge());

    const subItems = parseSubtasks(task.subtasks);
    const hasDetail = subItems.length > 0 || !!task.description;
    let body = null;

    const actions = document.createElement('div');
    actions.className = 'task-actions';

    const editBtn = document.createElement('button');
    editBtn.textContent = '✏️';
    editBtn.title = 'עריכת משימה';
    editBtn.addEventListener('click', () => openTaskModal(task));

    const deleteBtn = document.createElement('button');
    deleteBtn.textContent = '🗑️';
    deleteBtn.title = 'מחיקת משימה';
    deleteBtn.addEventListener('click', () => deleteTask(index));

    actions.appendChild(editBtn);
    actions.appendChild(deleteBtn);
    head.appendChild(actions);
    content.appendChild(head);

    if (task.deadline) {
        const deadline = document.createElement('div');
        deadline.className = 'task-deadline' + (isOverdue(task) ? ' overdue' : '');
        deadline.textContent = (isOverdue(task) ? 'באיחור: ' : 'יעד: ') + formatDate(task.deadline);
        content.appendChild(deadline);
    }

    const assignee = createAssigneeBadge(task.assignee);
    if (assignee) content.appendChild(assignee);

    const tags = createTagList(task.tags, task.tag_colors);
    if (tags) content.appendChild(tags);

    if (hasDetail) {
        // The reveal bar sits between the summary and the body, so it stays
        // in the same place whether the card is open or closed.
        const bar = createExpandBar();
        content.appendChild(bar);

        body = document.createElement('div');
        body.className = 'task-body';

        if (subItems.length > 0) {
            const box = document.createElement('div');
            box.className = 'task-subtasks';

            const subHead = document.createElement('div');
            subHead.className = 'subtask-head';
            const label = document.createElement('span');
            label.textContent = 'תתי משימות';
            const count = document.createElement('span');
            count.className = 'subtask-count';
            count.textContent = subItems.filter(s => s.done).length + '/' + subItems.length;
            subHead.appendChild(label);
            subHead.appendChild(count);
            box.appendChild(subHead);

            subItems.forEach((sub, i) => {
                const row = document.createElement('label');
                row.className = 'subtask-row';
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = sub.done;
                cb.addEventListener('change', () => toggleSubtask(task, i));
                const txt = document.createElement('span');
                txt.textContent = sub.text;
                if (sub.done) txt.className = 'done';
                row.appendChild(cb);
                row.appendChild(txt);
                const subAssignee = createAssigneeBadge(sub.assignee);
                if (subAssignee) row.appendChild(subAssignee);
                box.appendChild(row);
            });
            body.appendChild(box);
        }

        if (task.description) {
            const desc = document.createElement('div');
            desc.className = 'task-description';
            desc.innerHTML = descriptionToHtml(task.description);
            body.appendChild(desc);
        }

        content.appendChild(body);

        const setExpanded = open => {
            body.hidden = !open;
            setExpandBar(bar, open);
            item.classList.toggle('expanded', open);
            if (open) expandedTasks.add(task.id);
            else expandedTasks.delete(task.id);
        };
        setExpanded(expandedTasks.has(task.id));

        bar.addEventListener('click', () => setExpanded(body.hidden));

        // One tap anywhere on the card works too, except on its own controls
        // (done box, subtask ticks, edit, delete, the bar itself).
        item.addEventListener('click', e => {
            if (e.target.closest('input, button, label, a')) return;
            setExpanded(body.hidden);
        });
    }

    item.appendChild(handle);
    item.appendChild(checkbox);
    item.appendChild(content);

    item.addEventListener('dragstart', onDragStart);
    item.addEventListener('dragover', onDragOver);
    item.addEventListener('drop', onDrop);
    item.addEventListener('dragend', onDragEnd);

    return item;
}

function addTask(title, deadline, description, subtasks, tags, tagColors, assignee, adminOnly) {
    const tasks = tasksFor(state.activeSubteam);
    const task = {
        id: newId(), title, deadline: deadline || null, done: false, sort: tasks.length,
        description: description || '', subtasks: subtasks || '',
        tags: tags || '', tag_colors: tagColors || '', assignee: assignee || '', admin_only: !!adminOnly,
    };
    tasks.push(task);
    cacheBoard();
    render();
    commit([{
        op: 'insert',
        sheet: 'tasks',
        row: {
            id: task.id, subteam_id: state.activeSubteam, title, deadline: task.deadline || '',
            done: false, sort: task.sort, description: task.description, subtasks: task.subtasks,
            tags: task.tags, tag_colors: task.tag_colors, assignee: task.assignee, admin_only: task.admin_only,
        },
    }]);
}

function toggleTask(index) {
    const task = tasksFor(state.activeSubteam)[index];
    task.done = !task.done;
    cacheBoard();
    render();
    commit([{ op: 'update', sheet: 'tasks', id: task.id, fields: { done: task.done } }]);
}

function toggleSubtask(task, itemIndex) {
    const items = parseSubtasks(task.subtasks);
    if (!items[itemIndex]) return;
    items[itemIndex].done = !items[itemIndex].done;
    task.subtasks = serializeSubtasks(items);
    cacheBoard();
    render();
    commit([{ op: 'update', sheet: 'tasks', id: task.id, fields: { subtasks: task.subtasks } }]);
}

function deleteTask(index) {
    const tasks = tasksFor(state.activeSubteam);
    if (!confirm('למחוק את המשימה?')) return;
    const [task] = tasks.splice(index, 1);
    cacheBoard();
    render();
    commit([{ op: 'delete', sheet: 'tasks', id: task.id, _admin_only: task.admin_only }]);
}

function reorderTask(fromIndex, toIndex) {
    const tasks = tasksFor(state.activeSubteam);
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= tasks.length) return;
    const [moved] = tasks.splice(fromIndex, 1);
    tasks.splice(toIndex, 0, moved);
    const ops = tasks
        .map((task, i) => (task.sort === i ? null : { op: 'update', sheet: 'tasks', id: task.id, fields: { sort: i } }))
        .filter(Boolean);
    tasks.forEach((task, i) => { task.sort = i; });
    cacheBoard();
    render();
    commit(ops);
}

let dragSourceIndex = null;

function onDragStart(e) {
    dragSourceIndex = Number(e.currentTarget.dataset.index);
    e.currentTarget.style.opacity = '0.4';
}

function onDragOver(e) {
    e.preventDefault();
}

function onDrop(e) {
    e.preventDefault();
    const targetIndex = Number(e.currentTarget.dataset.index);
    if (dragSourceIndex === null) return;
    reorderTask(dragSourceIndex, targetIndex);
    dragSourceIndex = null;
}

function onDragEnd(e) {
    e.currentTarget.style.opacity = '';
    dragSourceIndex = null;
}

const subteamModal = document.getElementById('subteam-modal');

function openSubteamModal() {
    if (!canManageSettings()) return;
    renderSubteamRows();
    renderPeopleRows();
    document.getElementById('new-subteam-name').value = '';
    document.getElementById('new-person-name').value = '';
    document.getElementById('manage-hint').hidden = !configured || hasActiveAdmin();
    subteamModal.classList.add('active');
    renderAuthUI();
}

function closeSubteamModal() {
    subteamModal.classList.remove('active');
    renderAuthUI();
}

function renderSubteamRows() {
    const rows = document.getElementById('subteam-rows');
    rows.innerHTML = '';

    state.subteams.forEach(subteam => {
        const row = document.createElement('div');
        row.className = 'subteam-row';

        const input = document.createElement('input');
        input.type = 'text';
        input.dir = 'auto';
        input.value = subteam.name;
        input.addEventListener('change', () => {
            const name = input.value.trim();
            if (!name) {
                input.value = subteam.name;
                return;
            }
            subteam.name = name;
            cacheBoard();
            render();
            commit([{ op: 'update', sheet: 'subteams', id: subteam.id, fields: { name } }]);
        });

        const remove = document.createElement('button');
        remove.className = 'btn-secondary';
        remove.textContent = '🗑️';
        remove.title = 'Delete subteam';
        remove.addEventListener('click', () => {
            if (state.subteams.length === 1) {
                alert('צריך להשאיר לפחות תת-צוות אחד.');
                return;
            }
            const count = tasksFor(subteam.id).length;
            const tasksWord = count === 1 ? 'את המשימה' : `את ${count} המשימות`;
            if (!confirm(`למחוק את "${subteam.name}" ו${tasksWord} שלה?`)) return;
            state.subteams = state.subteams.filter(s => s.id !== subteam.id);
            const removedTasks = tasksFor(subteam.id);
            delete state.tasks[subteam.id];
            if (state.activeSubteam === subteam.id) state.activeSubteam = state.subteams[0].id;
            cacheBoard();
            render();
            renderSubteamRows();
            commit([
                { op: 'delete', sheet: 'subteams', id: subteam.id },
                ...removedTasks.map(t => ({ op: 'delete', sheet: 'tasks', id: t.id, _admin_only: t.admin_only })),
            ]);
        });

        row.appendChild(input);
        row.appendChild(remove);
        rows.appendChild(row);
    });
}

function cleanPersonName(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function personNameTaken(name, exceptId) {
    return state.people.some(p => p.id !== exceptId && p.name === name);
}

function countPersonAssignments(name) {
    let count = 0;
    Object.keys(state.tasks).forEach(subteamId => {
        state.tasks[subteamId].forEach(task => {
            if ((task.assignee || '') === name) count++;
            parseSubtasks(task.subtasks || '').forEach(sub => {
                if (sub.assignee === name) count++;
            });
        });
    });
    return count;
}

function replacePersonAssignments(oldName, newName) {
    const ops = [];
    Object.keys(state.tasks).forEach(subteamId => {
        state.tasks[subteamId].forEach(task => {
            const fields = {};
            if ((task.assignee || '') === oldName) {
                task.assignee = newName;
                fields.assignee = newName;
            }
            const oldSubtasks = task.subtasks || '';
            const subtasks = renameAssigneeInSubtasks(oldSubtasks, oldName, newName);
            if (subtasks !== oldSubtasks) {
                task.subtasks = subtasks;
                fields.subtasks = subtasks;
            }
            if (Object.keys(fields).length > 0) {
                ops.push({ op: 'update', sheet: 'tasks', id: task.id, fields });
            }
        });
    });
    return ops;
}

function renderPeopleRows() {
    const rows = document.getElementById('people-rows');
    rows.innerHTML = '';

    state.people.forEach(person => {
        const row = document.createElement('div');
        row.className = 'person-row';

        const top = document.createElement('div');
        top.className = 'subteam-row';

        const input = document.createElement('input');
        input.type = 'text';
        input.dir = 'auto';
        input.value = person.name;
        input.addEventListener('change', () => {
            const name = cleanPersonName(input.value);
            if (!name || personNameTaken(name, person.id)) {
                if (name && personNameTaken(name, person.id)) alert('השם הזה כבר ברשימה.');
                input.value = person.name;
                return;
            }
            if (name === person.name) {
                input.value = name;
                return;
            }
            const oldName = person.name;
            person.name = name;
            const ops = [
                { op: 'update', sheet: 'people', id: person.id, fields: { name } },
                ...replacePersonAssignments(oldName, name),
            ];
            cacheBoard();
            render();
            renderPeopleRows();
            commit(ops);
        });

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'btn-secondary';
        remove.textContent = '🗑️';
        remove.title = 'הסרת חבר/ת צוות';
        remove.addEventListener('click', () => {
            if (person.is_admin && person.has_password &&
                state.people.filter(isActiveAdmin).length <= 1) {
                alert('צריך להשאיר לפחות חשבון מנהל/ת אחד.');
                return;
            }
            const used = countPersonAssignments(person.name);
            const note = used > 0 ? ` השיוך של ${used === 1 ? 'פריט אחד' : `${used} פריטים`} יימחק.` : '';
            if (!confirm(`להסיר את "${person.name}" מהרשימה?${note}`)) return;
            const wasMe = auth && auth.person && auth.person.id === person.id;
            state.people = state.people.filter(p => p.id !== person.id);
            const ops = [
                { op: 'delete', sheet: 'people', id: person.id },
                ...replacePersonAssignments(person.name, ''),
            ];
            cacheBoard();
            render();
            renderPeopleRows();
            commit(ops);
            if (wasMe) {
                setAuth(null);
                if (dropPrivateTaskOps()) alert('שינויים שלא הסתנכרנו במשימות למנהלים בלבד הוסרו מהמכשיר לאחר מחיקת החשבון.');
                hidePrivateTasks();
                closeSubteamModal();
            }
        });

        top.appendChild(input);
        top.appendChild(remove);
        row.appendChild(top);

        if (configured) {
            const authRow = document.createElement('div');
            authRow.className = 'person-auth-row';

            const status = document.createElement('span');
            status.className = 'person-password-status';
            status.textContent = person.has_password ? 'סיסמה מוגדרת' : 'אין סיסמה';
            authRow.appendChild(status);

            const pwd = document.createElement('input');
            pwd.type = 'password';
            pwd.dir = 'auto';
            pwd.autocomplete = 'new-password';
            pwd.placeholder = person.has_password ? 'סיסמה חדשה' : 'קביעת סיסמה';
            pwd.setAttribute('aria-label', 'סיסמה עבור ' + person.name);

            const save = document.createElement('button');
            save.type = 'button';
            save.className = 'btn-secondary btn-small';
            save.textContent = 'שמירת סיסמה';
            const savePassword = async () => {
                if (!pwd.value) {
                    alert('הזינו סיסמה.');
                    pwd.focus();
                    return;
                }
                save.disabled = true;
                const updated = await saveUserAuth(person, { password: pwd.value });
                save.disabled = false;
                if (!updated) return;
                pwd.value = '';
                renderPeopleRows();
            };
            save.addEventListener('click', savePassword);
            pwd.addEventListener('keydown', e => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    savePassword();
                }
            });
            authRow.appendChild(pwd);
            authRow.appendChild(save);

            const adminLabel = document.createElement('label');
            adminLabel.className = 'admin-toggle';
            const adminCheck = document.createElement('input');
            adminCheck.type = 'checkbox';
            adminCheck.checked = !!person.is_admin;
            adminCheck.addEventListener('change', async () => {
                const hadAdmin = hasActiveAdmin();
                adminCheck.disabled = true;
                const updated = await saveUserAuth(person, { is_admin: adminCheck.checked });
                if (!updated) {
                    adminCheck.checked = !!person.is_admin;
                    adminCheck.disabled = false;
                    return;
                }
                renderPeopleRows();
                renderAuthUI();
                if (!hadAdmin && hasActiveAdmin()) {
                    closeSubteamModal();
                    openLoginModal(person.id);
                } else if (auth && auth.person && auth.person.id === person.id && !person.is_admin) {
                    closeSubteamModal();
                }
            });
            adminLabel.appendChild(adminCheck);
            const adminText = document.createElement('span');
            adminText.textContent = 'מנהל/ת';
            adminLabel.appendChild(adminText);
            authRow.appendChild(adminLabel);
            row.appendChild(authRow);
        }

        rows.appendChild(row);
    });
}

document.getElementById('manage-btn').addEventListener('click', openSubteamModal);

document.getElementById('subteam-close').addEventListener('click', closeSubteamModal);
subteamModal.addEventListener('click', e => {
    if (e.target === subteamModal) closeSubteamModal();
});

document.getElementById('add-subteam-btn').addEventListener('click', () => {
    const input = document.getElementById('new-subteam-name');
    const name = input.value.trim();
    if (!name) return;
    const subteam = { id: newId(), name };
    state.subteams.push(subteam);
    input.value = '';
    cacheBoard();
    render();
    renderSubteamRows();
    commit([{ op: 'insert', sheet: 'subteams', row: { id: subteam.id, name, sort: state.subteams.length - 1 } }]);
});

document.getElementById('add-person-btn').addEventListener('click', () => {
    const input = document.getElementById('new-person-name');
    const name = cleanPersonName(input.value);
    if (!name) return;
    if (personNameTaken(name)) {
        alert('השם הזה כבר ברשימה.');
        return;
    }
    const sort = state.people.reduce((max, p) => Math.max(max, Number(p.sort) || 0), -1) + 1;
    const person = { id: newId(), name, sort };
    state.people.push(person);
    input.value = '';
    cacheBoard();
    renderPeopleRows();
    commit([{ op: 'insert', sheet: 'people', row: { id: person.id, name, sort: person.sort } }]);
});

const loginModal = document.getElementById('login-modal');
const loginForm = document.getElementById('login-form');

function setLoginError(message) {
    const el = document.getElementById('login-error');
    el.textContent = message || '';
    el.hidden = !message;
}

function openLoginModal(prefillId) {
    const select = document.getElementById('login-person');
    select.innerHTML = '';
    state.people.forEach(person => {
        const option = document.createElement('option');
        option.value = person.id;
        option.textContent = person.name;
        select.appendChild(option);
    });
    if (state.people.length === 0) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = 'אין חברי צוות עדיין';
        select.appendChild(option);
    }
    if (prefillId && state.people.some(p => p.id === prefillId)) select.value = prefillId;
    document.getElementById('login-password').value = '';
    setLoginError('');
    loginModal.classList.add('active');
    if (state.people.length > 0) document.getElementById('login-password').focus();
    else select.focus();
}

function closeLoginModal() {
    loginModal.classList.remove('active');
    document.getElementById('login-password').value = '';
    setLoginError('');
}

document.getElementById('auth-btn').addEventListener('click', () => {
    if (!auth) {
        openLoginModal();
        return;
    }
    const token = auth.token;
    const cleanup = setAuth(null);
    if (dropPrivateTaskOps()) alert('שינויים שלא הסתנכרנו במשימות למנהלים בלבד הוסרו מהמכשיר ביציאה.');
    hidePrivateTasks();
    if (subteamModal.classList.contains('active')) closeSubteamModal();
    renderAuthUI();
    updateNotificationsButton();
    syncNow();
    cleanup.then(() => apiPost({ action: 'logout', token })).catch(() => {});
});

document.getElementById('login-close').addEventListener('click', closeLoginModal);
document.getElementById('login-cancel').addEventListener('click', closeLoginModal);
loginModal.addEventListener('click', e => {
    if (e.target === loginModal) closeLoginModal();
});

loginForm.addEventListener('submit', async e => {
    e.preventDefault();
    const id = document.getElementById('login-person').value;
    const password = document.getElementById('login-password').value;
    if (!id) {
        setLoginError('בחרו את השם שלכם.');
        return;
    }
    const submit = document.getElementById('login-submit');
    submit.disabled = true;
    try {
        const data = await apiPost({ action: 'login', id, password });
        setAuth({ token: data.token, person: data.person });
        closeLoginModal();
        renderAuthUI();
        updateNotificationsButton();
        syncNow();
    } catch (err) {
        const code = err && err.message;
        setLoginError(code === 'no_password'
            ? 'לחשבון הזה אין סיסמה. השאירו את השדה ריק כדי להתחבר.'
            : code === 'password_required'
                ? 'לחשבון מנהל/ת חייבת להיות סיסמה.'
                : 'סיסמה שגויה. נסו שוב.');
    } finally {
        submit.disabled = false;
    }
});

const notificationsButton = document.getElementById('notifications-btn');

function supportsPushNotifications() {
    return configured && !!auth && typeof Notification !== 'undefined' &&
        'serviceWorker' in navigator && 'PushManager' in window;
}

function hasSecurePushContext() {
    return window.isSecureContext &&
        (location.protocol === 'https:' || location.hostname === 'localhost');
}

async function getPushRegistration() {
    if (!hasSecurePushContext()) throw new Error('secure_context_required');
    const registration = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
    if (registration.active) return registration;
    let timer;
    try {
        return await Promise.race([
            navigator.serviceWorker.ready,
            new Promise((resolve, reject) => {
                timer = setTimeout(() => reject(new Error('service_worker_timeout')), 10000);
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}

function decodePushKey(value) {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64 + '='.repeat((4 - base64.length % 4) % 4));
    return Uint8Array.from(raw, char => char.charCodeAt(0));
}

async function updateNotificationsButton() {
    if (!notificationsButton) return;
    notificationsButton.hidden = !supportsPushNotifications();
    if (notificationsButton.hidden) return;
    if (!hasSecurePushContext()) {
        notificationsButton.disabled = true;
        notificationsButton.textContent = '🔔 נדרשת כתובת HTTPS';
        return;
    }
    try {
        const registration = await getPushRegistration();
        const subscription = await registration.pushManager.getSubscription();
        const denied = Notification.permission === 'denied';
        notificationsButton.disabled = denied;
        notificationsButton.textContent = denied
            ? '🔔 ההתראות חסומות בדפדפן'
            : subscription ? '🔕 כיבוי התראות' : '🔔 הפעלת התראות';
    } catch (error) {
        notificationsButton.disabled = false;
        notificationsButton.textContent = '🔔 התראות לא זמינות · ניסיון חוזר';
    }
}

function removePushSubscription(token, subscription) {
    const server = configured && token
        ? apiPost({ action: 'push_unsubscribe', token, endpoint: subscription.endpoint })
            .then(() => true).catch(() => false)
        : Promise.resolve(false);
    const local = subscription.unsubscribe().catch(() => false);
    return { server, local };
}

function clearPushSubscription(token) {
    if (!('serviceWorker' in navigator)) return Promise.resolve();
    return navigator.serviceWorker.getRegistration()
        .then(registration => registration && registration.pushManager.getSubscription())
        .then(subscription => {
            if (!subscription) return;
            const removal = removePushSubscription(token, subscription);
            return Promise.all([removal.local, removal.server]);
        })
        .catch(() => {});
}

async function togglePushNotifications() {
    if (!auth || notificationsButton.disabled) return;
    const token = auth.token;
    const transition = pushTransition;
    let stage = 'service_worker';
    notificationsButton.disabled = true;
    try {
        const registration = await getPushRegistration();
        const existing = await registration.pushManager.getSubscription();
        if (existing) {
            const removal = removePushSubscription(token, existing);
            await removal.local;
            removal.server.then(ok => {
                if (!ok) alert('ההתראות כובו במכשיר, אך לא הצלחנו להסיר את המנוי מהשרת. הוא יימחק בניסיון השליחה הבא.');
            });
        } else {
            stage = 'push_config';
            const config = await apiPost({ action: 'push_config', token });
            if (!auth || auth.token !== token || transition !== pushTransition) return;
            stage = 'permission';
            let permission = Notification.permission;
            if (permission === 'default') permission = await Notification.requestPermission();
            if (permission !== 'granted') throw new Error('permission_denied');
            if (!auth || auth.token !== token || transition !== pushTransition) return;
            stage = 'browser_subscription';
            const subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: decodePushKey(config.publicKey),
            });
            try {
                stage = 'save_subscription';
                await apiPost({
                    action: 'push_subscription',
                    token,
                    subscription: subscription.toJSON(),
                });
            } catch (error) {
                await subscription.unsubscribe();
                throw error;
            }
            if (!auth || auth.token !== token || transition !== pushTransition) {
                const removal = removePushSubscription(token, subscription);
                await Promise.all([removal.local, removal.server]);
            }
        }
    } catch (error) {
        alert(notificationErrorMessage(error, stage));
    } finally {
        notificationsButton.disabled = false;
        updateNotificationsButton();
    }
}

notificationsButton.addEventListener('click', togglePushNotifications);

const modal = document.getElementById('task-modal');
const form = document.getElementById('task-form');
const descEditor = document.getElementById('task-description');
const labelPickerModal = document.getElementById('label-picker-modal');

let editingTaskId = null;
let modalSubtasks = [];
let modalTags = [];

const newLabelForm = document.getElementById('new-label-form');
const newLabelName = document.getElementById('new-label-name');
const newLabelColor = document.getElementById('new-label-color');
const newLabelSave = document.getElementById('new-label-save');
const labelFormError = document.getElementById('label-form-error');
const labelPickerButton = document.getElementById('label-picker-btn');
let editingLabelId = null;

function labelCatalog() {
    return mergeLabelCatalog(state.labels, Object.values(state.tasks).flat());
}

function fillAssigneeSelect(select, current) {
    select.innerHTML = '';
    const blank = document.createElement('option');
    blank.value = '';
    blank.textContent = 'לא משויך/ת';
    select.appendChild(blank);
    const names = [];
    state.people.forEach(person => {
        if (person.name && !names.includes(person.name)) names.push(person.name);
    });
    const selected = String(current == null ? '' : current).trim();
    if (selected && !names.includes(selected)) names.push(selected);
    names.forEach(name => {
        const option = document.createElement('option');
        option.value = name;
        option.textContent = name;
        select.appendChild(option);
    });
    select.value = selected;
}

function openTaskModal(task) {
    editingTaskId = task ? task.id : null;
    document.getElementById('task-modal-title').textContent = task ? 'עריכת משימה' : 'משימה חדשה';
    document.getElementById('task-submit').textContent = task ? 'שמירה' : 'הוספה';
    document.getElementById('task-admin-only-group').hidden = !isAdminSession();
    document.getElementById('task-admin-only').checked = !!(task && task.admin_only);
    document.getElementById('task-title').value = task ? task.title : '';
    document.getElementById('task-deadline').value = task && task.deadline ? task.deadline : '';
    fillAssigneeSelect(document.getElementById('task-assignee'), task ? task.assignee : '');
    descEditor.innerHTML = task ? descriptionToHtml(task.description) : '';
    const catalog = labelCatalog();
    modalTags = parseTagEntries(task ? task.tags : '', task ? task.tag_colors : '').map(tag => {
        const known = catalog.find(label => label.name === tag.name);
        return { name: tag.name, color: known ? known.color : tag.color };
    });
    labelPickerModal.classList.remove('active');
    setNewLabelFormOpen(false);
    renderLabelList();
    modalSubtasks = parseSubtasks(task ? task.subtasks : '');
    renderModalSubtasks();
    modal.classList.add('active');
    document.getElementById('task-title').focus();
}

document.getElementById('add-task-btn').addEventListener('click', () => openTaskModal(null));

function closeModal() {
    closeLabelPicker(false);
    modal.classList.remove('active');
    editingTaskId = null;
    form.reset();
    descEditor.innerHTML = '';
    modalSubtasks = [];
    modalTags = [];
    setNewLabelFormOpen(false);
}

// WYSIWYG toolbar: exactly two commands. mousedown is kept from moving focus
// so the editor's selection survives the click.
function toolbarCommand(command) {
    return e => {
        e.preventDefault();
        if (document.activeElement !== descEditor) descEditor.focus();
        document.execCommand(command);
    };
}
document.getElementById('desc-bold').addEventListener('mousedown', toolbarCommand('bold'));
document.getElementById('desc-list').addEventListener('mousedown', toolbarCommand('insertUnorderedList'));

// Pasted content is stripped to plain text: no Word/HTML formatting carries in.
descEditor.addEventListener('paste', e => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData('text/plain');
    document.execCommand('insertText', false, text);
});

function updateSubtaskCount() {
    const el = document.getElementById('subtask-count');
    el.hidden = modalSubtasks.length === 0;
    el.textContent = modalSubtasks.filter(s => s.done).length + '/' + modalSubtasks.length;
}

function renderModalSubtasks() {
    const rows = document.getElementById('subtask-rows');
    rows.innerHTML = '';
    modalSubtasks.forEach((sub, i) => {
        const row = document.createElement('div');
        row.className = 'modal-subtask-row';

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = sub.done;
        cb.addEventListener('change', () => {
            sub.done = cb.checked;
            updateSubtaskCount();
        });

        const input = document.createElement('input');
        input.type = 'text';
        input.dir = 'auto';
        input.placeholder = 'תת-משימה';
        input.value = sub.text;
        input.addEventListener('input', () => { sub.text = input.value; });
        input.addEventListener('keydown', e => {
            if (e.key !== 'Enter' || e.isComposing) return;
            e.preventDefault();
            e.stopPropagation();
            modalSubtasks.splice(i + 1, 0, { done: false, text: '', assignee: '' });
            renderModalSubtasks();
            document.querySelectorAll('#subtask-rows input[type="text"]')[i + 1].focus();
        });

        const assignee = document.createElement('select');
        assignee.className = 'subtask-assignee';
        assignee.dir = 'auto';
        assignee.setAttribute('aria-label', 'אחראי/ת לתת-המשימה');
        fillAssigneeSelect(assignee, sub.assignee || '');
        assignee.addEventListener('change', () => { sub.assignee = assignee.value; });

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'subtask-del';
        del.textContent = '🗑️';
        del.title = 'מחיקת תת-משימה';
        del.addEventListener('click', () => {
            modalSubtasks.splice(i, 1);
            renderModalSubtasks();
        });

        row.appendChild(cb);
        row.appendChild(input);
        row.appendChild(assignee);
        row.appendChild(del);
        rows.appendChild(row);
    });
    updateSubtaskCount();
}

document.getElementById('add-subtask-btn').addEventListener('click', () => {
    modalSubtasks.push({ done: false, text: '', assignee: '' });
    renderModalSubtasks();
    const inputs = document.querySelectorAll('#subtask-rows input[type="text"]');
    inputs[inputs.length - 1].focus();
});

function openLabelPicker() {
    setNewLabelFormOpen(false);
    renderLabelList();
    labelPickerModal.classList.add('active');
    document.getElementById('label-picker-title').focus();
}

function closeLabelPicker(restoreFocus = true) {
    labelPickerModal.classList.remove('active');
    setNewLabelFormOpen(false);
    renderSelectedLabels();
    if (restoreFocus && modal.classList.contains('active')) labelPickerButton.focus();
}

function renderLabelList() {
    const list = document.getElementById('label-list');
    list.innerHTML = '';
    renderSelectedLabels();
    labelCatalog().forEach(label => {
        const row = document.createElement('div');
        row.className = 'label-picker-row';

        const option = document.createElement('label');
        option.className = 'label-option';

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = modalTags.some(tag => tag.name === label.name);
        cb.addEventListener('change', () => {
            if (cb.checked) {
                if (!modalTags.some(tag => tag.name === label.name)) {
                    modalTags.push({ name: label.name, color: label.color });
                }
            } else {
                modalTags = modalTags.filter(tag => tag.name !== label.name);
            }
            renderSelectedLabels();
        });

        const pill = document.createElement('span');
        pill.className = 'tag tag-color-' + label.color;
        pill.textContent = label.name;

        option.appendChild(cb);
        option.appendChild(pill);
        row.appendChild(option);
        const savedLabel = state.labels.find(item => item.name === label.name);
        if (savedLabel) {
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'btn-secondary btn-small label-edit-btn';
            edit.textContent = 'עריכה';
            edit.setAttribute('aria-label', 'עריכת תגית ' + label.name);
            edit.addEventListener('click', () => setEditLabelFormOpen(savedLabel));
            row.appendChild(edit);
        }
        list.appendChild(row);
    });
}

function renderSelectedLabels() {
    const summary = document.getElementById('selected-labels');
    summary.innerHTML = '';
    modalTags.forEach(tag => {
        const pill = document.createElement('span');
        pill.className = 'tag tag-color-' + tag.color;
        pill.textContent = tag.name;
        summary.appendChild(pill);
    });
}

function setNewLabelColor(color) {
    const selected = TAG_COLORS.includes(color) ? color : DEFAULT_TAG_COLOR;
    newLabelColor.value = selected;
    newLabelColor.className = 'tag-color-select tag-color-' + selected;
}

function setNewLabelFormOpen(open) {
    editingLabelId = null;
    newLabelForm.hidden = !open;
    newLabelSave.textContent = 'יצירה';
    labelFormError.hidden = true;
    labelFormError.textContent = '';
    if (open) {
        newLabelName.value = '';
        setNewLabelColor(DEFAULT_TAG_COLOR);
        newLabelName.focus();
    } else {
        newLabelName.value = '';
    }
}

function setEditLabelFormOpen(label) {
    editingLabelId = label.id;
    newLabelForm.hidden = false;
    newLabelName.value = label.name;
    setNewLabelColor(label.color);
    newLabelSave.textContent = 'שמירה';
    labelFormError.hidden = true;
    labelFormError.textContent = '';
    newLabelName.focus();
}

function renameLabelInBoard(oldName, newName, color) {
    Object.values(state.tasks).flat().forEach(task => {
        const entries = parseTagEntries(task.tags, task.tag_colors);
        if (!entries.some(entry => entry.name === oldName)) return;
        const saved = serializeTagEntries(renameTagEntries(entries, oldName, newName, color));
        task.tags = saved.tags;
        task.tag_colors = saved.tag_colors;
    });
    modalTags = renameTagEntries(modalTags, oldName, newName, color);
}

function saveNewLabel() {
    const name = newLabelName.value.replace(/,/g, ' ').trim();
    if (!name) {
        newLabelName.focus();
        return;
    }
    const color = TAG_COLORS.includes(newLabelColor.value) ? newLabelColor.value : DEFAULT_TAG_COLOR;
    if (editingLabelId) {
        const label = state.labels.find(item => item.id === editingLabelId);
        if (!label) {
            labelFormError.textContent = 'לא ניתן למצוא את התגית. סגרו ופתחו מחדש את החלון.';
            labelFormError.hidden = false;
            return;
        }
        if (labelCatalog().some(item => item.name === name && item.name !== label.name)) {
            labelFormError.textContent = 'כבר קיימת תגית בשם הזה.';
            labelFormError.hidden = false;
            newLabelName.focus();
            return;
        }
        const oldName = label.name;
        label.name = name;
        label.color = color;
        renameLabelInBoard(oldName, name, color);
        cacheBoard();
        render();
        commit([{ op: 'update', sheet: 'labels', id: label.id, fields: { name, color } }]);
    } else {
        const existing = labelCatalog().find(label => label.name === name);
        if (existing) {
            if (!modalTags.some(tag => tag.name === existing.name)) {
                modalTags.push({ name: existing.name, color: existing.color });
            }
        } else {
            const sort = state.labels.reduce((max, label) => Math.max(max, Number(label.sort) || 0), -1) + 1;
            const label = { id: newId(), name, color, sort };
            state.labels.push(label);
            modalTags.push({ name, color });
            cacheBoard();
            commit([{ op: 'insert', sheet: 'labels', row: { id: label.id, name: label.name, color: label.color, sort: label.sort } }]);
        }
    }
    setNewLabelFormOpen(false);
    renderLabelList();
}

TAG_COLORS.forEach(color => {
    const option = document.createElement('option');
    option.value = color;
    option.textContent = TAG_COLOR_LABELS[color];
    newLabelColor.appendChild(option);
});
setNewLabelColor(DEFAULT_TAG_COLOR);
newLabelColor.addEventListener('change', () => setNewLabelColor(newLabelColor.value));

labelPickerButton.addEventListener('click', openLabelPicker);
document.getElementById('new-label-btn').addEventListener('click', () => setNewLabelFormOpen(true));
document.getElementById('new-label-save').addEventListener('click', saveNewLabel);
document.getElementById('new-label-cancel').addEventListener('click', () => setNewLabelFormOpen(false));
newLabelName.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        saveNewLabel();
    }
});

modal.querySelector('.close-btn').addEventListener('click', closeModal);
modal.querySelector('.cancel-btn').addEventListener('click', closeModal);
modal.addEventListener('click', e => {
    if (e.target === modal) closeModal();
});

document.getElementById('label-picker-close').addEventListener('click', () => closeLabelPicker());
document.getElementById('label-picker-done').addEventListener('click', () => closeLabelPicker());
labelPickerModal.addEventListener('click', e => {
    if (e.target === labelPickerModal) closeLabelPicker();
});
labelPickerModal.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
        e.preventDefault();
        closeLabelPicker();
    }
});

form.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    if (!(e.target instanceof HTMLInputElement)) return;
    const fields = [...form.querySelectorAll('input, [contenteditable="true"]')]
        .filter(el => el.getClientRects().length > 0);
    const next = fields[fields.indexOf(e.target) + 1];
    e.preventDefault();
    if (next) next.focus();
});

form.addEventListener('submit', e => {
    e.preventDefault();
    const title = document.getElementById('task-title').value.trim();
    const deadline = document.getElementById('task-deadline').value;
    if (!title) return;
    const description = htmlToMd(descEditor.innerHTML);
    const subtasks = serializeSubtasks(modalSubtasks.filter(s => s.text.trim()));
    const tagData = serializeTagEntries(modalTags);
    const assignee = document.getElementById('task-assignee').value;
    const adminOnly = isAdminSession() && document.getElementById('task-admin-only').checked;
    if (editingTaskId) {
        const task = tasksFor(state.activeSubteam).find(t => t.id === editingTaskId);
        if (task) {
            const wasAdminOnly = task.admin_only;
            task.title = title;
            task.deadline = deadline || null;
            task.description = description;
            task.subtasks = subtasks;
            task.tags = tagData.tags;
            task.tag_colors = tagData.tag_colors;
            task.assignee = assignee;
            task.admin_only = adminOnly;
            cacheBoard();
            render();
            commit([{
                op: 'update', sheet: 'tasks', id: task.id,
                _admin_only: wasAdminOnly || adminOnly,
                fields: { title, deadline: task.deadline || '', description, subtasks, tags: tagData.tags, tag_colors: tagData.tag_colors, assignee, admin_only: adminOnly },
            }]);
        }
    } else {
        addTask(title, deadline, description, subtasks, tagData.tags, tagData.tag_colors, assignee, adminOnly);
    }
    closeModal();
});

async function init() {
    // Paint the last known board instantly; the network result only
    // replaces it when it arrives. With no cache, show a spinner so the
    // screen never looks like a broken empty list while loading.
    const cached = Local.read();
    if (cached) {
        applyBoard(cached.subteams, cached.tasks, normalizePeople(cached.people), normalizeLabels(cached.labels));
        render();
    } else if (configured) {
        renderLoading();
    } else {
        applyBoard(DEFAULT_SUBTEAMS, {}, [], []);
        render();
    }
    renderAuthUI();
    if (!configured) return;
    await Promise.all([syncNow(), refreshSession()]);
    if (!cached && !boardLoaded) renderStartupError();
    renderAuthUI();
    updateNotificationsButton();
}

if (!configured) {
    document.getElementById('setup-note').hidden = false;
}

setInterval(() => {
    if (configured && !document.hidden) syncNow();
}, POLL_MS);

window.addEventListener('focus', () => {
    if (configured) syncNow();
});

window.addEventListener('online', () => {
    if (configured) syncNow();
});

init();
