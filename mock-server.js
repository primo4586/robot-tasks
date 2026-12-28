/**
 * DEV TOOL — not part of the deployed site. Never referenced by any page.
 *
 * Serves the static app and answers POST /api with the REAL Code.gs backend
 * running in memory (vm sandbox + fake SpreadsheetApp, same pattern as
 * tests/backend.test.js). Data lives only in this process and resets on
 * restart, so nothing ever reaches the live Google Sheet.
 *
 * When it serves shared.js it rewrites API_URL to '/api', so pages opened
 * from the mock talk to the mock automatically — no file edits, no risk of
 * committing a local endpoint.
 *
 * Usage:  node mock-server.js   (PORT env overrides; default 8787)
 * Then open http://localhost:8787/
 */
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 8787;

/* ---- in-memory spreadsheet running the real Code.gs ---- */

function makeSheet(name, rows) {
    return {
        name,
        rows,
        getName: () => name,
        getLastRow: () => rows.length,
        getLastColumn: () => (rows[0] ? rows[0].length : 0),
        getDataRange: () => ({ getValues: () => rows.map(r => r.slice()) }),
        setFrozenRows: () => {},
        deleteRow: r => { rows.splice(r - 1, 1); },
        getRange: (r, c, numRows, numCols) => {
            numRows = numRows || 1;
            numCols = numCols || 1;
            const range = {
                setNumberFormat: () => range,
                setFontWeight: () => range,
                setValue: v => {
                    while (rows.length <= r - 1) rows.push([]);
                    rows[r - 1][c - 1] = v;
                    return range;
                },
                setValues: vals => {
                    for (let i = 0; i < numRows; i++) {
                        const ri = r - 1 + i;
                        while (rows.length <= ri) rows.push([]);
                        while (rows[ri].length < numCols) rows[ri].push('');
                        for (let j = 0; j < numCols; j++) rows[ri][c - 1 + j] = vals[i][j];
                    }
                    return range;
                },
                getValues: () => {
                    const out = [];
                    for (let i = 0; i < numRows; i++) out.push((rows[r - 1 + i] || []).slice(c - 1, c - 1 + numCols));
                    return out;
                },
            };
            return range;
        },
    };
}

const sheets = [];
const scriptProps = {};
const sandbox = {
    SpreadsheetApp: {
        getActiveSpreadsheet: () => ({
            getSheetByName: n => sheets.find(s => s.name === n) || null,
            insertSheet: n => { const s = makeSheet(n, []); sheets.push(s); return s; },
            getSheets: () => sheets,
            deleteSheet: s => { const i = sheets.indexOf(s); if (i >= 0) sheets.splice(i, 1); },
        }),
    },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    Utilities: {
        formatDate: d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
        getUuid: () => crypto.randomUUID(),
        computeDigest: (algorithm, value) => [...crypto.createHash('sha256').update(String(value)).digest()],
        DigestAlgorithm: { SHA_256: 'SHA_256' },
        Charset: { UTF_8: 'UTF_8' },
    },
    PropertiesService: {
        getScriptProperties: () => ({
            getProperty: k => (Object.prototype.hasOwnProperty.call(scriptProps, k) ? scriptProps[k] : null),
            setProperty: (k, v) => { scriptProps[k] = String(v); },
            deleteProperty: k => { delete scriptProps[k]; },
        }),
    },
    Session: { getScriptTimeZone: () => 'Asia/Jerusalem' },
    ContentService: {
        MimeType: { JSON: 'application/json' },
        createTextOutput: s => ({ setMimeType: () => ({ getContent: () => s }) }),
    },
};
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'Code.gs'), 'utf8') + '\n;globalThis.__api = { setup, doPost };', sandbox);
sandbox.__api.setup();

/* ---- static file serving ---- */

const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.png': 'image/png',
    '.gs': 'text/plain; charset=utf-8',
};

const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');

    if (req.method === 'POST' && url.pathname === '/api') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            let out;
            try {
                out = sandbox.__api.doPost({ postData: { contents: body } }).getContent();
            } catch (e) {
                res.writeHead(500, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ error: 'server_error', message: String(e && e.message || e) }));
                return;
            }
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
            res.end(out);
        });
        return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405); res.end(); return;
    }

    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    const abs = path.resolve(ROOT, '.' + file);
    const rel = path.relative(ROOT, abs);
    if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('not found');
        return;
    }
    let data = fs.readFileSync(abs);
    if (url.pathname === '/shared.js') {
        data = Buffer.from(String(data).replace(/const API_URL = '[^']*';/, "const API_URL = '/api';"));
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(abs)] || 'application/octet-stream' });
    res.end(data);
});

server.listen(PORT, () => console.log(`mock server: http://localhost:${PORT}/ (in-memory, resets on restart)`));
