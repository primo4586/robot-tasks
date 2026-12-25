const API_URL = 'https://script.google.com/macros/s/AKfycbwZqDvh-4YRdVkYFFoEPqkwRcTyCwT_CXE8eZERnFKyuf6BOprb2QdNMlPRCBFISF0X/exec';

function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function formatDate(isoDate) {
    const d = new Date(isoDate + 'T00:00:00');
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

async function apiPost(payload) {
    const res = await fetch(API_URL, { method: 'POST', body: JSON.stringify(payload) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    return data;
}
