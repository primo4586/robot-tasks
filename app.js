const configured = API_URL !== 'PASTE_WEB_APP_URL_HERE';
const POLL_MS = 10000;

const DEFAULT_SUBTEAMS = [
    { id: 'mechanical', name: 'מכניקה' },
    { id: 'electrical', name: 'חשמל' },
    { id: 'programming', name: 'תכנות' },
    { id: 'drive', name: 'נהיגה' },
];

const Local = {
    KEY: 'frc4586-tasks',

    read() {
        try {
            const data = JSON.parse(localStorage.getItem(this.KEY));
            if (data && Array.isArray(data.subteams)) return data;
            if (data && typeof data === 'object') return { subteams: DEFAULT_SUBTEAMS, tasks: data };
        } catch (e) {}
        return null;
    },

    write(data) {
        localStorage.setItem(this.KEY, JSON.stringify(data));
    },
};

const state = {
    subteams: [],
    tasks: {},
    activeSubteam: null,
};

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

async function refreshFromRemote() {
    if (pendingCommits > 0) return;
    const data = await apiPost({ action: 'board' });
    const tasks = {};
    (data.tasks || []).forEach(row => {
        if (!tasks[row.subteam_id]) tasks[row.subteam_id] = [];
        tasks[row.subteam_id].push({
            id: String(row.id),
            title: String(row.title),
            deadline: row.deadline ? String(row.deadline) : null,
            done: !!row.done,
            sort: Number(row.sort) || 0,
        });
    });
    Object.values(tasks).forEach(list => list.sort((a, b) => a.sort - b.sort));
    const subteams = (data.subteams || [])
        .slice()
        .sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0))
        .map(s => ({ id: String(s.id), name: String(s.name) }));
    applyBoard(subteams, tasks);
    cacheBoard();
    render();
}

async function commit(ops) {
    if (!configured) return;
    pendingCommits++;
    let failed = false;
    try {
        await apiPost({ action: 'batch', ops });
    } catch (e) {
        failed = true;
    }
    pendingCommits--;
    if (failed) {
        alert('לא הצלחנו לשמור בלוח המשותף. מוצג הנתון מסנכרון האחרון.');
        try { await refreshFromRemote(); } catch (e2) {}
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

    renderTabs();

    const list = document.getElementById('task-list');
    const tasks = tasksFor(state.activeSubteam);

    if (tasks.length === 0) {
        list.innerHTML = '<div class="empty-state">אין משימות עדיין. הוסיפו משימה כדי להתחיל!</div>';
        return;
    }

    list.innerHTML = '';
    tasks.forEach((task, index) => {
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

        const title = document.createElement('div');
        title.className = 'task-title';
        title.textContent = task.title;
        content.appendChild(title);

        if (task.deadline) {
            const deadline = document.createElement('div');
            deadline.className = 'task-deadline' + (isOverdue(task) ? ' overdue' : '');
            deadline.textContent = (isOverdue(task) ? 'באיחור: ' : 'יעד: ') + formatDate(task.deadline);
            content.appendChild(deadline);
        }

        const moveBtns = document.createElement('div');
        moveBtns.className = 'move-btns';

        const upBtn = document.createElement('button');
        upBtn.textContent = '▲';
        upBtn.title = 'הזזה למעלה';
        upBtn.addEventListener('click', () => moveTask(index, -1));

        const downBtn = document.createElement('button');
        downBtn.textContent = '▼';
        downBtn.title = 'הזזה למטה';
        downBtn.addEventListener('click', () => moveTask(index, 1));

        moveBtns.appendChild(upBtn);
        moveBtns.appendChild(downBtn);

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

        item.appendChild(handle);
        item.appendChild(checkbox);
        item.appendChild(content);
        item.appendChild(moveBtns);
        item.appendChild(actions);

        item.addEventListener('dragstart', onDragStart);
        item.addEventListener('dragover', onDragOver);
        item.addEventListener('drop', onDrop);
        item.addEventListener('dragend', onDragEnd);

        list.appendChild(item);
    });
}

function addTask(title, deadline) {
    const tasks = tasksFor(state.activeSubteam);
    const task = { id: newId(), title, deadline: deadline || null, done: false, sort: tasks.length };
    tasks.push(task);
    cacheBoard();
    render();
    commit([{
        op: 'insert',
        sheet: 'tasks',
        row: { id: task.id, subteam_id: state.activeSubteam, title, deadline: task.deadline || '', done: false, sort: task.sort },
    }]);
}

function toggleTask(index) {
    const task = tasksFor(state.activeSubteam)[index];
    task.done = !task.done;
    cacheBoard();
    render();
    commit([{ op: 'update', sheet: 'tasks', id: task.id, fields: { done: task.done } }]);
}

function deleteTask(index) {
    const tasks = tasksFor(state.activeSubteam);
    if (!confirm('למחוק את המשימה?')) return;
    const [task] = tasks.splice(index, 1);
    cacheBoard();
    render();
    commit([{ op: 'delete', sheet: 'tasks', id: task.id }]);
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

function moveTask(index, direction) {
    reorderTask(index, index + direction);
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

let editingTaskId = null;

function openTaskModal(task) {
    editingTaskId = task ? task.id : null;
    document.getElementById('task-modal-title').textContent = task ? 'עריכת משימה' : 'משימה חדשה';
    document.getElementById('task-submit').textContent = task ? 'שמירה' : 'הוספה';
    document.getElementById('task-title').value = task ? task.title : '';
    document.getElementById('task-deadline').value = task && task.deadline ? task.deadline : '';
    modal.classList.add('active');
    document.getElementById('task-title').focus();
}

document.getElementById('add-task-btn').addEventListener('click', () => openTaskModal(null));

function closeModal() {
    modal.classList.remove('active');
    editingTaskId = null;
    form.reset();
}

modal.querySelector('.close-btn').addEventListener('click', closeModal);
modal.querySelector('.cancel-btn').addEventListener('click', closeModal);
modal.addEventListener('click', e => {
    if (e.target === modal) closeModal();
});

form.addEventListener('submit', e => {
    e.preventDefault();
    const title = document.getElementById('task-title').value.trim();
    const deadline = document.getElementById('task-deadline').value;
    if (!title) return;
    if (editingTaskId) {
        const task = tasksFor(state.activeSubteam).find(t => t.id === editingTaskId);
        if (task) {
            task.title = title;
            task.deadline = deadline || null;
            cacheBoard();
            render();
            commit([{ op: 'update', sheet: 'tasks', id: task.id, fields: { title, deadline: task.deadline || '' } }]);
        }
    } else {
        addTask(title, deadline);
    }
    closeModal();
});

async function init() {
    if (configured) {
        try {
            await refreshFromRemote();
            return;
        } catch (e) {}
        const cached = Local.read();
        if (cached) {
            applyBoard(cached.subteams, cached.tasks);
            render();
            return;
        }
    }
    applyBoard(DEFAULT_SUBTEAMS, {});
    const cached = Local.read();
    if (cached) {
        applyBoard(cached.subteams, cached.tasks);
    }
    render();
}

if (!configured) {
    document.getElementById('setup-note').hidden = false;
}

setInterval(() => {
    if (configured && !document.hidden) refreshFromRemote().catch(() => {});
}, POLL_MS);

window.addEventListener('focus', () => {
    if (configured) refreshFromRemote().catch(() => {});
});

init();
