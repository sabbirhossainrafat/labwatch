const state = {
  user: null,
  currentView: 'dashboard',
  labs: [],
  selectedLabId: null,
  selectedLabData: null,
  selectedSeat: null,
  selectedReport: null,
  usersCache: []
};

// Helpers
async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Request failed');
  }
  return data;
}

function showToast(message, isError = false) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.classList.toggle('toast-error', isError);
  toast.classList.remove('hidden');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.add('hidden'), 3500);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function badgeClass(status) {
  const s = String(status).toLowerCase();
  if (s === 'working' || s === 'resolved' || s === 'active' || s === 'approved') return 'badge-working';
  if (s === 'faulty' || s === 'verified' || s === 'inactive' || s === 'rejected') return 'badge-faulty';
  if (s === 'under review' || s === 'pending') return 'badge-review';
  return 'badge-maintenance';
}

function seatClass(status) {
  if (status === 'Working') return 'seat-working';
  if (status === 'Faulty') return 'seat-faulty';
  if (status === 'Under review') return 'seat-review';
  return 'seat-maintenance';
}

// Role-Specific Waiting / Transition Screen
function playRoleTransition(user, onComplete) {
  const overlay = document.getElementById('role-transition-overlay');
  const iconEl = document.getElementById('transition-icon');
  const badgeEl = document.getElementById('transition-role-badge');
  const titleEl = document.getElementById('transition-title');
  const subEl = document.getElementById('transition-subtitle');
  const barEl = document.getElementById('transition-progress-bar');

  overlay.classList.remove('role-theme-admin', 'role-theme-assistant', 'role-theme-student');

  if (user.role === 'Administrator') {
    overlay.classList.add('role-theme-admin');
    iconEl.textContent = '🛡️';
    badgeEl.textContent = 'ADMINISTRATOR ACCESS';
    titleEl.textContent = `Welcome, ${user.full_name}`;
    subEl.textContent = 'Initializing system controls, room layouts & user management...';
  } else if (user.role === 'Lab Assistant') {
    overlay.classList.add('role-theme-assistant');
    iconEl.textContent = '🔧';
    badgeEl.textContent = 'LAB ASSISTANT WORKSPACE';
    titleEl.textContent = `Welcome, ${user.full_name}`;
    subEl.textContent = 'Loading assigned laboratories & maintenance queue...';
  } else {
    overlay.classList.add('role-theme-student');
    iconEl.textContent = '🎓';
    badgeEl.textContent = 'STUDENT PORTAL';
    titleEl.textContent = `Welcome, ${user.full_name}`;
    subEl.textContent = 'Checking live computer availability across labs...';
  }

  // Restart progress bar animation
  barEl.style.animation = 'none';
  void barEl.offsetWidth;
  barEl.style.animation = '';

  overlay.classList.remove('hidden');

  setTimeout(() => {
    overlay.classList.add('hidden');
    if (onComplete) onComplete();
  }, 1550);
}

// Modal Management
function openModal(modalId) {
  document.getElementById('modal-backdrop').classList.remove('hidden');
  document.querySelectorAll('.modal').forEach((m) => m.classList.add('hidden'));
  document.getElementById(modalId).classList.remove('hidden');
}

function closeModals() {
  document.getElementById('modal-backdrop').classList.add('hidden');
  document.querySelectorAll('.modal').forEach((m) => m.classList.add('hidden'));
}

// Auth & Init
async function checkSession() {
  try {
    const { user } = await api('/api/auth/me');
    if (user) {
      enterApp(user, false);
    } else {
      showLogin();
    }
  } catch {
    showLogin();
  }
}

function showLogin() {
  state.user = null;
  document.getElementById('login-view').classList.remove('hidden');
  document.getElementById('app-shell').classList.add('hidden');
}

function enterApp(user, withTransition = true) {
  const launch = () => {
    state.user = user;
    document.getElementById('login-view').classList.add('hidden');
    document.getElementById('app-shell').classList.remove('hidden');

    document.getElementById('sidebar-user-name').textContent = user.full_name;
    document.getElementById('sidebar-user-handle').textContent = user.username;
    document.getElementById('role-pill').textContent = user.role;

    const isAdmin = user.role === 'Administrator';
    const isStudent = user.role === 'Student';

    document.querySelectorAll('.admin-only').forEach((el) => {
      el.classList.toggle('hidden', !isAdmin);
    });
    document.querySelectorAll('.student-only').forEach((el) => {
      el.classList.toggle('hidden', !isStudent);
    });

    switchView('dashboard');
  };

  if (withTransition) {
    document.getElementById('login-view').classList.add('hidden');
    playRoleTransition(user, launch);
  } else {
    launch();
  }
}

// View Navigation
const VIEW_TITLES = {
  dashboard: 'Dashboard',
  labs: 'Laboratories',
  reports: 'Fault reports',
  history: 'Status history',
  users: 'User management',
  settings: 'Account settings'
};

function switchView(viewName) {
  state.currentView = viewName;
  document.getElementById('page-title').textContent = VIEW_TITLES[viewName] || 'LabWatch';

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  document.querySelectorAll('.view-section').forEach((sec) => {
    sec.classList.toggle('hidden', sec.id !== `view-${viewName}`);
  });

  document.getElementById('sidebar').classList.remove('open');

  if (viewName === 'dashboard') loadDashboard();
  if (viewName === 'labs') loadLabsView();
  if (viewName === 'reports') loadReportsView();
  if (viewName === 'history') loadHistoryView();
  if (viewName === 'users') loadUsersView();
  if (viewName === 'settings') loadStudentSettingsView();
}

// Column & Row Builder Helper (for Adding & Editing Rooms)
function renderColumnBuilder(containerId, columnsData = [{ col: 1, rows: [3, 3, 3] }, { col: 2, rows: [3, 3, 3] }]) {
  const container = document.getElementById(containerId);
  container.innerHTML = '';

  columnsData.forEach((colCfg, index) => {
    const rowEl = document.createElement('div');
    rowEl.className = 'builder-row';
    const rowsText = Array.isArray(colCfg.rows) ? colCfg.rows.join(', ') : '3, 3, 3';

    rowEl.innerHTML = `
      <span class="builder-col-label">Column ${index + 1}</span>
      <input type="text" class="builder-rows-input" value="${escapeHtml(rowsText)}" placeholder="e.g. 3, 3, 3, 3" required />
      <button type="button" class="btn btn-outline btn-sm builder-remove-btn" title="Remove column">&times;</button>
    `;

    rowEl.querySelector('.builder-remove-btn').addEventListener('click', () => {
      if (container.querySelectorAll('.builder-row').length <= 1) {
        showToast('A room must have at least 1 column.', true);
        return;
      }
      rowEl.remove();
      container.querySelectorAll('.builder-col-label').forEach((lbl, idx) => {
        lbl.textContent = `Column ${idx + 1}`;
      });
    });

    container.appendChild(rowEl);
  });
}

function addColumnToBuilder(containerId) {
  const container = document.getElementById(containerId);
  const nextIndex = container.querySelectorAll('.builder-row').length + 1;
  const rowEl = document.createElement('div');
  rowEl.className = 'builder-row';
  rowEl.innerHTML = `
    <span class="builder-col-label">Column ${nextIndex}</span>
    <input type="text" class="builder-rows-input" value="3, 3, 3" placeholder="e.g. 3, 3, 3" required />
    <button type="button" class="btn btn-outline btn-sm builder-remove-btn" title="Remove column">&times;</button>
  `;
  rowEl.querySelector('.builder-remove-btn').addEventListener('click', () => {
    if (container.querySelectorAll('.builder-row').length <= 1) {
      showToast('A room must have at least 1 column.', true);
      return;
    }
    rowEl.remove();
    container.querySelectorAll('.builder-col-label').forEach((lbl, idx) => {
      lbl.textContent = `Column ${idx + 1}`;
    });
  });
  container.appendChild(rowEl);
}

function readColumnsFromBuilder(containerId) {
  const rows = document.querySelectorAll(`#${containerId} .builder-row`);
  const result = [];
  rows.forEach((rowEl, idx) => {
    const raw = rowEl.querySelector('.builder-rows-input').value;
    const parsedRows = raw
      .split(',')
      .map((n) => parseInt(n.trim(), 10))
      .filter((n) => !isNaN(n) && n > 0);
    if (parsedRows.length > 0) {
      result.push({ col: idx + 1, rows: parsedRows });
    }
  });
  return result;
}

// DASHBOARD
async function loadDashboard() {
  try {
    const data = await api('/api/dashboard');
    state.labs = data.labs;

    const s = data.summary;
    document.getElementById('dashboard-kpis').innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Laboratories</div>
        <div class="kpi-value kpi-blue">${s.total_labs}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total computers</div>
        <div class="kpi-value">${s.total_computers}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Working</div>
        <div class="kpi-value kpi-green">${s.working_count}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Faulty</div>
        <div class="kpi-value kpi-red">${s.faulty_count}</div>
      </div>
    `;

    const isAdmin = state.user && state.user.role === 'Administrator';
    const listEl = document.getElementById('dashboard-lab-list');
    listEl.innerHTML = data.labs
      .map(
        (lab) => `
        <div class="lab-item">
          <div class="lab-item-info">
            <h4>${escapeHtml(lab.name)}</h4>
            <span class="muted">${escapeHtml(lab.room_number)} &bull; ${lab.total_computers} computers</span>
          </div>
          <div class="lab-stats">
            <span class="stat-working">${lab.working_count || 0} working</span>
            <span class="stat-faulty">${lab.faulty_count || 0} faulty</span>
            <span class="stat-review">${lab.under_review_count || 0} under review</span>
            <span class="stat-maint">${lab.maintenance_count || 0} maintenance</span>
          </div>
          <div class="lab-item-actions">
            ${
              isAdmin
                ? `<button class="btn btn-outline btn-sm" onclick="openEditLabModal(${lab.id})">✎ Edit Layout</button>`
                : ''
            }
            <button class="btn btn-outline btn-sm" onclick="openLabMap(${lab.id})">View map &rarr;</button>
          </div>
        </div>
      `
      )
      .join('');
  } catch (err) {
    showToast(err.message, true);
  }
}

window.openLabMap = function (labId) {
  state.selectedLabId = labId;
  switchView('labs');
};

window.openEditLabModal = async function (labId) {
  try {
    const data = await api(`/api/labs/${labId}`);
    const { lab, columns } = data;
    document.getElementById('el-id').value = lab.id;
    document.getElementById('el-code-label').textContent = `${lab.code} • PHYSICAL CONFIGURATION`;
    document.getElementById('el-name').value = lab.name;
    document.getElementById('el-room').value = lab.room_number;

    const existingConfig = columns.map((c) => ({
      col: c.column_num,
      rows: c.rows.map((r) => r.seats.length)
    }));

    renderColumnBuilder(
      'el-columns-builder',
      existingConfig.length ? existingConfig : [{ col: 1, rows: [3, 3, 3] }]
    );
    openModal('edit-lab-modal');
  } catch (err) {
    showToast(err.message, true);
  }
};

// LABORATORIES & SEATING MAP
async function loadLabsView() {
  try {
    const { labs } = await api('/api/labs');
    state.labs = labs;
    if (!labs.length) return;

    if (!state.selectedLabId || !labs.some((l) => l.id === state.selectedLabId)) {
      state.selectedLabId = labs.at(0).id;
    }

    const tabsEl = document.getElementById('lab-tabs');
    tabsEl.innerHTML = labs
      .map(
        (l) => `
        <button class="lab-tab ${l.id === state.selectedLabId ? 'active' : ''}" onclick="selectLabTab(${l.id})">
          ${escapeHtml(l.name)}
        </button>
      `
      )
      .join('');

    await loadSingleLabMap(state.selectedLabId);
  } catch (err) {
    showToast(err.message, true);
  }
}

window.selectLabTab = function (labId) {
  state.selectedLabId = labId;
  loadLabsView();
};

async function loadSingleLabMap(labId) {
  const data = await api(`/api/labs/${labId}`);
  state.selectedLabData = data;
  const { lab, columns, total_seats, total_columns, canManage } = data;

  document.getElementById('selected-lab-title').textContent = `${lab.name} • ${lab.room_number}`;
  document.getElementById('selected-lab-meta').textContent =
    `${total_seats} active seats | ${total_columns} columns | ${lab.layout_note}`;

  const container = document.getElementById('seating-columns');
  container.innerHTML = '';

  columns.forEach((col) => {
    const colBox = document.createElement('div');
    colBox.className = 'column-box';
    colBox.innerHTML = `<div class="column-title">Column ${col.column_num}</div>`;

    const rowsDiv = document.createElement('div');
    rowsDiv.className = 'seat-rows';

    col.rows.forEach((row) => {
      const rowDiv = document.createElement('div');
      rowDiv.className = 'seat-row';

      row.seats.forEach((seat) => {
        const btn = document.createElement('button');
        btn.className = `seat-btn ${seatClass(seat.status)}`;
        btn.textContent = seat.seat_label;
        btn.title = `${seat.pc_code} (${seat.status})`;
        btn.addEventListener('click', () => openSeatModal(seat, lab, canManage));
        rowDiv.appendChild(btn);
      });

      rowsDiv.appendChild(rowDiv);
    });

    colBox.appendChild(rowsDiv);
    container.appendChild(colBox);
  });
}

function openSeatModal(seat, lab, canManage) {
  state.selectedSeat = { ...seat, lab_name: lab.name, canManage };
  document.getElementById('seat-modal-lab').textContent = `${lab.name} (${lab.room_number})`;
  document.getElementById('seat-modal-title').textContent = `Seat ${seat.seat_label}`;
  document.getElementById('seat-meta-code').textContent = seat.pc_code;
  document.getElementById('seat-meta-loc').textContent =
    `Column ${seat.column_num}, Row ${seat.row_num}, Seat ${seat.seat_num}`;

  const statusBadge = document.getElementById('seat-meta-status');
  statusBadge.textContent = seat.status;
  statusBadge.className = `status-badge ${badgeClass(seat.status)}`;
  document.getElementById('seat-meta-specs').textContent = seat.specs;

  const activeBox = document.getElementById('seat-active-report-box');
  const reportForm = document.getElementById('seat-report-form');

  if (seat.active_report) {
    activeBox.textContent = `Open report exists: ${seat.active_report}`;
    activeBox.classList.remove('hidden');
    reportForm.classList.add('hidden');
  } else {
    activeBox.classList.add('hidden');
    reportForm.classList.remove('hidden');
    document.getElementById('seat-problem-desc').value = '';
  }

  const staffControls = document.getElementById('seat-staff-controls');
  if (canManage) {
    staffControls.classList.remove('hidden');
    document.getElementById('seat-override-status').value = seat.status;
    document.getElementById('seat-override-note').value = '';
  } else {
    staffControls.classList.add('hidden');
  }

  openModal('seat-modal');
}

// FAULT REPORTS VIEW
async function populateLabSelect(selectId, includeAll = true) {
  if (!state.labs.length) {
    const res = await api('/api/labs');
    state.labs = res.labs;
  }
  const el = document.getElementById(selectId);
  const current = el.value;
  el.innerHTML = includeAll ? '<option value="All">All laboratories</option>' : '';
  state.labs.forEach((l) => {
    const opt = document.createElement('option');
    opt.value = l.id;
    opt.textContent = `${l.name} (${l.code})`;
    el.appendChild(opt);
  });
  if (current && [...el.options].some((o) => o.value === current)) {
    el.value = current;
  }
}

async function loadReportsView() {
  try {
    await populateLabSelect('filter-report-lab', true);
    const status = document.getElementById('filter-report-status').value;
    const labId = document.getElementById('filter-report-lab').value;
    const search = document.getElementById('filter-report-search').value;

    const params = new URLSearchParams({ status, labId, search });
    const { reports } = await api(`/api/reports?${params.toString()}`);

    const tbody = document.getElementById('reports-tbody');
    if (!reports.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="muted">No fault reports match your filter.</td></tr>';
      return;
    }

    tbody.innerHTML = reports
      .map(
        (r) => `
        <tr>
          <td><strong>${escapeHtml(r.report_code)}</strong></td>
          <td>${escapeHtml(r.lab_name)} / <code>${escapeHtml(r.pc_code)}</code></td>
          <td>
            <div><strong>${escapeHtml(r.problem_category)}</strong></div>
            <div class="muted">${escapeHtml(r.description)}</div>
          </td>
          <td>${escapeHtml(r.reporter_name)}</td>
          <td><span class="status-badge ${badgeClass(r.status)}">${escapeHtml(r.status)}</span></td>
          <td>
            ${
              r.canManage
                ? `<button class="btn btn-outline btn-sm" onclick='openUpdateReportModal(${JSON.stringify(r).replace(/'/g, "'")})'>Update</button>`
                : '<span class="muted">View only</span>'
            }
          </td>
        </tr>
      `
      )
      .join('');
  } catch (err) {
    showToast(err.message, true);
  }
}

window.openUpdateReportModal = function (report) {
  state.selectedReport = report;
  document.getElementById('update-report-code').textContent = `${report.report_code} • ${report.pc_code}`;
  document.getElementById('update-report-summary').textContent =
    `${report.problem_category}: ${report.description}`;
  document.getElementById('update-report-status').value = report.status;
  document.getElementById('update-report-note').value = report.resolution_note || '';
  openModal('report-update-modal');
};

async function openNewReportModal() {
  await populateLabSelect('nr-lab', false);
  await loadComputersForReportDropdown();
  document.getElementById('nr-desc').value = '';
  openModal('new-report-modal');
}

async function loadComputersForReportDropdown() {
  const labId = document.getElementById('nr-lab').value;
  if (!labId) return;
  const data = await api(`/api/labs/${labId}`);
  const pcSelect = document.getElementById('nr-pc');
  pcSelect.innerHTML = '';

  data.columns.forEach((col) => {
    col.rows.forEach((row) => {
      row.seats.forEach((seat) => {
        const opt = document.createElement('option');
        opt.value = seat.id;
        opt.textContent = `Seat ${seat.seat_label} (${seat.pc_code}) — ${seat.status}`;
        pcSelect.appendChild(opt);
      });
    });
  });
}

// STATUS HISTORY VIEW
async function loadHistoryView() {
  try {
    await populateLabSelect('filter-history-lab', true);
    const labId = document.getElementById('filter-history-lab').value;
    const { history } = await api(`/api/history?labId=${encodeURIComponent(labId)}`);

    const tbody = document.getElementById('history-tbody');
    if (!history.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="muted">No status changes recorded yet.</td></tr>';
      return;
    }

    tbody.innerHTML = history
      .map(
        (h) => `
        <tr>
          <td class="muted">${new Date(h.changed_at + 'Z').toLocaleString()}</td>
          <td>${escapeHtml(h.lab_name)} / <code>${escapeHtml(h.pc_code)}</code></td>
          <td>
            <span class="status-badge ${badgeClass(h.previous_status)}">${escapeHtml(h.previous_status)}</span>
            &rarr;
            <span class="status-badge ${badgeClass(h.new_status)}">${escapeHtml(h.new_status)}</span>
          </td>
          <td>${escapeHtml(h.changed_by_name)} <span class="muted">(${escapeHtml(h.changed_by_role)})</span></td>
          <td>${escapeHtml(h.note || '—')}</td>
        </tr>
      `
      )
      .join('');
  } catch (err) {
    showToast(err.message, true);
  }
}

// USER MANAGEMENT & CREDENTIAL VERIFICATION VIEW (ADMIN)
async function loadUsersView() {
  try {
    if (!state.labs.length) {
      const res = await api('/api/labs');
      state.labs = res.labs;
    }

    const [usersRes, reqsRes] = await Promise.all([
      api('/api/users'),
      api('/api/users/credential-requests')
    ]);

    state.usersCache = usersRes.users;

    // Render Student Credential Verification Requests
    const reqTbody = document.getElementById('cred-requests-tbody');
    if (!reqsRes.requests.length) {
      reqTbody.innerHTML = '<tr><td colspan="6" class="muted">No student credential change requests yet.</td></tr>';
    } else {
      reqTbody.innerHTML = reqsRes.requests
        .map(
          (r) => `
          <tr>
            <td><strong>${escapeHtml(r.full_name)}</strong></td>
            <td><code>${escapeHtml(r.current_username)}</code></td>
            <td><code>${escapeHtml(r.requested_username)}</code></td>
            <td><code>${escapeHtml(r.requested_password)}</code></td>
            <td><span class="status-badge ${badgeClass(r.status)}">${escapeHtml(r.status)}</span></td>
            <td>
              ${
                r.status === 'Pending'
                  ? `<div style="display:flex; gap:6px;">
                      <button class="btn btn-success btn-sm" onclick="verifyCredentialRequest(${r.id}, 'Approve')">Verify &amp; Approve</button>
                      <button class="btn btn-danger btn-sm" onclick="verifyCredentialRequest(${r.id}, 'Reject')">Reject</button>
                    </div>`
                  : '<span class="muted">Processed</span>'
              }
            </td>
          </tr>
        `
        )
        .join('');
    }

    // Render System Users
    const tbody = document.getElementById('users-tbody');
    tbody.innerHTML = usersRes.users
      .map((u) => {
        let labsText = '—';
        if (u.role === 'Administrator') labsText = 'All laboratories';
        else if (u.role === 'Lab Assistant') {
          labsText = u.assignedLabs.length
            ? u.assignedLabs.map((l) => l.code).join(', ')
            : 'None assigned';
        }
        return `
          <tr>
            <td><strong>${escapeHtml(u.full_name)}</strong></td>
            <td><code>${escapeHtml(u.username)}</code></td>
            <td><code>${escapeHtml(u.plain_password || 'N/A')}</code></td>
            <td>${escapeHtml(u.role)}</td>
            <td>${escapeHtml(labsText)}</td>
            <td><span class="status-badge ${badgeClass(u.status)}">${escapeHtml(u.status)}</span></td>
            <td>
              <button class="btn btn-outline btn-sm" onclick="openEditUserModal(${u.id})">Edit</button>
            </td>
          </tr>
        `;
      })
      .join('');
  } catch (err) {
    showToast(err.message, true);
  }
}

window.verifyCredentialRequest = async function (reqId, action) {
  try {
    const res = await api(`/api/users/credential-requests/${reqId}`, {
      method: 'PATCH',
      body: JSON.stringify({ action })
    });
    showToast(res.message);
    loadUsersView();
  } catch (err) {
    showToast(err.message, true);
  }
};

// STUDENT SETTINGS VIEW
async function loadStudentSettingsView() {
  try {
    document.getElementById('sc-username').value = state.user ? state.user.username : '';
    document.getElementById('sc-password').value = '';

    const { requests } = await api('/api/users/my-credential-requests');
    const tbody = document.getElementById('my-cred-requests-tbody');

    if (!requests.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="muted">No credential change requests submitted yet.</td></tr>';
      return;
    }

    tbody.innerHTML = requests
      .map(
        (r) => `
        <tr>
          <td><code>${escapeHtml(r.requested_username)}</code></td>
          <td><code>${escapeHtml(r.requested_password)}</code></td>
          <td><span class="status-badge ${badgeClass(r.status)}">${escapeHtml(r.status)}</span></td>
          <td class="muted">${new Date(r.created_at + 'Z').toLocaleString()}</td>
        </tr>
      `
      )
      .join('');
  } catch (err) {
    showToast(err.message, true);
  }
}

function renderLabCheckboxes(containerId, selectedIds = []) {
  const container = document.getElementById(containerId);
  container.innerHTML = state.labs
    .map(
      (l) => `
      <label class="checkbox-item">
        <input type="checkbox" value="${l.id}" ${selectedIds.includes(l.id) ? 'checked' : ''} />
        ${escapeHtml(l.code)}
      </label>
    `
    )
    .join('');
}

window.openEditUserModal = function (userId) {
  const user = state.usersCache.find((u) => u.id === userId);
  if (!user) return;
  document.getElementById('eu-id').value = user.id;
  document.getElementById('eu-title').textContent = `Edit ${user.full_name} (${user.username})`;
  document.getElementById('eu-role').value = user.role;
  document.getElementById('eu-status').value = user.status;

  const assignedIds = (user.assignedLabs || []).map((l) => l.id);
  renderLabCheckboxes('eu-labs-checkboxes', assignedIds);
  document.getElementById('eu-labs-group').classList.toggle('hidden', user.role !== 'Lab Assistant');
  openModal('edit-user-modal');
};

// EVENT LISTENERS
document.addEventListener('DOMContentLoaded', () => {
  checkSession();

  // Demo credential chips
  document.querySelectorAll('.demo-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.getElementById('login-username').value = chip.dataset.user;
      document.getElementById('login-password').value = chip.dataset.pass;
    });
  });

  // Login form (with role-specific waiting transition)
  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errBox = document.getElementById('login-error');
    errBox.classList.add('hidden');
    try {
      const username = document.getElementById('login-username').value;
      const password = document.getElementById('login-password').value;
      const { user } = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password })
      });
      enterApp(user, true);
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove('hidden');
    }
  });

  // Logout
  document.getElementById('logout-btn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    showLogin();
  });

  // Sidebar navigation
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  document.getElementById('menu-toggle').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('open');
  });

  // Modal closing
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', closeModals);
  });
  document.getElementById('modal-backdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modal-backdrop') closeModals();
  });

  // Seat Modal -> Submit Fault Report
  document.getElementById('seat-report-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await api('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          computer_id: state.selectedSeat.id,
          problem_category: document.getElementById('seat-problem-category').value,
          description: document.getElementById('seat-problem-desc').value
        })
      });
      closeModals();
      showToast(res.message);
      await loadSingleLabMap(state.selectedLabId);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Seat Modal -> Staff Status Override
  document.getElementById('seat-override-btn').addEventListener('click', async () => {
    try {
      const status = document.getElementById('seat-override-status').value;
      const note = document.getElementById('seat-override-note').value;
      const res = await api(`/api/labs/computers/${state.selectedSeat.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, note })
      });
      closeModals();
      showToast(res.message);
      await loadSingleLabMap(state.selectedLabId);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Report filters
  document.getElementById('filter-report-status').addEventListener('change', loadReportsView);
  document.getElementById('filter-report-lab').addEventListener('change', loadReportsView);
  document.getElementById('filter-report-search').addEventListener('input', loadReportsView);
  document.getElementById('filter-history-lab').addEventListener('change', loadHistoryView);

  // Open new report modal
  document.getElementById('open-report-modal-btn').addEventListener('click', openNewReportModal);
  document.getElementById('nr-lab').addEventListener('change', loadComputersForReportDropdown);

  // New report form submit
  document.getElementById('new-report-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await api('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          computer_id: Number(document.getElementById('nr-pc').value),
          problem_category: document.getElementById('nr-category').value,
          description: document.getElementById('nr-desc').value
        })
      });
      closeModals();
      showToast(res.message);
      loadReportsView();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Update report form submit
  document.getElementById('report-update-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await api(`/api/reports/${state.selectedReport.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: document.getElementById('update-report-status').value,
          resolution_note: document.getElementById('update-report-note').value
        })
      });
      closeModals();
      showToast(res.message);
      loadReportsView();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Add User Modal
  document.getElementById('open-add-user-btn').addEventListener('click', () => {
    document.getElementById('add-user-form').reset();
    renderLabCheckboxes('au-labs-checkboxes');
    document.getElementById('au-labs-group').classList.add('hidden');
    openModal('add-user-modal');
  });

  document.getElementById('au-role').addEventListener('change', (e) => {
    document.getElementById('au-labs-group').classList.toggle('hidden', e.target.value !== 'Lab Assistant');
  });

  document.getElementById('eu-role').addEventListener('change', (e) => {
    document.getElementById('eu-labs-group').classList.toggle('hidden', e.target.value !== 'Lab Assistant');
  });

  document.getElementById('add-user-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const role = document.getElementById('au-role').value;
    const labIds = Array.from(
      document.querySelectorAll('#au-labs-checkboxes input:checked')
    ).map((cb) => Number(cb.value));

    try {
      const res = await api('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          full_name: document.getElementById('au-name').value,
          username: document.getElementById('au-username').value,
          password: document.getElementById('au-password').value,
          role,
          labIds
        })
      });
      closeModals();
      showToast(res.message);
      loadUsersView();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('edit-user-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('eu-id').value;
    const role = document.getElementById('eu-role').value;
    const status = document.getElementById('eu-status').value;
    const labIds = Array.from(
      document.querySelectorAll('#eu-labs-checkboxes input:checked')
    ).map((cb) => Number(cb.value));

    try {
      const res = await api(`/api/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ role, status, labIds })
      });
      closeModals();
      showToast(res.message);
      loadUsersView();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Student Settings -> Request Username/Password Change
  document.getElementById('student-cred-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await api('/api/users/credential-request', {
        method: 'POST',
        body: JSON.stringify({
          requested_username: document.getElementById('sc-username').value,
          requested_password: document.getElementById('sc-password').value
        })
      });
      showToast(res.message);
      loadStudentSettingsView();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Add Laboratory / Room Modal (with manual column/row builder)
  document.getElementById('new-lab-btn').addEventListener('click', () => {
    document.getElementById('add-lab-form').reset();
    renderColumnBuilder('al-columns-builder', [
      { col: 1, rows: [3, 3, 3] },
      { col: 2, rows: [3, 3, 3] }
    ]);
    openModal('add-lab-modal');
  });

  document.getElementById('al-add-col-btn').addEventListener('click', () => {

    addColumnToBuilder('al-columns-builder');
  });

  document.getElementById('add-lab-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const columnsConfig = readColumnsFromBuilder('al-columns-builder');
      if (!columnsConfig.length) {
        showToast('Please configure at least one column with valid seat counts.', true);
        return;
      }

      const res = await api('/api/labs', {
        method: 'POST',
        body: JSON.stringify({
          code: document.getElementById('al-code').value,
          room_number: document.getElementById('al-room').value,
          name: document.getElementById('al-name').value,
          layout_note: `${columnsConfig.length}-column custom layout`,
          columnsConfig
        })
      });
      closeModals();
      showToast(res.message);
      loadDashboard();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  // Edit Existing Room Columns & Rows Modal
  document.getElementById('edit-lab-layout-btn').addEventListener('click', () => {
    if (state.selectedLabId) {
      openEditLabModal(state.selectedLabId);
    }
  });

  document.getElementById('el-add-col-btn').addEventListener('click', () => {
    addColumnToBuilder('el-columns-builder');
  });

  document.getElementById('edit-lab-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const labId = document.getElementById('el-id').value;
      const columnsConfig = readColumnsFromBuilder('el-columns-builder');
      if (!columnsConfig.length) {
        showToast('Please configure at least one column with valid seat counts.', true);
        return;
      }

      const res = await api(`/api/labs/${labId}/layout`, {
        method: 'PUT',
        body: JSON.stringify({
          name: document.getElementById('el-name').value,
          room_number: document.getElementById('el-room').value,
          layout_note: `${columnsConfig.length}-column custom layout`,
          columnsConfig
        })
      });
      closeModals();
      showToast(res.message);
      if (state.currentView === 'labs') {
        await loadLabsView();
      } else {
        await loadDashboard();
      }
    } catch (err) {
      showToast(err.message, true);
    }
  });
});
