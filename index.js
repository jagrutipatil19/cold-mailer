const $ = id => document.getElementById(id);
const DEFAULTS = {
    base: 'https://cold-mailer-backend-smoky.vercel.app/', path: '/send-email', method: 'POST',
    fTo: 'to', fSubject: 'subject', fBody: 'body', format: 'json', authH: '', authV: '', extra: ''
};
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
let cfg = { ...DEFAULTS, ...load('cm_cfg', {}) };
let history = load('cm_hist', []);
let recipients = [];
let stopFlag = false;

function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 3200); }
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Tabs ----------
const TABS = ['home', 'compose', 'bulk', 'history', 'settings'];
function showTab(name) {
    if (!TABS.includes(name)) return;
    document.querySelectorAll('nav button').forEach(x => x.classList.toggle('active', x.dataset.tab === name));
    TABS.forEach(t => $('tab-' + t).classList.toggle('hidden', t !== name));
    if (name === 'history') renderHistory();
    window.scrollTo({ top: 0 });
}
document.addEventListener('click', e => {
    const g = e.target.closest('[data-goto]'); if (g) return showTab(g.dataset.goto);
    const b = e.target.closest('#tabs button'); if (b) showTab(b.dataset.tab);
});

// ---------- API ----------
async function sendMail({ to, subject, body }) {
    const url = cfg.base.replace(/\/$/, '') + cfg.path;
    const payload = { [cfg.fTo]: to, [cfg.fSubject]: subject, [cfg.fBody]: body };
    if (cfg.extra) { try { Object.assign(payload, JSON.parse(cfg.extra)); } catch { throw new Error('Extra JSON in Settings is invalid'); } }
    const headers = {};
    if (cfg.authH && cfg.authV) headers[cfg.authH] = cfg.authV;
    let reqBody;
    if (cfg.format === 'json') { headers['Content-Type'] = 'application/json'; reqBody = JSON.stringify(payload); }
    else { reqBody = new URLSearchParams(payload); }
    const res = await fetch(url, { method: cfg.method, headers, body: reqBody });
    const text = await res.text();
    let data; try { data = JSON.parse(text) } catch { data = text }
    if (!res.ok) throw new Error((data && (data.error || data.message || data.detail)) || `HTTP ${res.status}`);
    return data;
}

async function checkApi() {
    try {
        const r = await fetch(cfg.base.replace(/\/$/, '') + '/');
        $('dot').className = 'dot ' + (r.ok ? 'ok' : 'err');
        $('statusText').textContent = r.ok ? 'API online' : 'API error ' + r.status;
        return r.ok;
    } catch {
        $('dot').className = 'dot err'; $('statusText').textContent = 'API unreachable (check URL / CORS)';
        return false;
    }
}

// ---------- History ----------
function addHistory(entry) { history.unshift({ ...entry, at: new Date().toISOString() }); history = history.slice(0, 500); save('cm_hist', history); }
function renderHistory() {
    $('s-total').textContent = history.length;
    $('s-sent').textContent = history.filter(h => h.status === 'sent').length;
    $('s-failed').textContent = history.filter(h => h.status === 'failed').length;
    $('h-table').innerHTML = history.length ? `<table><thead><tr><th>To</th><th>Subject</th><th>Status</th><th>Time</th></tr></thead><tbody>${history.map(h => `<tr><td>${esc(h.to)}</td><td>${esc(h.subject)}</td><td><span class="pill ${h.status}">${h.status}</span>${h.error ? `<div class="hint">${esc(h.error)}</div>` : ''}</td><td>${new Date(h.at).toLocaleString()}</td></tr>`).join('')
        }</tbody></table>` : '<div class="empty">No emails sent yet.</div>';
}
$('h-clear').onclick = () => { if (confirm('Clear all history?')) { history = []; save('cm_hist', history); renderHistory(); } };

// ---------- Compose ----------
$('c-send').onclick = async () => {
    const to = $('c-to').value.trim(), subject = $('c-subject').value.trim(), body = $('c-body').value;
    if (!to || !subject || !body.trim()) return toast('Fill in recipient, subject and message');
    $('c-send').disabled = true; $('c-send').textContent = 'Sending…';
    try { await sendMail({ to, subject, body }); addHistory({ to, subject, status: 'sent' }); toast('Email sent ✓'); }
    catch (e) { addHistory({ to, subject, status: 'failed', error: e.message }); toast('Failed: ' + e.message); }
    $('c-send').disabled = false; $('c-send').textContent = 'Send email';
};
$('c-clear').onclick = () => ['c-to', 'c-subject', 'c-body'].forEach(i => $(i).value = '');

// ---------- Bulk ----------
function parseCSV(text) {
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++ } else if (c === '"') q = false; else cur += c; }
        else if (c === '"') q = true;
        else if (c === ',') { row.push(cur); cur = '' }
        else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(x => x.trim())) rows.push(row); row = []; }
        else cur += c;
    }
    row.push(cur); if (row.some(x => x.trim())) rows.push(row);
    if (rows.length < 2) return [];
    const head = rows[0].map(h => h.trim().toLowerCase());
    return rows.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()]))).filter(r => r.email);
}
function fill(tpl, data) { return tpl.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, k) => data[k.toLowerCase()] ?? ''); }
function refreshRecipients(text) {
    recipients = parseCSV(text);
    $('b-count').textContent = recipients.length + ' recipients loaded' + (text.trim() && !recipients.length ? ' — need a header row with an "email" column' : '');
    updatePreview();
}
function updatePreview() {
    const r = recipients[0];
    $('b-preview').textContent = r ? `To: ${r.email}\nSubject: ${fill($('b-subject').value, r)}\n\n${fill($('b-body').value, r)}` : 'Load recipients to see a preview.';
}
$('b-file').onchange = async e => { const f = e.target.files[0]; if (!f) return; const t = await f.text(); $('b-csv').value = t; refreshRecipients(t); };
$('b-csv').oninput = e => refreshRecipients(e.target.value);
$('b-subject').oninput = $('b-body').oninput = updatePreview;
$('b-stop').onclick = () => { stopFlag = true; };

$('b-send').onclick = async () => {
    const subjT = $('b-subject').value.trim(), bodyT = $('b-body').value;
    if (!recipients.length) return toast('Load some recipients first');
    if (!subjT || !bodyT.trim()) return toast('Add a subject and message');
    if (!confirm(`Send ${recipients.length} emails?`)) return;
    stopFlag = false; $('b-send').disabled = true; $('b-stop').classList.remove('hidden');
    const delay = Math.max(0, parseFloat($('b-delay').value) || 0) * 1000;
    let ok = 0, fail = 0;
    for (let i = 0; i < recipients.length; i++) {
        if (stopFlag) { toast('Stopped'); break; }
        const r = recipients[i], subject = fill(subjT, r);
        $('b-status').textContent = `Sending ${i + 1}/${recipients.length} → ${r.email}   (✓ ${ok}  ✗ ${fail})`;
        try { await sendMail({ to: r.email, subject, body: fill(bodyT, r) }); ok++; addHistory({ to: r.email, subject, status: 'sent' }); }
        catch (e) { fail++; addHistory({ to: r.email, subject, status: 'failed', error: e.message }); }
        $('b-bar').style.width = ((i + 1) / recipients.length * 100) + '%';
        if (delay && i < recipients.length - 1) await new Promise(r => setTimeout(r, delay));
    }
    $('b-status').textContent = `Done — ${ok} sent, ${fail} failed.`;
    $('b-send').disabled = false; $('b-stop').classList.add('hidden');
};

// ---------- Settings ----------
const map = { base: 's-base', path: 's-path', method: 's-method', fTo: 's-f-to', fSubject: 's-f-subject', fBody: 's-f-body', format: 's-format', authH: 's-auth-h', authV: 's-auth-v', extra: 's-extra' };
Object.entries(map).forEach(([k, id]) => $(id).value = cfg[k]);
$('s-save').onclick = () => { Object.entries(map).forEach(([k, id]) => cfg[k] = $(id).value.trim()); save('cm_cfg', cfg); toast('Settings saved'); checkApi(); };
$('s-test').onclick = async () => { Object.entries(map).forEach(([k, id]) => cfg[k] = $(id).value.trim()); toast((await checkApi()) ? 'Connected ✓' : 'Could not reach API'); };

checkApi();

async function connectBackend() {
    const response = await fetch("http://localhost:5000/");
    const data = await response.text();

    console.log(data);
}

connectBackend();

