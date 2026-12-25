const DASH_POLL_MS = 30000;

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

function taskRow(task) {
    const row = document.createElement('div');
    row.className = 'dash-task' + (task.done ? ' done' : '');

    const title = document.createElement('span');
    title.className = 'dash-task-title';
    title.textContent = task.title;
    row.appendChild(title);

    if (task.deadline) {
        const chip = document.createElement('span');
        chip.className = 'dash-chip';
        const overdue = isOverdue(task);
        if (overdue) chip.classList.add('chip-overdue');
        else if (isDueSoon(task)) chip.classList.add('chip-soon');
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
    header.appendChild(name);
    col.appendChild(header);

    const doneCount = tasks.filter(t => t.done).length;
    if (tasks.length > 0) {
        const progress = document.createElement('span');
        progress.className = 'dash-col-progress';
        progress.textContent = `הושלמו ${doneCount} מתוך ${tasks.length}`;
        header.appendChild(progress);

        const bar = document.createElement('div');
        bar.className = 'dash-progress-bar';
        const fill = document.createElement('div');
        fill.className = 'dash-progress-fill';
        fill.style.width = Math.round((doneCount / tasks.length) * 100) + '%';
        bar.appendChild(fill);
        col.appendChild(bar);
    }

    const list = document.createElement('div');
    list.className = 'dash-task-list';
    const sorted = tasks.slice().sort((a, b) => a.sort - b.sort);

    if (sorted.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'dash-empty';
        empty.textContent = 'אין משימות';
        list.appendChild(empty);
    } else {
        sorted.filter(t => !t.done).forEach(t => list.appendChild(taskRow(t)));
        sorted.filter(t => t.done).forEach(t => list.appendChild(taskRow(t)));
    }

    col.appendChild(list);
    return col;
}

function renderBoard(data) {
    const grid = document.getElementById('dash-columns');
    grid.innerHTML = '';

    const subteams = (data.subteams || [])
        .slice()
        .sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0));
    const tasks = (data.tasks || []).map(normalizeRow);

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