const DASH_POLL_MS = 10000;

function setUpdatedTime(date) {
    document.getElementById('dash-updated').textContent =
        'עודכן ב־' + date.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function normalizeRow(row) {
    return {
        id: String(row.id),
        subteam_id: String(row.subteam_id),
        title: String(row.title),
        deadline: row.deadline ? String(row.deadline) : null,
        done: !!row.done,
        sort: Number(row.sort) || 0,
    };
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

function taskRow(task) {
    const row = document.createElement('div');
    row.className = 'dash-task';

    const title = document.createElement('span');
    title.className = 'dash-task-title';
    title.textContent = task.title;
    row.appendChild(title);

    if (task.deadline) {
        const chip = document.createElement('span');
        chip.className = 'dash-chip';
        const overdue = isOverdue(task);
        if (overdue) {
            chip.classList.add('chip-overdue');
            row.classList.add('is-overdue');
        } else if (isDueSoon(task)) {
            chip.classList.add('chip-soon');
            row.classList.add('is-soon');
        }
        chip.textContent = (overdue ? 'באיחור: ' : 'יעד: ') + formatDate(task.deadline);
        row.appendChild(chip);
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

async function loadBoard() {
    try {
        const data = await apiPost({ action: 'board' });
        renderBoard(data);
        setUpdatedTime(new Date());
        document.getElementById('dash-error').hidden = true;
    } catch (e) {
        document.getElementById('dash-error').hidden = false;
    }
}

loadBoard();

setInterval(() => {
    if (!document.hidden) loadBoard();
}, DASH_POLL_MS);

document.addEventListener('visibilitychange', () => {
    if (!document.hidden) loadBoard();
});