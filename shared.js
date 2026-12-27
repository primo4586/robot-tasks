const API_URL = 'https://script.google.com/macros/s/AKfycbwZqDvh-4YRdVkYFFoEPqkwRcTyCwT_CXE8eZERnFKyuf6BOprb2QdNMlPRCBFISF0X/exec';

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
