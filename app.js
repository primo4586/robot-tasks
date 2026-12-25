const DEFAULT_SUBTEAMS = [
    { id: 'mechanical', name: 'Mechanical' },
    { id: 'electrical', name: 'Electrical' },
    { id: 'programming', name: 'Programming' },
    { id: 'drive', name: 'Drive' },
];

const Store = {
    KEY: 'frc4586-tasks',

    load() {
        try {
            const raw = localStorage.getItem(this.KEY);
            if (raw) {
                const data = JSON.parse(raw);
                if (Array.isArray(data.subteams)) return data;
                return { subteams: DEFAULT_SUBTEAMS, tasks: data };
            }
        } catch (e) {}
        return { subteams: DEFAULT_SUBTEAMS, tasks: {} };
    },

    save(data) {
        localStorage.setItem(this.KEY, JSON.stringify(data));
    },
};

const loaded = Store.load();

const state = {
    subteams: loaded.subteams,
    tasks: loaded.tasks,
    activeSubteam: loaded.subteams[0].id,
};

function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function tasksFor(subteamId) {
    if (!state.tasks[subteamId]) state.tasks[subteamId] = [];
    return state.tasks[subteamId];
}

function persist() {
    Store.save({ subteams: state.subteams, tasks: state.tasks });
}

function formatDate(isoDate) {
    const d = new Date(isoDate + 'T00:00:00');
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function isOverdue(task) {
    if (!task.deadline || task.done) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return new Date(task.deadline + 'T00:00:00') < today;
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

    const manage = document.createElement('button');
    manage.className = 'subteam-btn manage-btn';
    manage.textContent = '⚙️ Manage';
    manage.addEventListener('click', openSubteamModal);
    tabs.appendChild(manage);
}

function render() {
    const subteam = state.subteams.find(s => s.id === state.activeSubteam);
    document.getElementById('current-subteam').textContent = subteam.name + ' Tasks';

    renderTabs();

    const list = document.getElementById('task-list');
    const tasks = tasksFor(state.activeSubteam);

    if (tasks.length === 0) {
        list.innerHTML = '<div class="empty-state">No tasks yet. Add one to get started!</div>';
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
            deadline.textContent = (isOverdue(task) ? 'Overdue: ' : 'Due ') + formatDate(task.deadline);
            content.appendChild(deadline);
        }

        const moveBtns = document.createElement('div');
        moveBtns.className = 'move-btns';

        const upBtn = document.createElement('button');
        upBtn.textContent = '▲';
        upBtn.title = 'Move up';
        upBtn.addEventListener('click', () => moveTask(index, -1));

        const downBtn = document.createElement('button');
        downBtn.textContent = '▼';
        downBtn.title = 'Move down';
        downBtn.addEventListener('click', () => moveTask(index, 1));

        moveBtns.appendChild(upBtn);
        moveBtns.appendChild(downBtn);

        const actions = document.createElement('div');
        actions.className = 'task-actions';

        const deleteBtn = document.createElement('button');
        deleteBtn.textContent = '🗑️';
        deleteBtn.title = 'Delete task';
        deleteBtn.addEventListener('click', () => deleteTask(index));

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
    tasksFor(state.activeSubteam).push({
        id: newId(),
        title,
        deadline: deadline || null,
        done: false,
    });
    persist();
    render();
}

function toggleTask(index) {
    const tasks = tasksFor(state.activeSubteam);
    tasks[index].done = !tasks[index].done;
    persist();
    render();
}

function moveTask(index, direction) {
    const tasks = tasksFor(state.activeSubteam);
    const target = index + direction;
    if (target < 0 || target >= tasks.length) return;
    [tasks[index], tasks[target]] = [tasks[target], tasks[index]];
    persist();
    render();
}

function deleteTask(index) {
    const tasks = tasksFor(state.activeSubteam);
    if (!confirm('Delete this task?')) return;
    tasks.splice(index, 1);
    persist();
    render();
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
    if (dragSourceIndex === null || dragSourceIndex === targetIndex) return;

    const tasks = tasksFor(state.activeSubteam);
    const [moved] = tasks.splice(dragSourceIndex, 1);
    tasks.splice(targetIndex, 0, moved);
    persist();
    render();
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
        input.value = subteam.name;
        input.addEventListener('change', () => {
            const name = input.value.trim();
            if (!name) {
                input.value = subteam.name;
                return;
            }
            subteam.name = name;
            persist();
            render();
        });

        const remove = document.createElement('button');
        remove.className = 'btn-secondary';
        remove.textContent = '🗑️';
        remove.title = 'Delete subteam';
        remove.addEventListener('click', () => {
            if (state.subteams.length === 1) {
                alert('Keep at least one subteam.');
                return;
            }
            const count = tasksFor(subteam.id).length;
            if (!confirm(`Delete "${subteam.name}" and its ${count} task${count === 1 ? '' : 's'}?`)) return;
            state.subteams = state.subteams.filter(s => s.id !== subteam.id);
            delete state.tasks[subteam.id];
            if (state.activeSubteam === subteam.id) state.activeSubteam = state.subteams[0].id;
            persist();
            render();
            renderSubteamRows();
        });

        row.appendChild(input);
        row.appendChild(remove);
        rows.appendChild(row);
    });
}

document.getElementById('subteam-close').addEventListener('click', closeSubteamModal);
subteamModal.addEventListener('click', e => {
    if (e.target === subteamModal) closeSubteamModal();
});

document.getElementById('add-subteam-btn').addEventListener('click', () => {
    const input = document.getElementById('new-subteam-name');
    const name = input.value.trim();
    if (!name) return;
    state.subteams.push({ id: newId(), name });
    input.value = '';
    persist();
    render();
    renderSubteamRows();
});

const modal = document.getElementById('task-modal');
const form = document.getElementById('task-form');

document.getElementById('add-task-btn').addEventListener('click', () => {
    modal.classList.add('active');
    document.getElementById('task-title').focus();
});

function closeModal() {
    modal.classList.remove('active');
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
    addTask(title, deadline);
    closeModal();
});

render();
