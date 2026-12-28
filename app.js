const configured = API_URL !== 'PASTE_WEB_APP_URL_HERE';
const POLL_MS = 10000;

const Local = createBoardCache(localStorage, 'frc4586-tasks');
let offline = false;

const state = {
    subteams: [],
    tasks: {},
    activeSubteam: null,
};

// Task ids whose details the student opened. Kept outside state so the 10s
// poll re-render (and ticking a subtask) never snaps a card shut.
const expandedTasks = new Set();

function tasksFor(subteamId) {
    if (!state.tasks[subteamId]) state.tasks[subteamId] = [];
    return state.tasks[subteamId];
}

function applyBoard(subteams, tasks) {
    state.subteams = subteams;
    state.tasks = tasks;
    if (!state.subteams.some(s => s.id === state.activeSubteam)) {
        state.activeSubteam = state.subteams[0] ? state.subteams[0].id : null;
    }
}

function cacheBoard() {
    Local.write({ subteams: state.subteams, tasks: state.tasks });
}

let pendingCommits = 0;
let writeEpoch = 0;
let lastSynced = null;

function snapshotBoard() {
    return JSON.stringify({ subteams: state.subteams, tasks: state.tasks });
}

function restoreSyncedBoard() {
    if (!lastSynced) return;
    const data = JSON.parse(lastSynced);
    applyBoard(data.subteams, data.tasks);
    cacheBoard();
    render();
}

function applyOfflineUI() {
    document.getElementById('offline-note').hidden = !offline;
    document.getElementById('manage-btn').disabled = offline;
}

function setOfflineState(value) {
    if (offline === value) return;
    offline = value;
    applyOfflineUI();
    render();
}

async function refreshFromRemote() {
    if (pendingCommits > 0) return;
    const epoch = writeEpoch;
    const data = await apiPost({ action: 'board' });
    // A write may have started while this fetch was in flight; the answer
    // is then older than local state, so do not repaint over it.
    if (writeEpoch !== epoch) return;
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
    applyBoard(subteams, tasks);
    cacheBoard();
    lastSynced = snapshotBoard();
    if (offline) {
        offline = false;
        applyOfflineUI();
    }
    render();
}

async function commit(ops) {
    if (!configured) return;
    writeEpoch++;
    pendingCommits++;
    let failed = false;
    try {
        await apiPost({ action: 'batch', ops });
    } catch (e) {
        failed = true;
    }
    pendingCommits--;
    if (failed) {
        restoreSyncedBoard();
        setOfflineState(true);
        alert('לא הצלחנו לשמור בלוח המשותף. מוצג הנתון מסנכרון האחרון.');
        try { await refreshFromRemote(); } catch (e2) { setOfflineState(true); }
    } else {
        lastSynced = snapshotBoard();
        setOfflineState(false);
    }
}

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
    if (!state.activeSubteam) return;
    const subteam = state.subteams.find(s => s.id === state.activeSubteam);
    document.getElementById('current-subteam').textContent = 'משימות ' + subteam.name;
    document.getElementById('add-task-btn').disabled = offline;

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
    item.draggable = !offline;
    item.dataset.index = index;

    const handle = document.createElement('span');
    handle.className = 'drag-handle';
    handle.textContent = '⠿';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'task-checkbox';
    checkbox.checked = task.done;
    checkbox.disabled = offline;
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

    const subItems = parseSubtasks(task.subtasks);
    const hasDetail = subItems.length > 0 || !!task.description;
    let body = null;

    const actions = document.createElement('div');
    actions.className = 'task-actions';

    const editBtn = document.createElement('button');
    editBtn.textContent = '✏️';
    editBtn.title = 'עריכת משימה';
    editBtn.disabled = offline;
    editBtn.addEventListener('click', () => openTaskModal(task));

    const deleteBtn = document.createElement('button');
    deleteBtn.textContent = '🗑️';
    deleteBtn.title = 'מחיקת משימה';
    deleteBtn.disabled = offline;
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
                cb.disabled = offline;
                cb.addEventListener('change', () => toggleSubtask(task, i));
                const txt = document.createElement('span');
                txt.textContent = sub.text;
                if (sub.done) txt.className = 'done';
                row.appendChild(cb);
                row.appendChild(txt);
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

function addTask(title, deadline, description, subtasks) {
    if (offline) return;
    const tasks = tasksFor(state.activeSubteam);
    const task = {
        id: newId(), title, deadline: deadline || null, done: false, sort: tasks.length,
        description: description || '', subtasks: subtasks || '',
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
        },
    }]);
}

function toggleTask(index) {
    if (offline) return;
    const task = tasksFor(state.activeSubteam)[index];
    task.done = !task.done;
    cacheBoard();
    render();
    commit([{ op: 'update', sheet: 'tasks', id: task.id, fields: { done: task.done } }]);
}

function toggleSubtask(task, itemIndex) {
    if (offline) return;
    const items = parseSubtasks(task.subtasks);
    if (!items[itemIndex]) return;
    items[itemIndex].done = !items[itemIndex].done;
    task.subtasks = serializeSubtasks(items);
    cacheBoard();
    render();
    commit([{ op: 'update', sheet: 'tasks', id: task.id, fields: { subtasks: task.subtasks } }]);
}

function deleteTask(index) {
    if (offline) return;
    const tasks = tasksFor(state.activeSubteam);
    if (!confirm('למחוק את המשימה?')) return;
    const [task] = tasks.splice(index, 1);
    cacheBoard();
    render();
    commit([{ op: 'delete', sheet: 'tasks', id: task.id }]);
}

function reorderTask(fromIndex, toIndex) {
    if (offline) return;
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
    if (offline) return;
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
    if (offline) return;
    renderSubteamRows();
    document.getElementById('new-subteam-name').value = '';
    subteamModal.classList.add('active');
}

function closeSubteamModal() {
    subteamModal.classList.remove('active');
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
        input.disabled = offline;
        input.addEventListener('change', () => {
            if (offline) {
                input.value = subteam.name;
                return;
            }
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
        remove.disabled = offline;
        remove.addEventListener('click', () => {
            if (offline) return;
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
                ...removedTasks.map(t => ({ op: 'delete', sheet: 'tasks', id: t.id })),
            ]);
        });

        row.appendChild(input);
        row.appendChild(remove);
        rows.appendChild(row);
    });
}

document.getElementById('manage-btn').addEventListener('click', openSubteamModal);

document.getElementById('subteam-close').addEventListener('click', closeSubteamModal);
subteamModal.addEventListener('click', e => {
    if (e.target === subteamModal) closeSubteamModal();
});

document.getElementById('add-subteam-btn').addEventListener('click', () => {
    if (offline) return;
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

const modal = document.getElementById('task-modal');
const form = document.getElementById('task-form');
const descEditor = document.getElementById('task-description');

let editingTaskId = null;
let modalSubtasks = [];

function openTaskModal(task) {
    editingTaskId = task ? task.id : null;
    document.getElementById('task-modal-title').textContent = task ? 'עריכת משימה' : 'משימה חדשה';
    document.getElementById('task-submit').textContent = task ? 'שמירה' : 'הוספה';
    document.getElementById('task-title').value = task ? task.title : '';
    document.getElementById('task-deadline').value = task && task.deadline ? task.deadline : '';
    descEditor.innerHTML = task ? descriptionToHtml(task.description) : '';
    modalSubtasks = parseSubtasks(task ? task.subtasks : '');
    renderModalSubtasks();
    modal.classList.add('active');
    document.getElementById('task-title').focus();
}

document.getElementById('add-task-btn').addEventListener('click', () => openTaskModal(null));

function closeModal() {
    modal.classList.remove('active');
    editingTaskId = null;
    form.reset();
    descEditor.innerHTML = '';
    modalSubtasks = [];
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
        row.appendChild(del);
        rows.appendChild(row);
    });
    updateSubtaskCount();
}

document.getElementById('add-subtask-btn').addEventListener('click', () => {
    modalSubtasks.push({ done: false, text: '' });
    renderModalSubtasks();
    const inputs = document.querySelectorAll('#subtask-rows input[type="text"]');
    inputs[inputs.length - 1].focus();
});

modal.querySelector('.close-btn').addEventListener('click', closeModal);
modal.querySelector('.cancel-btn').addEventListener('click', closeModal);
modal.addEventListener('click', e => {
    if (e.target === modal) closeModal();
});

form.addEventListener('submit', e => {
    e.preventDefault();
    if (offline) return;
    const title = document.getElementById('task-title').value.trim();
    const deadline = document.getElementById('task-deadline').value;
    if (!title) return;
    const description = htmlToMd(descEditor.innerHTML);
    const subtasks = serializeSubtasks(modalSubtasks.filter(s => s.text.trim()));
    if (editingTaskId) {
        const task = tasksFor(state.activeSubteam).find(t => t.id === editingTaskId);
        if (task) {
            task.title = title;
            task.deadline = deadline || null;
            task.description = description;
            task.subtasks = subtasks;
            cacheBoard();
            render();
            commit([{
                op: 'update', sheet: 'tasks', id: task.id,
                fields: { title, deadline: task.deadline || '', description, subtasks },
            }]);
        }
    } else {
        addTask(title, deadline, description, subtasks);
    }
    closeModal();
});

async function init() {
    offline = configured && navigator.onLine === false;
    // Paint the last known board instantly; the network result only
    // replaces it when it arrives. With no cache, show a spinner so the
    // screen never looks like a broken empty list while loading.
    const cached = Local.read();
    if (cached) {
        applyBoard(cached.subteams, cached.tasks);
        lastSynced = snapshotBoard();
        applyOfflineUI();
        render();
    } else if (configured) {
        applyOfflineUI();
        renderLoading();
    } else {
        applyOfflineUI();
        applyBoard(DEFAULT_SUBTEAMS, {});
        render();
    }
    if (!configured) return;
    if (offline) {
        if (!cached) renderStartupError();
        return;
    }
    try {
        await refreshFromRemote();
    } catch (e) {
        setOfflineState(true);
        if (!cached) renderStartupError();
    }
}

if (!configured) {
    document.getElementById('setup-note').hidden = false;
}

setInterval(() => {
    if (configured && !document.hidden && navigator.onLine) {
        refreshFromRemote().catch(() => setOfflineState(true));
    }
}, POLL_MS);

window.addEventListener('focus', () => {
    if (configured && navigator.onLine) {
        refreshFromRemote().catch(() => setOfflineState(true));
    }
});

window.addEventListener('offline', () => setOfflineState(true));

window.addEventListener('online', () => {
    if (configured) init();
});

init();
