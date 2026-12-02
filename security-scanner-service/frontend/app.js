const API_URL = window.SCANNER_API_URL || 'YOUR_URL';

let scanType = 'SAST';
let modal = null;

const $ = (id) => document.getElementById(id);

const api = async (method, path, key, body) => {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method,
      headers: {
        'x-api-key': key,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json().catch(() => ({ error: 'Unexpected reply from the API. Check the API URL in app.js.' }));
    return { ok: res.ok, status: res.status, json: async () => data };
  } catch {
    return {
      ok: false,
      json: async () => ({ error: 'Could not reach the API. Check your connection.' }),
    };
  }
};

const showMsg = (id, text, type) => {
  const el = $(id);
  el.textContent = text;
  el.className = `msg show ${type}`;
};

const clearMsg = (id) => {
  const el = $(id);
  el.className = 'msg';
  el.textContent = '';
};

function switchType(type) {
  scanType = type;
  $('btn-sast').classList.toggle('active', type === 'SAST');
  $('btn-pentest').classList.toggle('active', type === 'PENTEST');
  $('sast-fields').style.display = type === 'SAST' ? '' : 'none';
  $('pentest-fields').style.display = type === 'PENTEST' ? '' : 'none';
  clearMsg('submit-msg');
}

async function submitJob() {
  const key = $('submit-key').value.trim();
  if (!key) { showMsg('submit-msg', 'Enter your API key.', 'err'); return; }

  $('submit-btn').disabled = true;
  clearMsg('submit-msg');

  try {
    if (scanType === 'PENTEST') {
      await submitPentest(key);
    } else {
      await submitSast(key);
    }
  } finally {
    $('submit-btn').disabled = false;
  }
}

async function submitPentest(key) {
  const url = $('target-url').value.trim();
  if (!url) { showMsg('submit-msg', 'Enter a target URL.', 'err'); return; }

  const res  = await api('POST', '/jobs', key, { scanType: 'PENTEST', targetUrl: url });
  const data = await res.json();

  res.ok
    ? showMsg('submit-msg', `Queued — job ID: ${data.jobId}`, 'ok')
    : showMsg('submit-msg', data.error || 'Request failed.', 'err');
}

async function submitSast(key) {
  const file = $('zip-file').files[0];
  if (!file) { showMsg('submit-msg', 'Select a zip file.', 'err'); return; }

  const res  = await api('POST', '/jobs', key, { scanType: 'SAST' });
  const data = await res.json();

  if (!res.ok) { showMsg('submit-msg', data.error || 'Request failed.', 'err'); return; }

  modal = { jobId: data.jobId, uploadUrl: data.uploadUrl, file, key, step: 1 };
  $('modal-msg').className     = 'msg';
  $('modal-step').textContent  = 'Step 1 of 2 — upload your zip';
  $('modal-body').textContent  = `File: ${file.name}`;
  $('modal-btn').textContent   = 'Upload zip';
  $('modal').classList.add('show');
}

function closeModal() {
  $('modal').classList.remove('show');
  modal = null;
}

async function modalAction() {
  $('modal-btn').disabled = true;
  clearMsg('modal-msg');

  try {
    if (modal.step === 1) {
      await doUpload();
    } else {
      await doStart();
    }
  } finally {
    $('modal-btn').disabled = false;
  }
}

async function doUpload() {
  showMsg('modal-msg', 'Uploading…', 'info');

  let uploadOk = false;
  try {
    const s3Res = await fetch(modal.uploadUrl, { method: 'PUT', body: modal.file });
    uploadOk = s3Res.ok;
  } catch {
    // S3 presigned PUT may throw a CORS/network error even when the upload
    // succeeded. Proceed to Step 2 — startJob verifies with HeadObject.
    uploadOk = true;
  }

  if (!uploadOk) {
    showMsg('modal-msg', 'Upload failed (S3 rejected the file). Try again.', 'err');
    return;
  }

  showMsg('modal-msg', 'Upload complete. Ready to start scan.', 'ok');
  modal.step = 2;
  $('modal-step').textContent = 'Step 2 of 2 — start the scan';
  $('modal-btn').textContent  = 'Start scan';
}

async function doStart() {
  showMsg('modal-msg', 'Starting scan…', 'info');

  const res  = await api('POST', `/jobs/${modal.jobId}/start`, modal.key);
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    if (res.status === 409 && data.error === 'Upload the zip first') {
      showMsg('modal-msg', 'The file did not reach S3. Please upload again.', 'err');
      modal.step = 1;
      $('modal-step').textContent = 'Step 1 of 2 — upload your zip to S3';
      $('modal-btn').textContent  = 'Upload zip';
    } else if (res.status === 409) {
      const queued = modal.jobId;
      closeModal();
      showMsg('submit-msg', `Scan queued — job ID: ${queued}`, 'ok');
    } else if (res.status === 429) {
      showMsg('modal-msg', data.error || 'Too many active jobs. Cancel and wait.', 'err');
    } else {
      showMsg('modal-msg', data.error || 'Could not start scan. Try again.', 'err');
    }
    return;
  }

  const queued = modal.jobId;
  closeModal();
  showMsg('submit-msg', `Scan queued — job ID: ${queued}`, 'ok');
}

async function loadJobs() {
  const key = $('results-key').value.trim();
  if (!key) { showMsg('results-msg', 'Enter your API key.', 'err'); return; }

  clearMsg('results-msg');
  $('job-list').innerHTML = '';
  showMsg('results-msg', 'Loading…', 'info');

  const res  = await api('GET', '/jobs', key);
  const data = await res.json();

  clearMsg('results-msg');

  if (!res.ok) { showMsg('results-msg', data.error || 'Could not load jobs.', 'err'); return; }

  const jobs = data.jobs || [];
  if (!jobs.length) {
    $('job-list').innerHTML = '<div class="empty">No jobs yet.</div>';
    return;
  }

  $('job-list').innerHTML = jobs.map(renderJob).join('');
}

function renderJob(job) {
  const summary = buildSummary(job);
  const dl = buildDownload(job);
  const error = job.error
    ? `<div class="job-error">${escapeHtml(job.error)}</div>`
    : '';

  return `
    <div class="job">
      <div class="job-top">
        <div>
          <div class="job-type">${escapeHtml(job.scanType)}</div>
          <div class="job-id" title="${escapeHtml(job.jobId)}">${escapeHtml(job.jobId.slice(0, 8))}…</div>
        </div>
        <span class="badge ${escapeAttr(job.status)}">${escapeHtml(job.status.replace(/_/g, ' '))}</span>
      </div>
      ${summary}${error}${dl}
    </div>`;
}

function buildSummary(job) {
  if (!job.summary) return '';

  if (job.scanType === 'SAST') {
    const { filesScanned = 0, high = 0, medium = 0, low = 0 } = job.summary;
    return `<div class="summary">
      <span>${filesScanned} files</span>
      <span class="hi">${high} high</span>
      <span class="md">${medium} medium</span>
      <span class="lo">${low} low</span>
    </div>`;
  }

  if (job.scanType === 'PENTEST') {
    const { total = 0, failed = 0, warnings = 0, passed = 0 } = job.summary;
    return `<div class="summary">
      <span>${total} checks</span>
      <span class="hi">${failed} failed</span>
      <span class="md">${warnings} warnings</span>
      <span class="lo">${passed} passed</span>
    </div>`;
  }

  return '';
}

function buildDownload(job) {
  if (!job.reportUrl) return '';
  return `
    <div class="job-actions">
      <a href="${escapeAttr(job.reportUrl)}" target="_blank" rel="noopener noreferrer">
        <button class="btn-secondary">Download report</button>
      </a>
    </div>`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(str) {
  const s = String(str ?? '');
  if (/^\s*javascript:/i.test(s)) return '';
  return s.replace(/"/g, '&quot;');
}