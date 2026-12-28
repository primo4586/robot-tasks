const configured = API_URL !== 'PASTE_WEB_APP_URL_HERE';
const POLL_MS = 10 * 1000; // 10s

const Local = createBoardCache(localStorage, 'frc4586-tasks');
const PENDING_KEY = 'frc4586-pending-ops';

const state = {
    subteams: [],
    tasks: {},
    people: [],
    activeSubteam: null,
};

// Task ids whose details the student opened. Kept outside state so the 10s
// poll re-render (and ticking a subtask) never snaps a card shut.
const expandedTasks = new Set();

function tasksFor(subteamId) {
    if (!state.tasks[subteamId]) state.tasks[subteamId] = [];
    return state.tasks[subteamId];
}

function applyBoard(subteams, tasks, people) {
    state.subteams = subteams;
    state.tasks = tasks;
    state.people = people || [];
    if (!state.subteams.some(s => s.id === state.activeSubteam)) {
        state.activeSubteam = state.subteams[0] ? state.subteams[0].id : null;
    }
}

function cacheBoard() {
    Local.write({ subteams: state.subteams, tasks: state.tasks, people: state.people });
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

async function refreshFromRemote() {
    if (readQueue().length > 0) return;
    const epoch = writeEpoch;
    const data = await apiPost({ action: 'board' });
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
    applyBoard(subteams, tasks, people);
    cacheBoard();
    boardLoaded = true;
    render();
}

async function flushPending() {
    while (readQueue().length > 0) {
        if (navigator.onLine === false) return;
        const batch = readQueue().slice(0, 200);
        await apiPost({ action: 'batch', ops: batch });
        const queue = readQueue();
        queue.splice(0, batch.length);
        writeQueue(queue);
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
    queue.push(...ops);
    writeQueue(queue);
    syncNow();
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

function addTask(title, deadline, description, subtasks, tags, tagColors, assignee) {
    const tasks = tasksFor(state.activeSubteam);
    const task = {
        id: newId(), title, deadline: deadline || null, done: false, sort: tasks.length,
        description: description || '', subtasks: subtasks || '',
        tags: tags || '', tag_colors: tagColors || '', assignee: assignee || '',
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
            tags: task.tags, tag_colors: task.tag_colors, assignee: task.assignee,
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
    renderPeopleRows();
    document.getElementById('new-subteam-name').value = '';
    document.getElementById('new-person-name').value = '';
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
        row.className = 'subteam-row';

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
            const used = countPersonAssignments(person.name);
            const note = used > 0 ? ` השיוך של ${used === 1 ? 'פריט אחד' : `${used} פריטים`} יימחק.` : '';
            if (!confirm(`להסיר את "${person.name}" מהרשימה?${note}`)) return;
            state.people = state.people.filter(p => p.id !== person.id);
            const ops = [
                { op: 'delete', sheet: 'people', id: person.id },
                ...replacePersonAssignments(person.name, ''),
            ];
            cacheBoard();
            render();
            renderPeopleRows();
            commit(ops);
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

const modal = document.getElementById('task-modal');
const form = document.getElementById('task-form');
const descEditor = document.getElementById('task-description');

let editingTaskId = null;
let modalSubtasks = [];
let modalTags = [];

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
    document.getElementById('task-title').value = task ? task.title : '';
    document.getElementById('task-deadline').value = task && task.deadline ? task.deadline : '';
    fillAssigneeSelect(document.getElementById('task-assignee'), task ? task.assignee : '');
    descEditor.innerHTML = task ? descriptionToHtml(task.description) : '';
    modalTags = parseTagEntries(task ? task.tags : '', task ? task.tag_colors : '');
    if (modalTags.length === 0) modalTags.push({ name: '', color: DEFAULT_TAG_COLOR });
    renderModalTags();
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
    modalTags = [];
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

function renderModalTags() {
    const rows = document.getElementById('tag-rows');
    rows.innerHTML = '';
    modalTags.forEach((tag, i) => {
        const row = document.createElement('div');
        row.className = 'modal-tag-row';

        const input = document.createElement('input');
        input.type = 'text';
        input.dir = 'auto';
        input.placeholder = 'שם התגית';
        input.value = tag.name;
        input.addEventListener('input', () => { tag.name = input.value; });

        const field = document.createElement('span');
        field.className = 'tag-color-field';

        const dot = document.createElement('span');
        dot.className = 'tag-color-dot tag-color-' + tag.color;
        dot.setAttribute('aria-hidden', 'true');

        const select = document.createElement('select');
        select.className = 'tag-color-select';
        select.setAttribute('aria-label', 'צבע התגית');
        TAG_COLORS.forEach(color => {
            const option = document.createElement('option');
            option.value = color;
            option.textContent = TAG_COLOR_LABELS[color];
            select.appendChild(option);
        });
        select.value = TAG_COLORS.includes(tag.color) ? tag.color : DEFAULT_TAG_COLOR;
        select.addEventListener('change', () => {
            tag.color = select.value;
            dot.className = 'tag-color-dot tag-color-' + tag.color;
        });

        field.appendChild(dot);
        field.appendChild(select);

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'subtask-del';
        del.textContent = '🗑️';
        del.title = 'הסרת תגית';
        del.addEventListener('click', () => {
            modalTags.splice(i, 1);
            renderModalTags();
        });

        row.appendChild(input);
        row.appendChild(field);
        row.appendChild(del);
        rows.appendChild(row);
    });
}

document.getElementById('add-tag-btn').addEventListener('click', () => {
    modalTags.push({ name: '', color: DEFAULT_TAG_COLOR });
    renderModalTags();
    const inputs = document.querySelectorAll('#tag-rows input[type="text"]');
    inputs[inputs.length - 1].focus();
});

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
    const description = htmlToMd(descEditor.innerHTML);
    const subtasks = serializeSubtasks(modalSubtasks.filter(s => s.text.trim()));
    const tagData = serializeTagEntries(modalTags);
    const assignee = document.getElementById('task-assignee').value;
    if (editingTaskId) {
        const task = tasksFor(state.activeSubteam).find(t => t.id === editingTaskId);
        if (task) {
            task.title = title;
            task.deadline = deadline || null;
            task.description = description;
            task.subtasks = subtasks;
            task.tags = tagData.tags;
            task.tag_colors = tagData.tag_colors;
            task.assignee = assignee;
            cacheBoard();
            render();
            commit([{
                op: 'update', sheet: 'tasks', id: task.id,
                fields: { title, deadline: task.deadline || '', description, subtasks, tags: tagData.tags, tag_colors: tagData.tag_colors, assignee },
            }]);
        }
    } else {
        addTask(title, deadline, description, subtasks, tagData.tags, tagData.tag_colors, assignee);
    }
    closeModal();
});

async function init() {
    // Paint the last known board instantly; the network result only
    // replaces it when it arrives. With no cache, show a spinner so the
    // screen never looks like a broken empty list while loading.
    const cached = Local.read();
    if (cached) {
        applyBoard(cached.subteams, cached.tasks, normalizePeople(cached.people));
        render();
    } else if (configured) {
        renderLoading();
    } else {
        applyBoard(DEFAULT_SUBTEAMS, {}, []);
        render();
    }
    if (!configured) return;
    await syncNow();
    if (!cached && !boardLoaded) renderStartupError();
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
