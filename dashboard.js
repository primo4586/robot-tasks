const DASH_POLL_MS = 10 * 1000; // 10s
const RawCache = createBoardCache(localStorage, 'frc4586-board-raw');
const DASH_AUTH_KEY = 'frc4586-auth';

function dashboardAuth() {
    try {
        const auth = JSON.parse(localStorage.getItem(DASH_AUTH_KEY));
        if (auth && auth.token && auth.person && auth.person.is_admin && auth.person.has_password) return auth;
    } catch (e) {}
    return null;
}

function visibleBoard(data) {
    if (dashboardAuth()) return data;
    return Object.assign({}, data, { tasks: (data.tasks || []).filter(task => !normalizeRow(task).admin_only) });
}

// Task ids the viewer opened on the wall. Kept outside the render so the
// 10s poll re-render never snaps an open task shut.
const dashExpandedTasks = new Set();

function setUpdatedTime(date) {
    document.getElementById('dash-updated').textContent =
        'עודכן ב־' + date.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function deadlineChip(task) {
    if (!task.deadline) return null;
    const chip = document.createElement('span');
    chip.className = 'dash-chip';
    const overdue = isOverdue(task);
    if (overdue) {
        chip.classList.add('chip-overdue');
    } else if (isDueSoon(task)) {
        chip.classList.add('chip-soon');
    }
    chip.textContent = (overdue ? 'באיחור: ' : 'יעד: ') + formatDate(task.deadline);
    return chip;
}

function taskRow(task) {
    const row = document.createElement('div');
    row.className = 'dash-task';

    const top = document.createElement('div');
    top.className = 'dash-row';

    const title = document.createElement('span');
    title.className = 'dash-task-title';
    title.textContent = task.title;
    top.appendChild(title);
    if (task.admin_only) top.appendChild(createAdminOnlyBadge());

    const chip = deadlineChip(task);
    if (chip) {
        if (isOverdue(task)) row.classList.add('is-overdue');
        else if (isDueSoon(task)) row.classList.add('is-soon');
        top.appendChild(chip);
    }
    row.appendChild(top);

    const assignee = createAssigneeBadge(task.assignee);
    if (assignee) row.appendChild(assignee);

    const tags = createTagList(task.tags, task.tag_colors);
    if (tags) row.appendChild(tags);

    // Same one-collapse pattern as the manage card: the reveal bar sits
    // between the summary row and the details and works both ways.
    const items = parseSubtasks(task.subtasks);
    if (items.length > 0 || task.description) {
        row.classList.add('openable');

        const bar = createExpandBar();
        row.appendChild(bar);

        const body = document.createElement('div');
        body.className = 'task-body';

        if (items.length > 0) {
            const box = document.createElement('div');
            box.className = 'task-subtasks';

            const head = document.createElement('div');
            head.className = 'subtask-head';
            const label = document.createElement('span');
            label.textContent = 'תתי משימות';
            const count = document.createElement('span');
            count.className = 'subtask-count';
            count.textContent = items.filter(s => s.done).length + '/' + items.length;
            head.appendChild(label);
            head.appendChild(count);
            box.appendChild(head);

            items.forEach(sub => {
                const subRow = document.createElement('label');
                subRow.className = 'subtask-row';
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.checked = sub.done;
                cb.disabled = true;
                const txt = document.createElement('span');
                txt.textContent = sub.text;
                if (sub.done) txt.className = 'done';
                subRow.appendChild(cb);
                subRow.appendChild(txt);
                const subAssignee = createAssigneeBadge(sub.assignee);
                if (subAssignee) subRow.appendChild(subAssignee);
                box.appendChild(subRow);
            });
            body.appendChild(box);
        }

        if (task.description) {
            const desc = document.createElement('div');
            desc.className = 'task-description';
            desc.innerHTML = descriptionToHtml(task.description);
            body.appendChild(desc);
        }

        row.appendChild(body);

        const setExpanded = open => {
            body.hidden = !open;
            setExpandBar(bar, open);
            row.classList.toggle('expanded', open);
            if (open) dashExpandedTasks.add(task.id);
            else dashExpandedTasks.delete(task.id);
        };
        setExpanded(dashExpandedTasks.has(task.id));

        // The bar is a real button for keyboard/screen readers; its click
        // bubbles here like a tap anywhere else on the row, so it toggles once.
        row.addEventListener('click', () => setExpanded(body.hidden));
    }

    return row;
}

function columnFor(subteam, tasks) {
    const col = document.createElement('section');
    col.className = 'dash-column';

    const header = document.createElement('div');
    header.className = 'dash-col-header';
    const name = document.createElement('h2');
    name.className = 'dash-col-name';
    name.textContent = subteam.name;
    const badge = document.createElement('span');
    badge.className = 'dash-col-badge';
    badge.textContent = tasks.length;
    header.appendChild(name);
    header.appendChild(badge);
    col.appendChild(header);

    const sorted = sortTasks(tasks);
    const active = sorted.filter(t => !t.done);
    const done = sorted.filter(t => t.done);

    if (tasks.length > 0) {
        const progress = document.createElement('div');
        progress.className = 'dash-col-progress';
        progress.textContent = `הושלמו ${done.length} מתוך ${tasks.length}`;
        col.appendChild(progress);

        const bar = document.createElement('div');
        bar.className = 'dash-progress-bar';
        const fill = document.createElement('div');
        fill.className = 'dash-progress-fill';
        fill.style.width = Math.round((done.length / tasks.length) * 100) + '%';
        bar.appendChild(fill);
        col.appendChild(bar);
    }

    const list = document.createElement('div');
    list.className = 'dash-task-list';

    if (active.length === 0 && done.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'dash-empty';
        empty.textContent = 'אין משימות';
        list.appendChild(empty);
    } else {
        active.forEach(t => list.appendChild(taskRow(t)));
        if (done.length > 0) {
            const divider = document.createElement('div');
            divider.className = 'dash-done-divider';
            divider.textContent = 'הושלמו';
            list.appendChild(divider);
            done.forEach(t => {
                const row = taskRow(t);
                row.classList.add('done');
                list.appendChild(row);
            });
        }
    }

    col.appendChild(list);
    return col;
}

function renderStats(tasks) {
    const active = tasks.filter(t => !t.done);
    document.getElementById('stat-active').textContent = active.length;
    document.getElementById('stat-overdue').textContent = active.filter(t => isOverdue(t)).length;
    document.getElementById('stat-soon').textContent = active.filter(t => !isOverdue(t) && isDueSoon(t)).length;
    document.getElementById('stat-done').textContent = tasks.length - active.length;
}

function renderBoard(data) {
    const grid = document.getElementById('dash-columns');
    grid.innerHTML = '';

    const tasks = (data.tasks || []).map(normalizeRow);
    renderStats(tasks);

    const subteams = (data.subteams || [])
        .slice()
        .sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0));

    if (subteams.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'dash-empty';
        empty.textContent = 'אין תת-צוותים בלוח';
        grid.appendChild(empty);
        return;
    }

    subteams.forEach(st => {
        const id = String(st.id);
        grid.appendChild(columnFor(
            { id, name: String(st.name) },
            tasks.filter(t => t.subteam_id === id)
        ));
    });
}

let boardShown = false;

async function loadBoard() {
    try {
        const auth = dashboardAuth();
        const data = visibleBoard(await apiPost({
            action: 'board',
            token: auth ? auth.token : '',
        }));
        RawCache.write(data);
        renderBoard(data);
        setUpdatedTime(new Date());
        boardShown = true;
        document.getElementById('dash-error').hidden = true;
    } catch (e) {
        // With a cached board on screen, stay quiet; keep showing it.
        if (!boardShown) document.getElementById('dash-error').hidden = false;
    }
}

// Paint the last known board instantly, then refresh from the network.
const cachedBoard = RawCache.read();
if (cachedBoard) {
    const data = visibleBoard(cachedBoard);
    RawCache.write(data);
    renderBoard(data);
    boardShown = true;
}

loadBoard();

setInterval(() => {
    if (!document.hidden && navigator.onLine) loadBoard();
}, DASH_POLL_MS);

document.addEventListener('visibilitychange', () => {
    if (!document.hidden && navigator.onLine) loadBoard();
});

window.addEventListener('online', loadBoard);

window.addEventListener('storage', e => {
    if (e.key !== DASH_AUTH_KEY) return;
    const cached = RawCache.read();
    if (cached) {
        const data = visibleBoard(cached);
        RawCache.write(data);
        renderBoard(data);
    }
    loadBoard();
});