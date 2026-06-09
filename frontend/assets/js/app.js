import { api } from './api.js';
import { state, setAuth, clearAuth, loadStoredUser } from './state.js';

const app = document.getElementById('app');
const LANG_KEY = 'uiLanguage';
const GOOGLE_LANG_MAP = { en: 'en', ms: 'ms', zh: 'zh-CN' };
const REMEMBERED_LOGINS_KEY = 'rememberedLogins';
const LAST_LOGIN_EMAIL_KEY = 'lastLoginEmail';
const LANGUAGE_ROUTE_REFRESH_KEY = 'languageRouteRefresh';
const LANGUAGE_POST_RENDER_REFRESH_KEY = 'languagePostRenderRefresh';

const roleLabels = {
  agent: 'Support Agent',
  reviewer: 'Review Lead',
  manager: 'Operations Manager',
  bot: 'System Bot'
};

const statusClass = {
  draft: 'status-draft',
  reviewed: 'status-reviewed',
  published: 'status-published',
  special_issue: 'status-special-issue'
};

const priorityClass = {
  Critical: 'priority-critical',
  High: 'priority-high',
  Medium: 'priority-medium',
  Low: 'priority-low'
};

const claimLabelMap = {
  claim_pending: 'Pending',
  claim_approved: 'Approved',
  claim_rejected: 'Rejected',
  claim_paid: 'Paid'
};

const INCIDENT_TYPES = ['Damaged', 'Lost', 'Delay', 'Address Issue', 'Other'];
const PRIORITIES = ['Critical', 'High', 'Medium', 'Low'];
const DEPARTMENTS = ['Last Mile', 'Clearance', 'Customer Service', 'Operations'];
const SOURCE_CHANNELS = ['Email', 'Telegram', 'Phone', 'WhatsApp', 'Manual Upload', 'RPA Import', 'Customer Portal'];
const CLAIM_STATUSES = ['claim_pending', 'claim_approved', 'claim_rejected', 'claim_paid'];
const KNOWLEDGE_KINDS = ['faq', 'standard_reply', 'compensation_rule', 'case_note'];
const KNOWLEDGE_STATUSES = ['draft', 'published'];

function escapeHtml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function decodeHtmlEntities(text = '') {
  const textarea = document.createElement('textarea');
  textarea.innerHTML = text;
  return textarea.value;
}

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString();
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString();
}

function formatMoney(value) {
  return Number(value || 0).toFixed(2);
}

function getLanguage() {
  return localStorage.getItem(LANG_KEY) || 'en';
}

function saveLanguage(lang) {
  localStorage.setItem(LANG_KEY, lang);
  window.dispatchEvent(new CustomEvent('appLanguageChanged', { detail: lang }));
}

function getRememberedLogins() {
  try {
    const raw = localStorage.getItem(REMEMBERED_LOGINS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveRememberedLogin(email, password, remember = true) {
  if (!email) return;
  const current = getRememberedLogins().filter((item) => item.email !== email);
  const next = [{ email, password: remember ? password : '' }, ...current].slice(0, 5);
  localStorage.setItem(REMEMBERED_LOGINS_KEY, JSON.stringify(next));
  localStorage.setItem(LAST_LOGIN_EMAIL_KEY, email);
}

function getLastLoginEmail() {
  return localStorage.getItem(LAST_LOGIN_EMAIL_KEY) || '';
}

function rememberedLoginMarkup() {
  const remembered = getRememberedLogins();
  if (!remembered.length) return '';
  return `
    <div>
      <label class="mb-2 block text-sm font-semibold">Recent Sign-ins</label>
      <select id="recentLoginSelect" class="w-full rounded-2xl border border-slate-200 px-4 py-3 notranslate" translate="no">
        <option value="">Choose a saved account</option>
        ${remembered.map((item, index) => `<option value="${index}">${escapeHtml(item.email)}</option>`).join('')}
      </select>
    </div>
  `;
}

function setTranslateCookie(targetLang) {
  const value = `/en/${targetLang}`;
  document.cookie = `googtrans=${value};path=/`;
  document.cookie = `googtrans=${value};path=/;domain=${location.hostname}`;
}

function ensureGoogleTranslateLoaded() {
  if (!document.getElementById('google_translate_element')) {
    const holder = document.createElement('div');
    holder.id = 'google_translate_element';
    holder.style.display = 'none';
    document.body.appendChild(holder);
  }

  if (!window.googleTranslateElementInit) {
    window.googleTranslateElementInit = function googleTranslateElementInit() {
      if (!window.google?.translate) return;
      new window.google.translate.TranslateElement({
        pageLanguage: 'en',
        includedLanguages: 'en,ms,zh-CN',
        autoDisplay: false,
        layout: window.google.translate.TranslateElement.InlineLayout.SIMPLE
      }, 'google_translate_element');
    };
  }

  if (!document.querySelector('script[data-google-translate="true"]')) {
    const script = document.createElement('script');
    script.src = 'https://translate.google.com/translate_a/element.js?cb=googleTranslateElementInit';
    script.async = true;
    script.dataset.googleTranslate = 'true';
    document.body.appendChild(script);
  }

  setTranslateCookie(GOOGLE_LANG_MAP[getLanguage()] || 'en');
  window.addEventListener('load', () => scheduleLanguageSync(), { once: true });
}

function applyLanguage(lang) {
  const safeLang = GOOGLE_LANG_MAP[lang] ? lang : 'en';
  document.documentElement.lang = safeLang;
  saveLanguage(safeLang);
  setTranslateCookie(GOOGLE_LANG_MAP[safeLang]);
  syncActiveLanguage();
  scheduleLanguageSync();
}

function syncActiveLanguage() {
  const target = GOOGLE_LANG_MAP[getLanguage()] || 'en';
  setTranslateCookie(target);
  const combo = document.querySelector('.goog-te-combo');
  if (!combo) return false;
  if (combo.value !== target) combo.value = target;
  combo.dispatchEvent(new Event('change'));
  return true;
}

function scheduleLanguageSync() {
  [60, 180, 350, 700, 1200, 1800].forEach((delay) => setTimeout(() => syncActiveLanguage(), delay));
}

function currentRouteRefreshToken(route = location.hash || '#/dashboard') {
  return `${getLanguage()}::${route || '#/dashboard'}`;
}

function maybeReloadForTranslatedRoute(route = location.hash || '#/dashboard') {
  if (getLanguage() === 'en') {
    sessionStorage.removeItem(LANGUAGE_ROUTE_REFRESH_KEY);
    sessionStorage.removeItem(LANGUAGE_POST_RENDER_REFRESH_KEY);
    return false;
  }
  const token = currentRouteRefreshToken(route);
  if (sessionStorage.getItem(LANGUAGE_ROUTE_REFRESH_KEY) === token) return false;
  sessionStorage.setItem(LANGUAGE_ROUTE_REFRESH_KEY, token);
  window.location.reload();
  return true;
}

function maybePostRenderReload(route = location.hash || '#/dashboard') {
  if (getLanguage() === 'en') {
    sessionStorage.removeItem(LANGUAGE_POST_RENDER_REFRESH_KEY);
    return false;
  }
  const token = `${getLanguage()}::${route || '#/dashboard'}::post`;
  if (sessionStorage.getItem(LANGUAGE_POST_RENDER_REFRESH_KEY) === token) return false;
  sessionStorage.setItem(LANGUAGE_POST_RENDER_REFRESH_KEY, token);
  setTimeout(() => window.location.reload(), 160);
  return true;
}

function isAgent() { return state.user?.role === 'agent'; }
function isReviewer() { return state.user?.role === 'reviewer'; }
function isManager() { return state.user?.role === 'manager'; }
function canCreateReport() { return isAgent(); }
function canViewAllReports() { return isReviewer() || isManager(); }
function canSeeAutomation() { return isManager(); }
function canManageUsers() { return isManager(); }
function canAccessKnowledge() { return Boolean(state.user); }
function canManageKnowledge() { return isManager(); }
function canEditBody(incident) { return isAgent() && (incident?.createdBy?.id === state.user?.id || (incident?.sourceChannel === 'Customer Portal' && incident?.createdBy?.id === 'portal' && incident?.status === 'draft')); }
function canUploadAttachment(incident) { return isReviewer() || isManager() || canEditBody(incident); }
function canToggleSteps() { return isReviewer() || isManager(); }
function canManageClaim() { return isReviewer() || isManager(); }
function canDeleteReport(incident) { return isManager() && incident?.status === 'special_issue'; }
function roleLabel(role) { return roleLabels[role] || role; }
function languageLabel(code) { return { en: 'English', zh: 'Chinese', ms: 'Malay' }[code] || 'English'; }
function headerDisplayName(name = '') {
  const words = String(name).trim().split(/\s+/).filter(Boolean);
  return words[0] || '';
}
function statusLabel(status) {
  return {
    draft: 'Draft',
    reviewed: 'Reviewed',
    published: 'Resolved',
    special_issue: 'Special Issue'
  }[status] || status;
}

function badge(status) {
  return `<span class="status-pill ${statusClass[status] || 'status-draft'} notranslate" translate="no">${escapeHtml(statusLabel(status))}</span>`;
}

function priorityBadge(priority) {
  return `<span class="priority-pill ${priorityClass[priority] || 'priority-medium'} notranslate" translate="no">${escapeHtml(priority || 'Medium')}</span>`;
}

function languageBadge(language) {
  return `<span class="language-pill notranslate" translate="no">${escapeHtml(languageLabel(language || 'en'))}</span>`;
}

function claimBadge(status) {
  if (!status) return '<span class="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-500">No Claim</span>';
  const cls = {
    claim_pending: 'bg-amber-100 text-amber-700',
    claim_approved: 'bg-emerald-100 text-emerald-700',
    claim_rejected: 'bg-rose-100 text-rose-700',
    claim_paid: 'bg-sky-100 text-sky-700'
  }[status] || 'bg-slate-100 text-slate-600';
  return `<span class="rounded-full px-3 py-1 text-xs font-semibold ${cls}">${escapeHtml(claimLabelMap[status] || status)}</span>`;
}

function sentimentBadge(value) {
  const cls = {
    positive: 'bg-emerald-100 text-emerald-700',
    neutral: 'bg-slate-100 text-slate-600',
    negative: 'bg-rose-100 text-rose-700'
  }[value] || 'bg-slate-100 text-slate-600';
  return `<span class="rounded-full px-3 py-1 text-xs font-semibold ${cls}">${escapeHtml(value || 'neutral')}</span>`;
}

function knowledgeKindBadge(kind) {
  const cls = {
    faq: 'bg-brand-50 text-brand-700',
    standard_reply: 'bg-sky-100 text-sky-700',
    compensation_rule: 'bg-emerald-100 text-emerald-700',
    case_note: 'bg-violet-100 text-violet-700'
  }[kind] || 'bg-slate-100 text-slate-600';
  return `<span class="rounded-full px-3 py-1 text-xs font-semibold ${cls}">${escapeHtml(kind || 'faq')}</span>`;
}

function knowledgeStatusBadge(status) {
  const cls = status === 'published' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700';
  return `<span class="rounded-full px-3 py-1 text-xs font-semibold ${cls}">${escapeHtml(status || 'draft')}</span>`;
}

function dhlLogoMarkup(size = 'h-12') {
  return `<img src="/assets/img/dhl-logo.png" alt="DHL" class="${size} w-auto object-contain notranslate" translate="no" />`;
}

function normalizeStepEntry(step, index = 0) {
  if (typeof step === 'string') {
    return { id: `step_${index + 1}`, text: step, completed: false, completedAt: null };
  }
  return {
    id: step.id || `step_${index + 1}`,
    text: step.text || step.label || '',
    completed: Boolean(step.completed),
    completedAt: step.completedAt || null
  };
}

function stepsToLines(steps = []) {
  return steps.map((step, index) => normalizeStepEntry(step, index).text).join('\n');
}

function completedStepsCount(steps = []) {
  return steps.map((step, index) => normalizeStepEntry(step, index)).filter((step) => step.completed).length;
}

function selectOptions(values, current, includeBlank = false, blankLabel = 'Select') {
  const options = includeBlank ? [`<option value="">${blankLabel}</option>`] : [];
  return options.concat(
    values.map((value) => `<option value="${value}" ${current === value ? 'selected' : ''}>${value}</option>`)
  ).join('');
}

function navItems() {
  if (isAgent()) {
    return `
      <a class="rounded-xl px-4 py-2 text-sm font-semibold hover:bg-white/80" href="#/dashboard">Dashboard</a>
      <a class="rounded-xl px-4 py-2 text-sm font-semibold hover:bg-white/80" href="#/upload">New</a>
      <div class="nav-dropdown">
        <button type="button" class="nav-dropdown-btn rounded-xl px-4 py-2 text-sm font-semibold hover:bg-white/80">Reports ▾</button>
        <div class="nav-dropdown-menu">
          <a href="#/viewer?queue=my-reports">My Reports</a>
          <a href="#/viewer?queue=all-agent-visible">All Reports</a>
          <a href="#/viewer?queue=customer-pending">Customer Uploads</a>
        </div>
      </div>
      <a class="rounded-xl px-4 py-2 text-sm font-semibold hover:bg-white/80" href="#/knowledge">Knowledge Base</a>
    `;
  }
  const items = [['Dashboard', '#/dashboard']];
  if (isReviewer()) items.push(['Review Queue', '#/viewer?queue=need-review']);
  if (isManager()) {
    items.push(['Review Queue', '#/viewer?queue=special_issue']);
    items.push(['All Reports', '#/viewer?queue=manager-all']);
  }
  if (canAccessKnowledge()) items.push(['Knowledge Base', '#/knowledge']);
  if (canManageUsers()) items.push(['Manage Users', '#/users']);
  if (canSeeAutomation()) items.push(['Automation Dashboard', '#/automation']);
  return items.map(([label, hash]) => `<a class="rounded-xl px-4 py-2 text-sm font-semibold hover:bg-white/80" href="${hash}">${label}</a>`).join('');
}

function publicNavItems() {
  return `
    <a class="rounded-xl px-4 py-2 text-sm font-semibold hover:bg-white/80" href="#/login">Login</a>
    <a class="rounded-xl px-4 py-2 text-sm font-semibold hover:bg-white/80" href="#/portal">Customer Portal</a>
  `;
}

function languageSwitcherMarkup() {
  const lang = getLanguage();
  return `
    <label class="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm notranslate" translate="no">
      <span class="text-slate-500">Language</span>
      <select id="languageSwitcher" class="bg-transparent font-semibold outline-none">
        <option value="en" ${lang === 'en' ? 'selected' : ''}>EN</option>
        <option value="ms" ${lang === 'ms' ? 'selected' : ''}>BM</option>
        <option value="zh" ${lang === 'zh' ? 'selected' : ''}>中文</option>
      </select>
    </label>
  `;
}

function layout(content, title = 'DHL Incident Reporting System', publicMode = false) {
  document.title = title;
  const user = state.user;
  app.innerHTML = `
    <div class="min-h-screen">
      <header class="sticky top-0 z-40 border-b border-brand-200 bg-white/90 backdrop-blur-xl">
        <div class="header-shell mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div class="flex items-center gap-4">
            ${dhlLogoMarkup('h-10')}
            <div>
              <h1 class="text-xl font-bold text-slate-900">${escapeHtml(title)}</h1>
              <p class="text-xs text-slate-500">AI incident intake, SLA, claims, knowledge base and customer portal</p>
            </div>
          </div>
          <div class="header-actions flex flex-wrap items-center gap-3">
            <nav class="main-nav flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-brand-50/70 p-2">
              ${publicMode ? publicNavItems() : navItems()}
            </nav>
            ${languageSwitcherMarkup()}
            ${user && !publicMode ? `
              <div class="header-user-chip rounded-2xl border border-slate-200 bg-white px-4 py-2">
                <div class="header-user-name">${escapeHtml(headerDisplayName(user.name))}</div>
                <div class="header-user-role text-slate-500">${escapeHtml(roleLabel(user.role))}</div>
              </div>
              <button id="logoutBtn" class="logout-btn rounded-2xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white">Logout</button>
            ` : ''}
          </div>
        </div>
      </header>
      <main class="mx-auto max-w-[1600px] px-5 py-8">
        ${content}
      </main>
    </div>
  `;
  bindCommonEvents();
  scheduleLanguageSync();
}

function bindCommonEvents() {
  document.getElementById('languageSwitcher')?.addEventListener('change', (e) => applyLanguage(e.target.value));
  document.getElementById('logoutBtn')?.addEventListener('click', () => {
    clearAuth();
    state.draftResult = null;
    state.editingUser = null;
    state.editingKnowledge = null;
    state.askAnswer = null;
    location.hash = '#/login';
    render();
  });
  document.querySelectorAll('[data-hash]').forEach((button) => {
    button.addEventListener('click', () => {
      location.hash = button.dataset.hash;
    });
  });
  document.querySelectorAll('[data-back]').forEach((button) => {
    button.addEventListener('click', () => window.history.back());
  });
}

function copyText(text) {
  return navigator.clipboard?.writeText(decodeHtmlEntities(text || ''))
    .then(() => alert('Copied to clipboard.'))
    .catch(() => alert('Copy failed.'));
}

function mini(title, value, clickable = false, hash = '') {
  return `
    <button type="button" ${clickable ? `data-hash="${hash}"` : ''} class="metric-card ${clickable ? 'hover:border-brand-200 cursor-pointer' : 'cursor-default'} rounded-[28px] border border-white/60 bg-white/90 p-6 text-left shadow-glass">
      <div class="metric-card-title text-xs font-bold uppercase tracking-[0.18em] text-slate-500">${escapeHtml(title)}</div>
      <div class="metric-card-value mt-4 text-4xl font-extrabold text-slate-900">${escapeHtml(value)}</div>
    </button>
  `;
}

function panel(title, body, extraClass = '') {
  return `
    <section class="rounded-[28px] border border-white/60 bg-white/90 p-6 shadow-glass ${extraClass}">
      <h2 class="text-xl font-bold text-slate-900">${escapeHtml(title)}</h2>
      <div class="mt-4">${body}</div>
    </section>
  `;
}

function sectionTitle(title, hint = '') {
  return `
    <div class="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 class="text-2xl font-bold text-slate-900">${escapeHtml(title)}</h2>
        ${hint ? `<p class="mt-1 text-sm text-slate-500">${escapeHtml(hint)}</p>` : ''}
      </div>
    </div>
  `;
}

function compactIncidentCard(item) {
  return `
    <button type="button" data-hash="#/incident/${item.id}" class="block w-full rounded-2xl border border-slate-200 bg-white px-4 py-4 text-left hover:border-brand-200">
      <div class="flex flex-wrap items-center gap-2">${badge(item.status)}${priorityBadge(item.priority)}${claimBadge(item.claimStatus)}</div>
      <div class="mt-3 font-semibold text-slate-900">${escapeHtml(item.title)}</div>
      <div class="mt-2 text-sm text-slate-500">${escapeHtml(item.customerName || 'No customer name')} · ${escapeHtml(item.sourceChannel || '—')} · Updated ${escapeHtml(formatDateTime(item.updatedAt))}</div>
    </button>
  `;
}

function progressBar(value, max, label) {
  const percent = max > 0 ? Math.max(6, Math.round((value / max) * 100)) : 0;
  return `
    <div class="space-y-2">
      <div class="flex items-center justify-between text-sm">
        <span class="font-semibold text-slate-600">${escapeHtml(label)}</span>
        <span class="text-slate-500">${escapeHtml(String(value))}</span>
      </div>
      <div class="h-3 rounded-full bg-slate-100">
        <div class="h-3 rounded-full bg-brand-500" style="width:${percent}%"></div>
      </div>
    </div>
  `;
}

function simpleBars(items = [], valueLabel = 'count') {
  const max = Math.max(1, ...items.map((item) => item.count || 0));
  return `<div class="space-y-4">${items.map((item) => progressBar(item.count || 0, max, `${item.label} (${item.count || 0})`)).join('') || '<div class="text-sm text-slate-500">No data yet.</div>'}</div>`;
}

function trendMarkup(trend = []) {
  const max = Math.max(1, ...trend.map((item) => item.count || 0));
  return `
    <div class="grid grid-cols-7 gap-3">${trend.map((item) => `
      <div class="rounded-2xl bg-slate-50 p-3 text-center">
        <div class="mx-auto flex h-32 items-end justify-center">
          <div class="w-10 rounded-t-2xl bg-brand-500" style="height:${Math.max(12, ((item.count || 0) / max) * 100)}%"></div>
        </div>
        <div class="mt-3 text-xs font-semibold text-slate-600">${escapeHtml(item.date.slice(5))}</div>
        <div class="text-sm font-bold text-slate-900">${escapeHtml(String(item.count || 0))}</div>
      </div>
    `).join('')}</div>
  `;
}

function workloadHeatmapMarkup(data = []) {
  const departments = [...new Set(data.flatMap((row) => Object.keys(row.departments || {})))];
  if (!departments.length) return '<div class="text-sm text-slate-500">No workload heatmap data.</div>';
  return `
    <div class="overflow-x-auto">
      <table class="min-w-full text-sm">
        <thead>
          <tr class="text-left text-slate-500">
            <th class="px-3 py-2">Date</th>
            ${departments.map((dep) => `<th class="px-3 py-2">${escapeHtml(dep)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${data.map((row) => `
            <tr class="border-t border-slate-100">
              <td class="px-3 py-3 font-semibold">${escapeHtml(row.date)}</td>
              ${departments.map((dep) => `<td class="px-3 py-3">${escapeHtml(String(row.departments?.[dep] || 0))}</td>`).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function readFilesFromInput(input) {
  return Array.from(input?.files || []);
}

function filesMarkup(files = []) {
  if (!files.length) return '<div class="text-sm text-slate-500">No files selected.</div>';
  return `
    <div class="space-y-2">${files.map((file) => `
      <div class="rounded-2xl bg-slate-50 px-4 py-3 text-sm text-slate-700">
        <div class="font-semibold">${escapeHtml(file.name)}</div>
        <div class="text-slate-500">${Math.max(1, Math.round(file.size / 1024))} KB</div>
      </div>
    `).join('')}</div>
  `;
}

function getDraftFiles() {
  return state.droppedFiles || [];
}

function setDraftFiles(files = []) {
  state.droppedFiles = files;
  document.getElementById('draftFileList')?.replaceChildren();
  const holder = document.getElementById('draftFileList');
  if (holder) holder.innerHTML = filesMarkup(files);
}

function getPortalFiles() {
  return state.portalFiles || [];
}

function setPortalFiles(files = []) {
  state.portalFiles = files;
  const holder = document.getElementById('portalFileList');
  if (holder) holder.innerHTML = filesMarkup(files);
}

function bindDropZone(zoneId, setter) {
  const zone = document.getElementById(zoneId);
  if (!zone) return;
  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    zone.classList.add('border-brand-300', 'bg-brand-50');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('border-brand-300', 'bg-brand-50'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    zone.classList.remove('border-brand-300', 'bg-brand-50');
    setter(Array.from(e.dataTransfer?.files || []));
  });
}

function downloadBlob(content, filename, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function cleanAiExtractedText(value = '') {
  const importantPattern = /(ABX|DHL|Express|parcel|package|delivery|scheduled|confirm|availability|delay|thank you|find|found|lost|damaged|tracking|order|waybill|awb|customer|contact|address|Kuala Lumpur|Wilayah|Persekutuan|Keramat|Residence|Hotel|Jalan|Jin|Maktab|运单|订单|客户|地址|包裹|派送|签收|损坏|延误)/i;
  const allowed = /[A-Za-z0-9\u4e00-\u9fff\s@:/#,+().'\-]/g;
  const normalizeLine = (line) => String(line || '')
    .replace(/[\u0000\ufffd\u0080-\u009f]/g, ' ')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\b(CN[A-Z0-9]{8,})(scheduled)\b/gi, '$1 scheduled')
    .replace(/\b(Lumpur)(Kuala)\b/gi, '$1 $2')
    .replace(/\b(Hote)\b/gi, 'Hotel')
    .replace(/\b(Jin)\b/gi, 'Jalan')
    .replace(/\s+/g, ' ')
    .trim();
  const source = String(value || '')
    .replace(/([.!?])\s*/g, '$1\n')
    .replace(/(\d{1,2}:\d{2})/g, '\n$1 ')
    .split(/\n+/);
  const lines = [];
  for (const rawLine of source) {
    const cleaned = normalizeLine((rawLine.match(allowed) || []).join(''));
    if (!cleaned) continue;
    const tokens = cleaned.split(/\s+/).filter(Boolean);
    const goodTokens = tokens.filter((token) => {
      const letters = (token.match(/[A-Za-z\u4e00-\u9fff]/g) || []).length;
      const digits = (token.match(/\d/g) || []).length;
      const readable = (token.match(/[A-Za-z0-9\u4e00-\u9fff@:/#,+().'\-]/g) || []).length / Math.max(token.length, 1);
      if (importantPattern.test(token)) return true;
      if (/^(?:\d{1,2}:\d{2}|[A-Z]{2,}[A-Z0-9-]{5,}|\+?\d[\d -]{6,})$/i.test(token)) return true;
      if (readable < 0.72) return false;
      if (/^[A-Za-z]$/.test(token)) return false;
      if (/^[A-Z]{1,4}$/.test(token) && !importantPattern.test(token)) return false;
      return letters >= 2 || digits >= 3;
    });
    const rebuilt = normalizeLine(goodTokens.join(' '));
    const alphaNum = (rebuilt.match(/[A-Za-z0-9\u4e00-\u9fff]/g) || []).length;
    const wordCount = rebuilt.split(/\s+/).filter(Boolean).length;
    if (!rebuilt || alphaNum < 4) continue;
    if (!importantPattern.test(rebuilt) && wordCount < 2 && !/\d{6,}/.test(rebuilt)) continue;
    lines.push(rebuilt);
  }
  const merged = [];
  for (const line of lines) {
    if (merged.some((item) => item.toLowerCase() === line.toLowerCase())) continue;
    merged.push(line);
  }
  return merged.join('\n');
}

function cleanDraftObject(draft = {}) {
  ['title','summary','description','trackingNumber','orderNumber','customerName','customerContact','addressFragment','customerSentiment','priorityHint'].forEach((key) => {
    if (draft[key]) draft[key] = cleanAiExtractedText(draft[key]);
  });
  if (Array.isArray(draft.steps)) draft.steps = draft.steps.map((step) => cleanAiExtractedText(step)).filter(Boolean);
  return draft;
}

function cleanDraftResultInPlace() {
  if (state.draftResult?.aiDraft) cleanDraftObject(state.draftResult.aiDraft);
  if (state.draftResult?.textPreview) state.draftResult.textPreview = cleanAiExtractedText(state.draftResult.textPreview);
  if (state.draftResult?.attachmentInsights) {
    state.draftResult.attachmentInsights = (state.draftResult.attachmentInsights || []).map((item) => ({ ...item, extractedTextPreview: cleanAiExtractedText(item.extractedTextPreview || '') }));
  }
  if (state.batchDraftResults?.drafts) {
    state.batchDraftResults.drafts = state.batchDraftResults.drafts.map((item) => ({
      ...item,
      aiDraft: cleanDraftObject(item.aiDraft || {}),
      attachmentInsights: (item.attachmentInsights || []).map((insight) => ({ ...insight, extractedTextPreview: cleanAiExtractedText(insight.extractedTextPreview || '') }))
    }));
  }
}

function draftPreviewFormMarkup(result = {}) {
  const ai = result.aiDraft || {};
  return `
    <form id="saveDraftForm" class="space-y-5">
      <div class="grid gap-4 md:grid-cols-2">
        <div>
          <label class="mb-2 block text-sm font-semibold">Title</label>
          <input name="title" value="${escapeHtml(ai.title || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
        </div>
        <div>
          <label class="mb-2 block text-sm font-semibold">Incident Type</label>
          <select name="incidentType" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${selectOptions(INCIDENT_TYPES, ai.incidentType)}</select>
        </div>
        <div>
          <label class="mb-2 block text-sm font-semibold">Priority</label>
          <select name="priority" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${selectOptions(PRIORITIES, ai.priority)}</select>
        </div>
        <div>
          <label class="mb-2 block text-sm font-semibold">Department</label>
          <select name="department" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${selectOptions(DEPARTMENTS, ai.department || 'Customer Service')}</select>
        </div>
        <div>
          <label class="mb-2 block text-sm font-semibold">Tracking Number</label>
          <input name="trackingNumber" value="${escapeHtml(ai.trackingNumber || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
        </div>
        <div>
          <label class="mb-2 block text-sm font-semibold">Order Number</label>
          <input name="orderNumber" value="${escapeHtml(ai.orderNumber || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
        </div>
        <div>
          <label class="mb-2 block text-sm font-semibold">Customer Name</label>
          <input name="customerName" value="${escapeHtml(ai.customerName || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
        </div>
        <div>
          <label class="mb-2 block text-sm font-semibold">Customer Contact</label>
          <input name="customerContact" value="${escapeHtml(ai.customerContact || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
        </div>
        <div>
          <label class="mb-2 block text-sm font-semibold">Source Channel</label>
          <select name="sourceChannel" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${selectOptions(SOURCE_CHANNELS, ai.sourceChannel || 'Manual Upload')}</select>
        </div>
        <div>
          <label class="mb-2 block text-sm font-semibold">Source Language</label>
          <input name="sourceLanguage" value="${escapeHtml(result.sourceLanguage || ai.sourceLanguage || ai.language || 'en')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
        </div>
        <div>
          <label class="mb-2 block text-sm font-semibold">Shipping Fee</label>
          <input type="number" step="0.01" name="shippingFee" value="0" class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
        </div>
        <div>
          <label class="mb-2 block text-sm font-semibold">Declared Value</label>
          <input type="number" step="0.01" name="declaredValue" value="0" class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
        </div>
      </div>
      <div>
        <label class="mb-2 block text-sm font-semibold">Summary</label>
        <textarea name="summary" rows="3" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${escapeHtml(ai.summary || '')}</textarea>
      </div>
      <div>
        <label class="mb-2 block text-sm font-semibold">Description</label>
        <textarea name="description" rows="7" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${escapeHtml(result.textPreview || ai.description || '')}</textarea>
      </div>
      <div class="grid gap-4 md:grid-cols-2">
        <div>
          <label class="mb-2 block text-sm font-semibold">Address Fragment</label>
          <input name="addressFragment" value="${escapeHtml(ai.addressFragment || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
        </div>
        <div>
          <label class="mb-2 block text-sm font-semibold">Claim Status</label>
          <select name="claimStatus" class="w-full rounded-2xl border border-slate-200 px-4 py-3"><option value="">No Claim Yet</option>${selectOptions(CLAIM_STATUSES, '')}</select>
        </div>
      </div>
      <div class="grid gap-4 md:grid-cols-2">
        <div>
          <label class="mb-2 block text-sm font-semibold">Customer Sentiment</label>
          <input name="customerSentiment" value="${escapeHtml(ai.customerSentiment || 'neutral')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
        </div>
        <div>
          <label class="mb-2 block text-sm font-semibold">Priority Hint</label>
          <input name="priorityHint" value="${escapeHtml(ai.priorityHint || ai.priority || 'Medium')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
        </div>
      </div>
      <div>
        <label class="mb-2 block text-sm font-semibold">Tags</label>
        <input name="tags" value="${escapeHtml((ai.tags || []).join(', '))}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" />
      </div>
      <div>
        <label class="mb-2 block text-sm font-semibold">Handling Steps</label>
        <textarea name="steps" rows="5" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${escapeHtml(stepsToLines(ai.steps || []))}</textarea>
      </div>
      <div class="grid gap-4 md:grid-cols-2">
        <label class="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-semibold"><input type="checkbox" name="insured" class="mr-2" /> Shipment Insured</label>
        <div class="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">AI conflict warnings: ${escapeHtml((ai.conflictWarnings || []).join(' | ') || 'None')}</div>
      </div>
      <div class="grid gap-5 lg:grid-cols-2">
        <div class="rounded-3xl bg-slate-50 p-5">
          <div class="text-sm font-semibold uppercase tracking-[0.12em] text-slate-500">Attachment Intelligence</div>
          <div class="mt-3 space-y-3">${(result.attachmentInsights || []).map((item) => `
            <div class="rounded-2xl bg-white p-4">
              <div class="font-semibold">${escapeHtml(item.originalName)}</div>
              <div class="mt-1 text-sm text-slate-500">${escapeHtml(item.category || 'file')}</div>
              ${item.extractedTextPreview ? `<div class="mt-2 text-sm text-slate-600">${escapeHtml(item.extractedTextPreview)}</div>` : ''}
              ${item.imageAnalysis ? `<div class="mt-2 text-sm text-slate-600">Package status: ${escapeHtml(item.imageAnalysis.packageStatus || 'General image evidence')}</div>` : ''}
            </div>
          `).join('') || '<div class="rounded-2xl bg-white p-4 text-sm text-slate-500">No attachment insights.</div>'}</div>
        </div>
        <div class="rounded-3xl bg-slate-50 p-5">
          <div class="text-sm font-semibold uppercase tracking-[0.12em] text-slate-500">AI Insights</div>
          <div class="mt-4 grid gap-4 md:grid-cols-2">
            <div class="rounded-2xl bg-white p-4">${sentimentBadge(ai.customerSentiment || 'neutral')}<div class="mt-3 text-sm text-slate-500">Customer Sentiment</div></div>
            <div class="rounded-2xl bg-white p-4">${priorityBadge(ai.priorityHint || ai.priority || 'Medium')}<div class="mt-3 text-sm text-slate-500">Priority Hint</div></div>
            <div class="rounded-2xl bg-white p-4">${languageBadge(result.sourceLanguage || ai.sourceLanguage || 'en')}<div class="mt-3 text-sm text-slate-500">Detected Source Language</div></div>
            <div class="rounded-2xl bg-white p-4">${claimBadge('claim_pending')}<div class="mt-3 text-sm text-slate-500">Recommended claim workflow</div></div>
          </div>
        </div>
      </div>
      <div class="workflow-action-grid">
        <button class="rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white">Save Draft</button>

      </div>
    </form>
  `;
}

function loginView() {
  layout(`
    <div class="grid gap-8 lg:grid-cols-[1.1fr,0.9fr]">
      <section class="rounded-[32px] border border-white/60 bg-white/90 p-8 shadow-glass">
        <div class="inline-flex rounded-full bg-brand-50 px-4 py-2 text-sm font-semibold text-brand-700">Incident Intake · SLA · Claim · Knowledge Base</div>
        <h2 class="mt-5 text-4xl font-extrabold leading-tight text-slate-900">DHL Incident Reporting System</h2>
        <p class="mt-4 max-w-2xl text-lg leading-8 text-slate-600">Unified platform for incident intake, SLA tracking, claim handling, knowledge management, automation visibility, and customer self-service.</p>
        <div class="mt-8 grid gap-4 md:grid-cols-2">
          ${mini('Incident Intake & AI Extraction', 'Unified intake', false)}
          ${mini('Workflow / SLA / Compliance', 'Live monitoring', false)}
          ${mini('Claim & Compensation', 'Decision support', false)}
          ${mini('Knowledge Base + Portal', 'Customer-facing', false)}
        </div>
        <div class="mt-8 grid gap-4 md:grid-cols-3">
          <div class="rounded-3xl bg-slate-50 p-5"><div class="font-semibold">Support Agent</div><div class="mt-2 text-sm text-slate-500">Create reports, upload evidence, review extracted fields, follow SLA and confirm resolution.</div></div>
          <div class="rounded-3xl bg-slate-50 p-5"><div class="font-semibold">Review Lead</div><div class="mt-2 text-sm text-slate-500">Handle the review queue, progress workflow, validate claims and manage escalations.</div></div>
          <div class="rounded-3xl bg-slate-50 p-5"><div class="font-semibold">Operations Manager</div><div class="mt-2 text-sm text-slate-500">Oversee teams, close special issues, review automation activity, analytics and policy rules.</div></div>
        </div>
      </section>

      <section class="rounded-[32px] border border-white/60 bg-white/90 p-8 shadow-glass">
        <div class="mb-6 flex items-center justify-between gap-3">
          <div>
            <h3 class="text-2xl font-bold text-slate-900">Login</h3>
            <p class="mt-1 text-sm text-slate-500">Use a seeded demo account or your own configured account.</p>
          </div>
          <button type="button" data-hash="#/portal" class="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-semibold">Customer Portal</button>
        </div>
        <form id="loginForm" class="space-y-5">
          ${rememberedLoginMarkup()}
          <div>
            <label class="mb-2 block text-sm font-semibold">Email</label>
            <input id="loginEmail" name="email" type="email" value="${escapeHtml(getLastLoginEmail())}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" required />
          </div>
          <div>
            <label class="mb-2 block text-sm font-semibold">Password</label>
            <input id="loginPassword" name="password" type="password" class="w-full rounded-2xl border border-slate-200 px-4 py-3" required />
          </div>
          <label class="flex items-center gap-2 text-sm text-slate-600"><input id="rememberPassword" type="checkbox" class="rounded border-slate-300" checked /> Remember password for recent login</label>
          <button class="w-full rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white">Login</button>
        </form>
        <div class="mt-8 rounded-3xl bg-slate-50 p-5">
          <div class="text-sm font-semibold uppercase tracking-[0.12em] text-slate-500">Seeded demo accounts</div>
          <div class="mt-4 space-y-3 text-sm text-slate-700">
            <div><strong>Support Agent</strong>: agent@dhl-demo.com</div>
            <div><strong>Review Lead</strong>: reviewer@dhl-demo.com</div>
            <div><strong>Operations Manager</strong>: manager@dhl-demo.com</div>
            <div><strong>Password</strong>: Password123!</div>
          </div>
        </div>
      </section>
    </div>
  `, 'DHL Incident Reporting System', true);

  document.getElementById('recentLoginSelect')?.addEventListener('change', (e) => {
    const selected = getRememberedLogins()[Number(e.target.value)];
    if (!selected) return;
    const emailEl = document.getElementById('loginEmail');
    const passEl = document.getElementById('loginPassword');
    if (emailEl) emailEl.value = selected.email || '';
    if (passEl) passEl.value = selected.password || '';
  });

  document.getElementById('loginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    const email = String(form.get('email') || '').trim();
    const password = String(form.get('password') || '');
    try {
      const response = await api.login({ email, password });
      setAuth(response.token, response.user);
      saveRememberedLogin(email, password, document.getElementById('rememberPassword')?.checked);
      location.hash = '#/dashboard';
      render();
    } catch (error) {
      alert(error.message || 'Login failed.');
    }
  });
}

async function dashboardView() {
  const stats = await api.getStats();
  state.stats = stats;

  const agentCards = `
    <div class="grid gap-4 md:grid-cols-4">
      ${mini('My Reports', stats.myUploaded, true, '#/viewer?queue=my-reports')}
      ${mini('Pending Confirmation', stats.awaitingConfirm, true, '#/viewer?queue=awaiting-confirm')}
      ${mini('Confirmed', stats.confirmedMine, true, '#/viewer?queue=confirmed-mine')}
      ${mini('Customer Uploads', stats.customerPending, true, '#/viewer?queue=customer-pending')}
    </div>
    ${panel('Recent Reports', `<div class="space-y-3">${(stats.recentMine || []).map(compactIncidentCard).join('') || '<div class="text-sm text-slate-500">No recent reports.</div>'}</div>`)}
  `;

  const reviewerCards = `
    <div class="grid gap-4 md:grid-cols-4">
      ${mini('All Reports', stats.total, true, '#/viewer')}
      ${mini('Pending Review', stats.draft, true, '#/viewer?queue=need-review')}
      ${mini('Special Issues', stats.specialIssue, true, '#/viewer?status=special_issue')}
      ${mini('Resolved', stats.published, true, '#/viewer?queue=published')}
    </div>
    <div class="grid gap-6 lg:grid-cols-2">
      ${panel('Top Incident Types', simpleBars(stats.topIncidentTypes || []))}
      ${panel('Source Channels', simpleBars(Object.entries(stats.bySourceChannel || {}).map(([label, count]) => ({ label, count }))))}
    </div>
  `;

  const managerCards = `
    <div class="grid gap-4 md:grid-cols-6">
      ${mini('Total Reports', stats.total, true, '#/viewer')}
      ${mini('SLA Overdue Rate', `${stats.overdueRate}%`, true, '#/viewer?slaState=overdue')}
      ${mini('Claim Pending', stats.claimPending, true, '#/viewer?claimStatus=claim_pending')}
      ${mini('Special Issues Awaiting Closure', stats.specialIssue, true, '#/viewer?status=special_issue')}
      ${mini('Avg Resolution Hours', stats.avgResolutionHours, false)}
      ${mini('Recent Updates', stats.recentUpdates, false)}
    </div>
    <div class="grid gap-6 xl:grid-cols-[1.15fr,0.85fr]">
      ${panel('Trend Chart', trendMarkup(stats.trend || []))}
      ${panel('Top Incident Types', simpleBars(stats.topIncidentTypes || []))}
      ${panel('Claim Status Distribution', simpleBars(Object.entries(stats.byClaimStatus || {}).map(([label, count]) => ({ label, count }))))}
      ${panel('Source Channel Distribution', simpleBars(Object.entries(stats.bySourceChannel || {}).map(([label, count]) => ({ label, count }))))}
    </div>
    ${panel('Department Workload Heatmap', workloadHeatmapMarkup(stats.workloadHeatmap || []))}
    ${panel('RPA Visibility', '<div class="grid gap-3 md:grid-cols-2"><a href="#/automation" class="rounded-2xl border border-brand-200 bg-brand-50 p-4 font-semibold text-brand-700">Open Automation Dashboard</a><div class="rounded-2xl bg-slate-50 p-4 text-sm text-slate-600">Monitor Drive ingestion, 14-day duplicate checks, status updates, screenshots, logs and summary email results.</div></div>')}
  `;

  const body = isManager() ? managerCards : isReviewer() ? reviewerCards : agentCards;
  layout(`
    ${sectionTitle('Dashboard', 'Role-based operational overview with SLA, claims and analytics.')}
    <div class="space-y-6 detail-shell">${body}</div>
  `);
}

function hasFolderFiles() {
  return getDraftFiles().some((file) => file.webkitRelativePath);
}

function batchDraftPreviewMarkup(batch = {}) {
  return `
    <div class="space-y-4">
      <div class="rounded-3xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">${escapeHtml(batch.warning || 'Batch-generated from folder upload. Please review carefully before saving.')}</div>
      ${(batch.drafts || []).map((draft, index) => `
        <div class="rounded-3xl border border-slate-200 bg-white p-5">
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div class="text-sm font-semibold text-slate-500">Batch Incident ${index + 1}</div>
              <div class="mt-2 text-xl font-bold text-slate-900">${escapeHtml(draft.aiDraft?.title || 'Untitled batch draft')}</div>
              <div class="mt-2 text-sm text-slate-500">${escapeHtml((draft.groupedFiles || []).join(', '))}</div>
            </div>
            <button type="button" class="saveSingleBatchDraftBtn rounded-2xl border border-slate-300 px-4 py-2 text-sm font-semibold" data-index="${index}">Save Draft</button>
          </div>
          <div class="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4 text-sm">
            <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Tracking</div><div class="mt-1 font-semibold">${escapeHtml(draft.aiDraft?.trackingNumber || '—')}</div></div>
            <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Order</div><div class="mt-1 font-semibold">${escapeHtml(draft.aiDraft?.orderNumber || '—')}</div></div>
            <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Customer</div><div class="mt-1 font-semibold">${escapeHtml(draft.aiDraft?.customerName || '—')}</div></div>
            <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Attachments</div><div class="mt-1 font-semibold">${escapeHtml(String((draft.attachments || []).length))}</div></div>
          </div>
          <div class="mt-4 rounded-2xl bg-slate-50 p-4 text-sm leading-6 text-slate-700 whitespace-pre-wrap">${escapeHtml(draft.aiDraft?.summary || '')}</div>
        </div>
      `).join('')}
      ${(batch.drafts || []).length ? '<button type="button" id="saveAllBatchDraftsBtn" class="rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white">Save All Drafts</button>' : ''}
    </div>
  `;
}

async function saveBatchDraftItem(item) {
  const payload = { ...item.aiDraft, duplicateHash: item.duplicateHash || '', attachments: item.attachments || [], conflictWarnings: item.aiDraft?.conflictWarnings || [] };
  return api.createIncident(payload);
}

function uploadView() {
  if (!canCreateReport()) {
    location.hash = '#/dashboard';
    return;
  }

  layout(`
    ${sectionTitle('New', 'Unified intake for pasted text, files, images and folder upload. Keep the page style, merge the upload actions into one entry.')}
    <div class="grid gap-6 xl:grid-cols-[1fr,1fr] detail-main-grid">
      <section class="rounded-[28px] border border-white/60 bg-white/90 p-6 shadow-glass">
        <form id="extractForm" class="space-y-5">
          <div>
            <label class="mb-2 block text-sm font-semibold">Paste Content</label>
            <textarea name="textInput" rows="10" class="w-full rounded-2xl border border-slate-200 px-4 py-3" placeholder="Paste customer email, chat logs, OCR result, or report text here."></textarea>
          </div>
          <div class="grid gap-4 md:grid-cols-2">
            <label class="rounded-3xl border border-dashed border-slate-300 p-5 text-center font-semibold text-slate-600">
              Attach Files
              <input id="draftFilesInput" type="file" multiple class="mt-3 block w-full text-sm" />
            </label>
            <label class="rounded-3xl border border-dashed border-slate-300 p-5 text-center font-semibold text-slate-600">
              Folder Upload (optional)
              <input id="draftFolderInput" type="file" webkitdirectory directory multiple class="mt-3 block w-full text-sm" />
            </label>
          </div>
          <div id="draftDropZone" class="rounded-3xl border border-dashed border-slate-300 p-8 text-center text-slate-500">Drag & Drop files here</div>
          <div id="draftFileList">${filesMarkup(getDraftFiles())}</div>
          <div class="flex flex-wrap gap-3">
            <button class="rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white">Extract Information</button>
    
          </div>
        </form>
      </section>

      <section class="rounded-[28px] border border-white/60 bg-white/90 p-6 shadow-glass">
        <div class="flex flex-wrap items-center justify-between gap-3"><h3 class="text-xl font-bold">AI Extraction Preview</h3><button type="button" id="autoCleanExtractionBtn" class="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-semibold">Auto Detect</button></div>
        <p class="mt-1 text-sm text-slate-500">Image OCR is cleaned before preview. For folder uploads, the system groups likely same-event files and generates multiple draft reports for review.</p>
        <div id="draftPreviewBody" class="mt-5">${state.batchDraftResults ? batchDraftPreviewMarkup(state.batchDraftResults) : state.draftResult ? draftPreviewFormMarkup(state.draftResult) : '<div class="rounded-3xl bg-slate-50 p-6 text-sm text-slate-500">No draft yet. Paste content or upload files, then click Extract Information. If you upload a folder, batch draft generation will be used automatically.</div>'}</div>
      </section>
    </div>
  `);

  document.getElementById('draftFilesInput')?.addEventListener('change', (e) => setDraftFiles(readFilesFromInput(e.target)));
  document.getElementById('draftFolderInput')?.addEventListener('change', (e) => setDraftFiles(readFilesFromInput(e.target)));
  bindDropZone('draftDropZone', setDraftFiles);

  document.getElementById('extractForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    const files = getDraftFiles();
    const relativePaths = [];
    files.forEach((file) => {
      form.append('files', file);
      relativePaths.push(file.webkitRelativePath || '');
    });
    form.append('relativePaths', JSON.stringify(relativePaths));
    const submitButton = e.target.querySelector('button[type="submit"], button:not([type])');
    const previewBody = document.getElementById('draftPreviewBody');
    try {
      state.batchDraftResults = null;
      state.draftResult = null;
      if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = 'Extracting...';
        submitButton.classList.add('opacity-70', 'cursor-not-allowed');
      }
      if (previewBody) {
        previewBody.innerHTML = '<div class="rounded-3xl border border-amber-200 bg-amber-50 p-6 text-sm font-semibold text-amber-800">AI is extracting and cleaning the image content. Please wait...</div>';
      }
      if (hasFolderFiles()) state.batchDraftResults = await api.draftsFromFolder(form);
      else state.draftResult = await api.draftFromUpload(form);
      uploadView();
    } catch (error) {
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = 'Extract Information';
        submitButton.classList.remove('opacity-70', 'cursor-not-allowed');
      }
      if (previewBody) {
        previewBody.innerHTML = '<div class="rounded-3xl bg-slate-50 p-6 text-sm text-slate-500">Extraction failed. Please check the file and try again.</div>';
      }
      alert(error.message || 'Failed to extract information.');
    }
  });

  document.getElementById('autoCleanExtractionBtn')?.addEventListener('click', () => {
    cleanDraftResultInPlace();
    uploadView();
  });

  document.getElementById('saveDraftForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    const payload = {
      title: form.get('title'),
      summary: form.get('summary'),
      description: form.get('description'),
      incidentType: form.get('incidentType'),
      priority: form.get('priority'),
      department: form.get('department'),
      trackingNumber: form.get('trackingNumber'),
      orderNumber: form.get('orderNumber'),
      customerName: form.get('customerName'),
      customerContact: form.get('customerContact'),
      sourceChannel: form.get('sourceChannel'),
      sourceLanguage: form.get('sourceLanguage'),
      addressFragment: form.get('addressFragment'),
      claimStatus: form.get('claimStatus'),
      shippingFee: Number(form.get('shippingFee') || 0),
      declaredValue: Number(form.get('declaredValue') || 0),
      insured: form.get('insured') === 'on',
      customerSentiment: form.get('customerSentiment'),
      priorityHint: form.get('priorityHint'),
      tags: String(form.get('tags') || '').split(',').map((item) => item.trim()).filter(Boolean),
      steps: String(form.get('steps') || '').split('\n').map((item) => item.trim()).filter(Boolean),
      duplicateHash: state.draftResult?.duplicateHash || '',
      attachments: state.draftResult?.attachments || [],
      conflictWarnings: state.draftResult?.aiDraft?.conflictWarnings || []
    };
    try {
      const created = await api.createIncident(payload);
      state.draftResult = null;
      state.batchDraftResults = null;
      state.droppedFiles = [];
      location.hash = `#/incident/${created.id}`;
      render();
    } catch (error) {
      alert(error.message || 'Failed to save draft.');
    }
  });

  document.querySelectorAll('.saveSingleBatchDraftBtn').forEach((button) => {
    button.addEventListener('click', async () => {
      const item = state.batchDraftResults?.drafts?.[Number(button.dataset.index)];
      if (!item) return;
      try { const created = await saveBatchDraftItem(item); alert(`Saved draft: ${created.title}`); } catch (error) { alert(error.message || 'Failed to save batch draft.'); }
    });
  });

  document.getElementById('saveAllBatchDraftsBtn')?.addEventListener('click', async () => {
    try {
      const drafts = state.batchDraftResults?.drafts || [];
      for (const item of drafts) await saveBatchDraftItem(item);
      alert('All batch drafts were created. Please review them because folder grouping may reduce accuracy.');
      state.batchDraftResults = null;
      state.droppedFiles = [];
      location.hash = '#/viewer';
      render();
    } catch (error) { alert(error.message || 'Failed to save all batch drafts.'); }
  });
}

function getHashQuery() {
  const queryString = location.hash.split('?')[1] || '';
  return new URLSearchParams(queryString);
}

async function viewerView() {
  const params = getHashQuery();
  const filters = {
    search: params.get('search') || '',
    status: params.get('status') || '',
    priority: params.get('priority') || '',
    department: params.get('department') || '',
    sourceChannel: params.get('sourceChannel') || '',
    claimStatus: params.get('claimStatus') || '',
    incidentType: params.get('incidentType') || '',
    slaState: params.get('slaState') || '',
    creator: params.get('creator') || '',
    dateFrom: params.get('dateFrom') || '',
    dateTo: params.get('dateTo') || '',
    queue: params.get('queue') || ''
  };
  const incidents = await api.getIncidents(filters);
  state.incidents = incidents;

  layout(`
    ${sectionTitle(filters.queue === 'customer-pending' ? 'Customer Uploads' : filters.queue === 'all-agent-visible' ? 'All Reports' : canViewAllReports() ? 'All Reports / Review Queue' : 'My Reports', 'Expanded filters and richer columns: tracking number, order number, source channel, claim status, and SLA risk.')}
    <section class="rounded-[28px] border border-white/60 bg-white/90 p-6 shadow-glass">
      <form id="viewerFiltersForm" class="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <input name="search" value="${escapeHtml(filters.search)}" class="rounded-2xl border border-slate-200 px-4 py-3" placeholder="Search title, customer, tracking, tags" />
        <select name="status" class="rounded-2xl border border-slate-200 px-4 py-3"><option value="">All Statuses</option>${selectOptions(['draft', 'reviewed', 'published', 'special_issue'], filters.status)}</select>
        <select name="priority" class="rounded-2xl border border-slate-200 px-4 py-3"><option value="">All Priorities</option>${selectOptions(PRIORITIES, filters.priority)}</select>
        <select name="department" class="rounded-2xl border border-slate-200 px-4 py-3"><option value="">All Departments</option>${selectOptions(DEPARTMENTS, filters.department)}</select>
        <select name="sourceChannel" class="rounded-2xl border border-slate-200 px-4 py-3"><option value="">All Channels</option>${selectOptions(SOURCE_CHANNELS, filters.sourceChannel)}</select>
        <select name="claimStatus" class="rounded-2xl border border-slate-200 px-4 py-3"><option value="">All Claim Statuses</option>${selectOptions(CLAIM_STATUSES, filters.claimStatus)}</select>
        <select name="incidentType" class="rounded-2xl border border-slate-200 px-4 py-3"><option value="">All Incident Types</option>${selectOptions(INCIDENT_TYPES, filters.incidentType)}</select>
        <select name="slaState" class="rounded-2xl border border-slate-200 px-4 py-3"><option value="">All SLA States</option><option value="atRisk" ${filters.slaState === 'atRisk' ? 'selected' : ''}>At Risk</option><option value="overdue" ${filters.slaState === 'overdue' ? 'selected' : ''}>Overdue</option><option value="normal" ${filters.slaState === 'normal' ? 'selected' : ''}>Normal</option></select>
        <input name="creator" value="${escapeHtml(filters.creator)}" class="rounded-2xl border border-slate-200 px-4 py-3" placeholder="Filter by creator / agent" />
        <label class="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-sm text-slate-500"><span>From</span><input name="dateFrom" type="date" value="${escapeHtml(filters.dateFrom)}" class="min-w-0 flex-1 bg-transparent text-slate-700 outline-none" /></label>
        <label class="flex items-center gap-2 rounded-2xl border border-slate-200 px-4 py-3 text-sm text-slate-500"><span>To</span><input name="dateTo" type="date" value="${escapeHtml(filters.dateTo)}" class="min-w-0 flex-1 bg-transparent text-slate-700 outline-none" /></label>
        <div class="flex flex-wrap gap-3 xl:col-span-4">
          <button class="rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white">Search</button>
          <button type="button" id="resetViewerFiltersBtn" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Reset Filters</button>
          ${isAgent() ? '<button type="button" id="exportSelectedBtn" class="rounded-2xl border border-slate-300 bg-white px-5 py-3 font-semibold text-slate-700">Export Reports</button>' : ''}
        </div>
      </form>

      <div class="mt-6 overflow-x-auto">
        <table class="viewer-table min-w-full text-sm">
          <thead>
            <tr class="border-b border-slate-100 text-left text-slate-500">
              ${isAgent() ? '<th class="px-3 py-3">Pick</th>' : ''}
              <th class="px-3 py-3">Report</th>
              <th class="px-3 py-3">Tracking / Order</th>
              <th class="px-3 py-3">Customer</th>
              <th class="px-3 py-3">Priority</th>
              <th class="px-3 py-3">Source</th>
              ${isAgent() && filters.queue === 'all-agent-visible' ? '<th class="px-3 py-3">Agent</th>' : ''}
              <th class="px-3 py-3">Claim</th>
              <th class="px-3 py-3">SLA</th>
              <th class="px-3 py-3">Updated</th>
              <th class="px-3 py-3">Action</th>
            </tr>
          </thead>
          <tbody>
            ${incidents.map((item) => `
              <tr class="border-b border-slate-100 ${isAgent() && item.createdBy?.id === state.user?.id ? 'bg-amber-50/70' : ''}">
                ${isAgent() ? `<td class="px-3 py-4"><input type="checkbox" class="viewerPick" value="${item.id}" /></td>` : ''}
                <td class="px-3 py-4">
                  <div class="flex flex-wrap gap-2">${badge(item.status)}${priorityBadge(item.priority)}</div>
                  <div class="mt-2 font-semibold text-slate-900">${escapeHtml(item.title)}</div>
                  <div class="mt-2 text-slate-500">${escapeHtml(item.incidentType)} · ${escapeHtml(item.department)}</div>
                </td>
                <td class="px-3 py-4 text-slate-600">${escapeHtml(item.trackingNumber || '—')}<br />${escapeHtml(item.orderNumber || '—')}</td>
                <td class="px-3 py-4 text-slate-600">${escapeHtml(item.customerName || '—')}<br />${escapeHtml(item.customerContact || '—')}</td>
                <td class="px-3 py-4">${priorityBadge(item.priority)}</td>
                <td class="px-3 py-4 text-slate-600">${escapeHtml(item.sourceChannel || '—')}<div class="mt-2">${rpaGeneratedBadge(item)}</div></td>
                ${isAgent() && filters.queue === 'all-agent-visible' ? `<td class="px-3 py-4 text-slate-600"><span class="${item.createdBy?.id === state.user?.id ? 'rounded-full bg-amber-100 px-3 py-1 font-semibold text-amber-800' : ''}">${escapeHtml(item.createdBy?.name || '—')}${item.createdBy?.id === state.user?.id ? ' · Mine' : ''}</span></td>` : ''}
                <td class="px-3 py-4">${claimBadge(item.claimStatus)}</td>
                <td class="px-3 py-4">${item.isOverdue ? '<span class="rounded-full bg-rose-100 px-3 py-1 text-xs font-semibold text-rose-700">Overdue</span>' : item.slaRiskLevel === 'at_risk' ? '<span class="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-700">At Risk</span>' : '<span class="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold text-emerald-700">Normal</span>'}</td>
                <td class="px-3 py-4 text-slate-600">${escapeHtml(formatDateTime(item.updatedAt))}</td>
                <td class="px-3 py-4"><button type="button" data-hash="#/incident/${item.id}" class="rounded-xl border border-slate-300 px-4 py-2 font-semibold">View</button></td>
              </tr>
            `).join('') || `<tr><td colspan="${isAgent() ? (filters.queue === 'all-agent-visible' ? 11 : 10) : 9}" class="px-3 py-8 text-center text-slate-500">No reports found.</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>
  `);

  document.getElementById('viewerFiltersForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    const query = new URLSearchParams();
    for (const [key, value] of form.entries()) {
      if (String(value).trim()) query.set(key, String(value));
    }
    if (filters.queue) query.set('queue', filters.queue);
    location.hash = query.toString() ? `#/viewer?${query.toString()}` : '#/viewer';
  });

  document.getElementById('resetViewerFiltersBtn')?.addEventListener('click', () => {
    location.hash = '#/viewer';
  });

  document.getElementById('exportSelectedBtn')?.addEventListener('click', () => {
    const selectedIds = Array.from(document.querySelectorAll('.viewerPick:checked')).map((item) => item.value);
    if (!selectedIds.length) { alert('Select at least one report to export.'); return; }
    const selectedReports = state.incidents.filter((item) => selectedIds.includes(item.id));
    const header = ['ID','Title','Status','Tracking','Order','Customer','Source','Priority','Claim','Updated'];
    const rows = selectedReports.map((item) => [item.id, item.title, item.status, item.trackingNumber || '', item.orderNumber || '', item.customerName || '', item.sourceChannel || '', item.priority || '', item.claimStatus || '', formatDateTime(item.updatedAt)]);
    const csv = [header, ...rows].map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `incident-reports-${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  });}

function caseInfoMarkup(incident) {
  return `
    <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      <div class="rounded-3xl bg-slate-50 p-5"><div class="text-sm text-slate-500">Tracking Number</div><div class="mt-2 text-lg font-bold">${escapeHtml(incident.trackingNumber || '—')}</div></div>
      <div class="rounded-3xl bg-slate-50 p-5"><div class="text-sm text-slate-500">Order Number</div><div class="mt-2 text-lg font-bold">${escapeHtml(incident.orderNumber || '—')}</div></div>
      <div class="rounded-3xl bg-slate-50 p-5"><div class="text-sm text-slate-500">Customer Name</div><div class="mt-2 text-lg font-bold">${escapeHtml(incident.customerName || '—')}</div></div>
      <div class="rounded-3xl bg-slate-50 p-5"><div class="text-sm text-slate-500">Customer Contact</div><div class="mt-2 text-lg font-bold">${escapeHtml(incident.customerContact || '—')}</div></div>
      <div class="rounded-3xl bg-slate-50 p-5"><div class="text-sm text-slate-500">Source Channel</div><div class="mt-2 text-lg font-bold">${escapeHtml(incident.sourceChannel || '—')}</div></div>
      <div class="rounded-3xl bg-slate-50 p-5"><div class="text-sm text-slate-500">Created By</div><div class="mt-2 text-lg font-bold">${escapeHtml(incident.createdBy?.name || '—')}</div><div class="mt-2">${rpaGeneratedBadge(incident)}</div></div>
      <div class="rounded-3xl bg-slate-50 p-5"><div class="text-sm text-slate-500">RPA Source File</div><div class="mt-2 text-lg font-bold">${escapeHtml(incident.sourceFile || incident.rpa?.sourceFile || '—')}</div></div>
      ${duplicateCheckMarkup(incident)}
      <div class="rounded-3xl bg-slate-50 p-5"><div class="text-sm text-slate-500">Address Fragment</div><div class="mt-2 text-lg font-bold">${escapeHtml(incident.addressFragment || '—')}</div></div>
    </div>
  `;
}

function aiInsightsMarkup(incident, assist) {
  return `
    <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-4 ai-insight-grid">
      <div class="rounded-3xl bg-slate-50 p-5">${sentimentBadge(incident.customerSentiment)}<div class="mt-3 text-sm text-slate-500">Customer Sentiment</div></div>
      <div class="rounded-3xl bg-slate-50 p-5">${priorityBadge(incident.priorityHint || incident.priority)}<div class="mt-3 text-sm text-slate-500">Priority Hint</div></div>
      <div class="rounded-3xl bg-slate-50 p-5"><div class="text-sm font-semibold ${incident.isOverdue ? 'text-rose-600' : incident.slaRiskLevel === 'at_risk' ? 'text-amber-600' : 'text-emerald-600'}">${incident.isOverdue ? 'Overdue' : incident.slaRiskLevel === 'at_risk' ? 'SLA At Risk' : 'SLA Normal'}</div><div class="mt-3 text-sm text-slate-500">Due ${escapeHtml(formatDateTime(incident.legalWarningAt || incident.slaDeadline))}</div></div>
      <div class="rounded-3xl bg-slate-50 p-5"><div class="text-sm font-semibold ${incident.legalDeadlineWarning ? 'text-amber-600' : 'text-slate-700'}">${incident.legalDeadlineWarning ? '7-day warning active' : '7-day timeline normal'}</div><div class="mt-3 text-sm text-slate-500">Similar knowledge items ${(assist?.relevantKnowledge || []).length}</div></div>
    </div>
  `;
}

function claimSectionMarkup(incident) {
  return `
    <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <div class="rounded-3xl bg-slate-50 p-5">${claimBadge(incident.claimStatus)}<div class="mt-3 text-sm text-slate-500">Claim Status</div></div>
      <div class="rounded-3xl bg-slate-50 p-5"><div class="text-sm text-slate-500">Suggested Compensation</div><div class="mt-2 text-2xl font-extrabold">${formatMoney(incident.claimAmountSuggested)}</div><div class="mt-1 text-sm text-slate-500">${escapeHtml(incident.compensationRuleRef || 'Manual review')}</div></div>
      <div class="rounded-3xl bg-slate-50 p-5"><div class="text-sm text-slate-500">Shipping Fee / Declared Value</div><div class="mt-2 text-lg font-bold">${formatMoney(incident.shippingFee)} / ${formatMoney(incident.declaredValue)}</div><div class="mt-1 text-sm text-slate-500">${incident.insured ? 'Insured' : 'Not insured'}</div></div>
      <div class="rounded-3xl bg-slate-50 p-5"><div class="text-sm text-slate-500">Claim Documents</div><div class="mt-2 text-lg font-bold">${escapeHtml(String((incident.attachments || []).length))}</div><div class="mt-1 text-sm text-slate-500">Damage photos, proof of value, POD, warehouse records</div></div>
    </div>
    ${incident.compensationExplanation ? `<div class="mt-4 rounded-3xl bg-slate-50 p-5 text-sm text-slate-600">${escapeHtml(incident.compensationExplanation)}</div>` : ''}
  `;
}

function attachmentsMarkup(incident) {
  return `
    <div class="space-y-3">${(incident.attachments || []).map((item) => `
      <div class="rounded-2xl border border-slate-200 bg-white p-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="font-semibold text-slate-900">${escapeHtml(item.originalName || item.filename)}</div>
            <div class="mt-1 text-sm text-slate-500">${escapeHtml(item.category || 'file')} · ${escapeHtml(item.mimeType || '')}</div>
          </div>
          ${item.url ? `<a href="${item.url}" target="_blank" class="rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold">Open</a>` : ''}
        </div>
        ${item.extractedTextPreview ? `<div class="mt-3 text-sm text-slate-600">${escapeHtml(item.extractedTextPreview)}</div>` : ''}
        ${item.imageAnalysis ? `<div class="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-4 text-sm text-slate-600"><div><strong>Address:</strong> ${escapeHtml(item.imageAnalysis.addressInfo || '—')}</div><div><strong>Status:</strong> ${escapeHtml(item.imageAnalysis.packageStatus || '—')}</div><div><strong>Visible damage:</strong> ${item.imageAnalysis.hasVisibleDamage ? 'Yes' : 'No'}</div><div><strong>Sign-off text:</strong> ${escapeHtml(item.imageAnalysis.signoffText || '—')}</div></div>` : ''}
      </div>
    `).join('') || '<div class="rounded-2xl bg-slate-50 p-4 text-sm text-slate-500">No attachments uploaded yet.</div>'}</div>
  `;
}

function editableIncidentForm(incident) {
  return `
    <form id="editIncidentForm" class="space-y-4">
      <div class="grid gap-4 md:grid-cols-2">
        <div><label class="mb-2 block text-sm font-semibold">Title</label><input name="title" value="${escapeHtml(incident.title)}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" /></div>
        <div><label class="mb-2 block text-sm font-semibold">Incident Type</label><select name="incidentType" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${selectOptions(INCIDENT_TYPES, incident.incidentType)}</select></div>
        <div><label class="mb-2 block text-sm font-semibold">Priority</label><select name="priority" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${selectOptions(PRIORITIES, incident.priority)}</select></div>
        <div><label class="mb-2 block text-sm font-semibold">Department</label><select name="department" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${selectOptions(DEPARTMENTS, incident.department)}</select></div>
        <div><label class="mb-2 block text-sm font-semibold">Tracking Number</label><input name="trackingNumber" value="${escapeHtml(incident.trackingNumber || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" /></div>
        <div><label class="mb-2 block text-sm font-semibold">Order Number</label><input name="orderNumber" value="${escapeHtml(incident.orderNumber || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" /></div>
        <div><label class="mb-2 block text-sm font-semibold">Customer Name</label><input name="customerName" value="${escapeHtml(incident.customerName || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" /></div>
        <div><label class="mb-2 block text-sm font-semibold">Customer Contact</label><input name="customerContact" value="${escapeHtml(incident.customerContact || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" /></div>
        <div><label class="mb-2 block text-sm font-semibold">Source Channel</label><select name="sourceChannel" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${selectOptions(SOURCE_CHANNELS, incident.sourceChannel)}</select></div>
        <div><label class="mb-2 block text-sm font-semibold">Address Fragment</label><input name="addressFragment" value="${escapeHtml(incident.addressFragment || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" /></div>
      </div>
      <div><label class="mb-2 block text-sm font-semibold">Summary</label><textarea name="summary" rows="3" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${escapeHtml(incident.summary)}</textarea></div>
      <div><label class="mb-2 block text-sm font-semibold">Description</label><textarea name="description" rows="8" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${escapeHtml(incident.description)}</textarea></div>
      <div><label class="mb-2 block text-sm font-semibold">Tags</label><input name="tags" value="${escapeHtml((incident.tags || []).join(', '))}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" /></div>
      <div><label class="mb-2 block text-sm font-semibold">Handling Steps</label><textarea name="steps" rows="5" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${escapeHtml(stepsToLines(incident.steps || []))}</textarea></div>
      <div class="grid gap-4 md:grid-cols-3">
        <div><label class="mb-2 block text-sm font-semibold">Shipping Fee</label><input type="number" step="0.01" name="shippingFee" value="${escapeHtml(String(incident.shippingFee || 0))}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" /></div>
        <div><label class="mb-2 block text-sm font-semibold">Declared Value</label><input type="number" step="0.01" name="declaredValue" value="${escapeHtml(String(incident.declaredValue || 0))}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" /></div>
        <label class="flex h-[50px] items-center px-1 text-sm font-semibold"><input type="checkbox" name="insured" class="mr-2 h-5 w-5" ${incident.insured ? 'checked' : ''} /> Shipment Insured</label>
      </div>
      <div class="flex flex-wrap gap-3">
        <button class="rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white">Save Changes</button>
        <button type="button" data-hash="#/viewer" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Back to List</button>
      </div>
    </form>
  `;
}

function checklistMarkup(incident) {
  return `
    <div class="space-y-3">${(incident.steps || []).map((step) => `
      <label class="flex items-start gap-3 rounded-2xl border border-slate-200 p-4 ${step.completed ? 'bg-emerald-50' : 'bg-white'}">
        <input type="checkbox" class="stepToggle mt-1" data-step-id="${step.id}" ${step.completed ? 'checked' : ''} ${canToggleSteps() ? '' : 'disabled'} />
        <div>
          <div class="font-semibold text-slate-900">${escapeHtml(step.text)}</div>
          <div class="mt-1 text-sm text-slate-500">${step.completedAt ? `Completed at ${escapeHtml(formatDateTime(step.completedAt))}` : 'Not completed yet'}</div>
        </div>
      </label>
    `).join('') || '<div class="rounded-2xl bg-slate-50 p-4 text-sm text-slate-500">No steps defined.</div>'}</div>
  `;
}

function notesMarkup(incident) {
  return `
    <div class="space-y-3">${(incident.handlingNotes || []).map((note) => `
      <div class="rounded-2xl border border-slate-200 bg-white p-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="font-semibold">${escapeHtml(note.author)}</div>
          <div class="text-xs text-slate-500">${escapeHtml(formatDateTime(note.createdAt))}</div>
        </div>
        <div class="mt-2 text-sm text-slate-600">${escapeHtml(note.note)}</div>
      </div>
    `).join('') || '<div class="rounded-2xl bg-slate-50 p-4 text-sm text-slate-500">No handling notes yet.</div>'}</div>
  `;
}

function historyMarkup(incident) {
  return `
    <div class="space-y-3">${(incident.history || []).slice().reverse().map((entry) => `
      <div class="rounded-2xl border border-slate-200 bg-white p-4">
        <div class="flex flex-wrap items-center justify-between gap-3"><div class="font-semibold">${escapeHtml(entry.action)}</div><div class="text-xs text-slate-500">${escapeHtml(formatDateTime(entry.timestamp))}</div></div>
        <div class="mt-2 text-sm text-slate-600">${escapeHtml(entry.notes || '')}</div>
        <div class="mt-2 text-xs text-slate-500">${escapeHtml(entry.actor || 'System')} · ${escapeHtml(String(entry.from || '—'))} → ${escapeHtml(String(entry.to || '—'))}</div>
      </div>
    `).join('') || '<div class="rounded-2xl bg-slate-50 p-4 text-sm text-slate-500">No history available.</div>'}</div>
  `;
}

function assistantMarkup(assist = {}, incident = {}) {
  const roleAssist = assist.roleAssist || {};
  const replyText = assist.customerReplyDraft || incident.summary || 'No suggestion available yet.';
  const channelMode = isAgent()
    ? 'Draft replies for email or WhatsApp. Copy the suggested response and send it through your active service channel after review.'
    : isManager()
      ? 'Manage guidance quality, service tone, and channel readiness for agents. External channel linking can be added later in admin settings.'
      : 'Review and refine agent-facing reply guidance before a case is closed or escalated.';
  return `
    <div class="assistant-fab-shell">
      <button type="button" id="assistantFabBtn" class="assistant-fab notranslate" translate="no" aria-label="Open AI Work Assistant">
        <span class="assistant-fab-icon">AI</span>
      </button>
      <div id="assistantDrawerOverlay" class="assistant-drawer-overlay hidden"></div>
      <aside id="assistantDrawer" class="assistant-drawer hidden" aria-hidden="true">
        <section class="ai-assistant-panel rounded-[32px] border border-white/70 bg-white/95 p-0 shadow-glass">
          <div class="ai-assistant-header ai-drawer-header">
            <div>
              <div class="text-[11px] font-bold uppercase tracking-[0.22em] text-slate-400">AI Work Assistant</div>
              <h3 class="mt-2 text-2xl font-bold text-slate-900">Case reply & guidance workspace</h3>
              <p class="mt-2 text-sm leading-6 text-slate-500">${escapeHtml(channelMode)}</p>
            </div>
            <button type="button" id="assistantDrawerCloseBtn" class="assistant-close-btn" aria-label="Close assistant">×</button>
          </div>

          <div class="assistant-tabs"><button type="button" class="assistant-tab active" data-assistant-tab="assistantPartActions">Actions & Q&A</button><button type="button" class="assistant-tab" data-assistant-tab="assistantPartKnowledge">Related Knowledge</button></div>

          <div class="assistant-quick-strip">
            <div class="assistant-quick-card">
              <div class="assistant-quick-label">Role Mode</div>
              <div class="assistant-quick-value">${escapeHtml(roleAssist.title || roleLabel(state.user?.role || 'agent'))}</div>
            </div>
            <div class="assistant-quick-card">
              <div class="assistant-quick-label">Recommended Action</div>
              <div class="assistant-quick-value">${escapeHtml(roleAssist.primaryAction || 'Review AI guidance')}</div>
            </div>
          </div>

          <div id="assistantPartActions" class="assistant-tab-panel ai-assistant-chat">
            <div class="assistant-bubble assistant-bubble-system">
              <div class="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-400">Suggested operations</div>
              <div class="mt-3 space-y-2">${(roleAssist.bullets || []).map((item) => `<div class="assistant-check-row"><span>•</span><span>${escapeHtml(item)}</span></div>`).join('') || '<div class="text-sm text-slate-500">No role-specific guidance yet.</div>'}</div>
            </div>

            <div class="assistant-support-card assistant-reply-card">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div class="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-400">Reply draft</div>
                  <div class="mt-1 text-sm text-slate-500">Editable response for customer communication.</div>
                </div>
                <button type="button" id="copyReplyDraftBtn" class="rounded-2xl border border-slate-300 px-4 py-2 text-sm font-semibold">Copy</button>
              </div>
              <textarea id="assistantReplyTextarea" class="assistant-reply-textarea" rows="9">${escapeHtml(replyText)}</textarea>
              <div class="assistant-channel-note">Email / WhatsApp sending can be handled after copying the reviewed reply.</div>
            </div>
          </div>

          <div id="assistantPartKnowledge" class="assistant-tab-panel ai-assistant-footer hidden">
            ${!isAgent() ? `<div class="assistant-support-card">
              <div class="text-sm font-semibold uppercase tracking-[0.12em] text-slate-500">Workflow support</div>
              <div class="mt-3 text-sm leading-6 text-slate-600">${escapeHtml(roleAssist.intro || 'Use the AI workspace to standardize decisions, case wording and knowledge reuse.')}</div>
            </div>` : ''}
            <div class="assistant-support-card">
              <div class="text-sm font-semibold uppercase tracking-[0.12em] text-slate-500">Relevant knowledge</div>
              <div class="mt-3 space-y-3">${(assist.relevantKnowledge || []).slice(0,3).map((item) => `
                <div class="rounded-2xl border border-slate-200 bg-white p-4">
                  <div class="flex flex-wrap items-center gap-2">${knowledgeKindBadge(item.kind)}${knowledgeStatusBadge(item.status)}</div>
                  <div class="mt-2 font-semibold text-slate-900">${escapeHtml(item.title)}</div>
                  <div class="mt-2 text-sm text-slate-600 line-clamp-3">${escapeHtml(item.answer)}</div>
                  <div class="mt-3 text-xs font-semibold text-slate-400">Reference only</div>
                </div>
              `).join('') || '<div class="rounded-2xl bg-white p-4 text-sm text-slate-500">No related knowledge items found.</div>'}</div>
            </div>
            <div class="assistant-support-card">
              <div class="text-sm font-semibold uppercase tracking-[0.12em] text-slate-500">Ask the assistant</div>
              <form id="assistantAskForm" class="mt-3 flex flex-wrap gap-3">
                <input name="question" class="flex-1 rounded-2xl border border-slate-200 px-4 py-3" placeholder="Ask about claim documents, response wording, or escalation." />
                <button class="rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white">Ask</button>
              </form>
              <div id="assistantAnswerBox" class="mt-4 rounded-2xl bg-white p-4 text-sm text-slate-600 whitespace-pre-wrap">${escapeHtml(state.askAnswer?.answer || 'No question asked yet.')}</div>
            </div>
          </div>
        </section>
      </aside>
    </div>
  `;
}



async function incidentDetailView(id) {
  const [incident, assist] = await Promise.all([
    api.getIncident(id),
    api.getKnowledgeAssist(id).catch(() => ({ relevantKnowledge: [], similarCases: [], customerReplyDraft: '' }))
  ]);
  state.currentIncident = incident;

  const evidencePanel = `
    ${panel('Facts & Evidence', caseInfoMarkup(incident), 'detail-panel')}
    ${panel('Compensation Calculator', claimSectionMarkup(incident), 'detail-panel')}
    ${panel('Attachments / Evidence Viewer', attachmentsMarkup(incident), 'detail-panel')}
    ${isAgent() && canUploadAttachment(incident) ? panel('Upload More Evidence', `
      <form id="uploadAttachmentForm" class="space-y-4">
        <input type="file" name="files" multiple class="block w-full text-sm" />
        <button class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Upload Attachment</button>
      </form>
    `, 'detail-panel') : ''}
  `;

  const draftPanel = canEditBody(incident)
    ? panel('Update Incident Draft', editableIncidentForm(incident), 'detail-panel')
    : panel('Case Description', `<div class="rounded-3xl bg-slate-50 p-5 text-sm leading-7 text-slate-700 whitespace-pre-wrap">${escapeHtml(incident.description)}</div>`, 'detail-panel');

  const handlingPanel = `
    ${panel('AI Risk Banner', aiInsightsMarkup(incident, assist), 'detail-panel')}
    ${panel('Handling Notes', `${notesMarkup(incident)}${canManageClaim() ? `
      <form id="handlingNoteForm" class="mt-4 flex flex-wrap gap-3">
        <input name="note" class="flex-1 rounded-2xl border border-slate-200 px-4 py-3" placeholder="Add review note, claim remark, or SLA follow-up." />
        <button class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Add Note</button>
      </form>
    ` : ''}`, 'detail-panel')}
    ${panel('Recent Timeline', historyMarkup(incident), 'detail-panel')}
  `;

  const claimUpdatePanel = canManageClaim() ? panel('Claim Update', `
    <form id="claimForm" class="space-y-4">
      <div id="claimApprovalNotice" class="hidden rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-semibold text-amber-800">Suggested compensation is above 100. This claim needs manager approval.</div>
      <div class="grid gap-4 md:grid-cols-2">
        <div><label class="mb-2 block text-sm font-semibold">Claim Status</label><select name="claimStatus" class="w-full rounded-2xl border border-slate-200 px-4 py-3"><option value="">No Claim Status</option>${selectOptions(CLAIM_STATUSES, incident.claimStatus)}</select></div>
        <label class="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-semibold"><input type="checkbox" name="insured" class="mr-2" ${incident.insured ? 'checked' : ''} /> Shipment Insured</label>
        <div><label class="mb-2 block text-sm font-semibold">Shipping Fee</label><input type="number" step="0.01" name="shippingFee" value="${escapeHtml(String(incident.shippingFee || 0))}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" /></div>
        <div><label class="mb-2 block text-sm font-semibold">Declared Value</label><input type="number" step="0.01" name="declaredValue" value="${escapeHtml(String(incident.declaredValue || 0))}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" /></div>
      </div>
      <button class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Save Claim Update</button>
    </form>
  `, 'detail-panel') : '';

  const actionPanel = panel('Execution Panel', `
    <div class="workflow-action-bar review-action-row">
      ${canEditBody(incident) && incident.status === 'reviewed' ? '<button type="button" id="agentConfirmResolvedBtn" class="rounded-2xl border border-emerald-300 bg-emerald-50 px-5 py-4 font-semibold text-emerald-700">Confirm Resolved</button>' : ''}
      ${isReviewer() && incident.status !== 'reviewed' ? '<button type="button" id="confirmResolutionBtn" class="rounded-2xl border border-emerald-300 bg-emerald-50 px-5 py-4 font-semibold text-emerald-700">Resolved</button>' : (isReviewer() && incident.status === 'reviewed' ? '<div class="rounded-2xl bg-emerald-50 px-5 py-4 font-semibold text-emerald-700">Resolved</div>' : '')}${isManager() ? '<button type="button" id="confirmResolutionBtn" class="rounded-2xl border border-emerald-300 bg-emerald-50 px-5 py-4 font-semibold text-emerald-700">Confirm Resolution</button>' : ''}
      ${isReviewer() && incident.status !== 'reviewed' ? '<button type="button" id="openEscalateModalBtn" class="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-4 font-semibold text-amber-700">Escalate to Manager</button>' : ''}
      ${isReviewer() && incident.status !== 'reviewed' ? '<button type="button" id="reviewUnresolvedBtn" class="rounded-2xl border border-slate-300 px-5 py-4 font-semibold">Unresolved</button>' : ''}
      ${canDeleteReport(incident) ? '<button type="button" id="deleteReportBtn" class="rounded-2xl border border-rose-300 bg-rose-50 px-5 py-4 font-semibold text-rose-700">Delete Report</button>' : ''}

    </div>
  `, 'detail-panel');

  const reviewThirdPanel = `
    ${draftPanel}
    ${panel('Smart Checklist', checklistMarkup(incident), 'detail-panel')}
    ${claimUpdatePanel}
    ${actionPanel}
  `;

  const agentWorkbench = `
    <section class="detail-combined-box rounded-[32px] border border-white/70 bg-white/95 p-6 shadow-glass">
      <div id="agentModule1" class="incident-module active space-y-5">
        ${handlingPanel}
        <div class="flex flex-wrap justify-end gap-3"><button type="button" data-hash="#/viewer" class="rounded-2xl border border-slate-300 px-6 py-3 font-semibold">Back to List</button><button type="button" id="agentNextModuleBtn" class="rounded-2xl bg-slate-900 px-6 py-3 font-semibold text-white">Next</button></div>
      </div>
      <div id="agentModule2" class="incident-module hidden space-y-5">
        <div class="flex flex-wrap justify-between gap-3"><button type="button" id="agentPrevModuleBtn" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Previous</button><button type="button" data-hash="#/viewer" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Back to List</button></div>
        ${evidencePanel}
        ${draftPanel}
        ${isAgent() && incident.sourceChannel === 'Customer Portal' && incident.createdBy?.id === 'portal' ? '<button type="button" id="agentAcceptPortalBtn" class="rounded-2xl border border-emerald-300 bg-emerald-50 px-6 py-3 font-semibold text-emerald-700">Add to My Reports</button>' : ''}

      </div>
    </section>
  `;

  const reviewWorkbench = `
    <section class="detail-combined-box rounded-[32px] border border-white/70 bg-white/95 p-6 shadow-glass">
      <div class="review-detail-layout">
        <aside class="review-detail-sidebar">
          <button type="button" class="review-tab active" data-review-tab="reviewPart1">Event</button>
          <button type="button" class="review-tab" data-review-tab="reviewPart2">Details</button>
          <button type="button" class="review-tab" data-review-tab="reviewPart3">Handling</button>
          <button type="button" data-hash="#/viewer" class="review-tab">Back to List</button>
        </aside>
        <div class="review-detail-content">
          <div id="reviewPart1" class="review-tab-panel space-y-5">${handlingPanel}</div>
          <div id="reviewPart2" class="review-tab-panel hidden space-y-5">${evidencePanel}</div>
          <div id="reviewPart3" class="review-tab-panel hidden space-y-5">${reviewThirdPanel}</div>
        </div>
      </div>
    </section>
  `;

  layout(`
    ${sectionTitle('Incident Detail', 'Case operations workspace with balanced layout, role actions, AI guidance and knowledge support.')}
    <div class="space-y-6">
      <section class="detail-hero rounded-[32px] border border-white/60 bg-white/95 p-7 shadow-glass">
        <div class="detail-hero-grid">
          <div>
            <div class="flex flex-wrap gap-2">${badge(incident.status)}${priorityBadge(incident.priority)}${claimBadge(incident.claimStatus)}${languageBadge(incident.sourceLanguage || incident.aiMeta?.language || 'en')}${rpaGeneratedBadge(incident)}</div>
            <h2 class="mt-4 text-3xl font-extrabold text-slate-900">${escapeHtml(incident.title)}</h2>
            <p class="mt-3 text-base leading-7 text-slate-600">${escapeHtml(incident.summary)}</p>
            <div class="mt-5 flex flex-wrap gap-2">${(incident.tags || []).map((tag) => `<span class="rounded-full bg-brand-50 px-3 py-1 text-sm font-semibold text-brand-700">${escapeHtml(tag)}</span>`).join('') || '<span class="text-sm text-slate-400">No tags</span>'}</div>
            ${isAgent() && incident.createdBy?.id === state.user?.id && incident.status === 'reviewed' ? '<div class="mt-5"><button type="button" id="agentConfirmResolvedTopBtn" class="rounded-2xl border border-emerald-300 bg-emerald-50 px-5 py-3 font-semibold text-emerald-700">Confirm Resolved</button></div>' : ''}
          </div>
          <div class="detail-hero-facts">
            <div class="detail-fact-card"><span>SLA Deadline</span><strong>${escapeHtml(formatDateTime(incident.slaDeadline))}</strong></div>
            <div class="detail-fact-card"><span>Created</span><strong>${escapeHtml(formatDateTime(incident.createdAt))}</strong></div>
            <div class="detail-fact-card"><span>Updated</span><strong>${escapeHtml(formatDateTime(incident.updatedAt))}</strong></div>
            <div class="detail-fact-card"><span>Overdue</span><strong>${incident.legalDeadlineWarning ? 'Yes' : 'No'}</strong></div>
          </div>
        </div>
      </section>
      ${isAgent() ? agentWorkbench : reviewWorkbench}
      <section class="grid gap-4 md:grid-cols-3">
        ${duplicateCheckMarkup(incident)}
        ${conflictWarningsMarkup(incident)}
        ${linkedKnowledgeMarkup(incident)}
      </section>
      ${isReviewer() ? `
        <div id="escalateModal" class="modal-overlay hidden">
          <div class="modal-card rounded-[32px] bg-white p-6 shadow-glass">
            <div class="flex items-start justify-between gap-4">
              <div>
                <div class="text-xs font-bold uppercase tracking-[0.18em] text-amber-600">Escalate to Manager</div>
                <h3 class="mt-2 text-2xl font-bold text-slate-900">Manager approval request</h3>
                <p class="mt-2 text-sm leading-6 text-slate-500">Upload optional extra evidence and add the required description before escalation.</p>
              </div>
              <button type="button" id="closeEscalateModalBtn" class="assistant-close-btn" aria-label="Close escalation modal">×</button>
            </div>
            <form id="escalateManagerForm" class="mt-5 space-y-4">
              <div>
                <label class="mb-2 block text-sm font-semibold">Upload More Evidence <span class="font-normal text-slate-400">(optional)</span></label>
                <input type="file" name="files" multiple class="block w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm" />
              </div>
              <div>
                <label class="mb-2 block text-sm font-semibold">Description <span class="text-rose-600">*</span></label>
                <textarea name="notes" rows="5" class="w-full rounded-2xl border border-slate-200 px-4 py-3" placeholder="State why this needs manager approval.">${escapeHtml(incident.specialIssueReason || '')}</textarea>
                <div id="escalateModalError" class="mt-2 hidden text-sm font-semibold text-rose-600">Please add a description before escalating.</div>
              </div>
              <div class="flex flex-wrap justify-end gap-3">
                <button type="button" id="cancelEscalateModalBtn" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Back</button>
                <button class="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-3 font-semibold text-amber-700">Confirm Escalation</button>
              </div>
            </form>
          </div>
        </div>
      ` : ''}
      ${assistantMarkup(assist, incident)}
    </div>
  `);


  document.getElementById('agentNextModuleBtn')?.addEventListener('click', () => {
    document.getElementById('agentModule1')?.classList.add('hidden');
    document.getElementById('agentModule2')?.classList.remove('hidden');
  });

  document.getElementById('agentPrevModuleBtn')?.addEventListener('click', () => {
    document.getElementById('agentModule2')?.classList.add('hidden');
    document.getElementById('agentModule1')?.classList.remove('hidden');
  });

  document.querySelectorAll('.review-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.review-tab').forEach((item) => item.classList.remove('active'));
      document.querySelectorAll('.review-tab-panel').forEach((panelEl) => panelEl.classList.add('hidden'));
      tab.classList.add('active');
      document.getElementById(tab.dataset.reviewTab)?.classList.remove('hidden');
    });
  });

  const openEscalateModal = () => {
    document.getElementById('escalateModal')?.classList.remove('hidden');
    document.body.classList.add('modal-open');
  };
  const closeEscalateModal = () => {
    document.getElementById('escalateModal')?.classList.add('hidden');
    document.body.classList.remove('modal-open');
  };
  document.getElementById('openEscalateModalBtn')?.addEventListener('click', openEscalateModal);
  document.getElementById('closeEscalateModalBtn')?.addEventListener('click', closeEscalateModal);
  document.getElementById('cancelEscalateModalBtn')?.addEventListener('click', closeEscalateModal);

  document.getElementById('editIncidentForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    try {
      await api.updateIncident(id, {
        title: form.get('title'),
        summary: form.get('summary'),
        description: form.get('description'),
        incidentType: form.get('incidentType'),
        priority: form.get('priority'),
        department: form.get('department'),
        trackingNumber: form.get('trackingNumber'),
        orderNumber: form.get('orderNumber'),
        customerName: form.get('customerName'),
        customerContact: form.get('customerContact'),
        sourceChannel: form.get('sourceChannel'),
        addressFragment: form.get('addressFragment'),
        tags: String(form.get('tags') || '').split(',').map((item) => item.trim()).filter(Boolean),
        steps: String(form.get('steps') || '').split('\n').map((item) => item.trim()).filter(Boolean),
        shippingFee: Number(form.get('shippingFee') || 0),
        declaredValue: Number(form.get('declaredValue') || 0),
        insured: form.get('insured') === 'on'
      });
      render();
    } catch (error) {
      alert(error.message || 'Failed to save changes.');
    }
  });

  document.getElementById('uploadAttachmentForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    try {
      await api.uploadAttachments(id, form);
      render();
    } catch (error) {
      alert(error.message || 'Failed to upload attachments.');
    }
  });

  document.querySelectorAll('.stepToggle').forEach((checkbox) => {
    checkbox.addEventListener('change', async () => {
      if (!canToggleSteps()) return;
      try {
        const updated = await api.toggleStep(id, checkbox.dataset.stepId, { completed: checkbox.checked });
        state.currentIncident = updated;
        const row = checkbox.closest('label');
        row?.classList.toggle('bg-emerald-50', checkbox.checked);
        row?.classList.toggle('bg-white', !checkbox.checked);
        const timeText = row?.querySelector('.mt-1.text-sm.text-slate-500');
        const changedStep = (updated.steps || []).find((step) => step.id === checkbox.dataset.stepId);
        if (timeText) timeText.textContent = changedStep?.completedAt ? `Completed at ${formatDateTime(changedStep.completedAt)}` : 'Not completed yet';
      } catch (error) {
        alert(error.message || 'Failed to update step.');
      }
    });
  });

  document.getElementById('claimForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    const shippingFee = Number(form.get('shippingFee') || 0);
    const declaredValue = Number(form.get('declaredValue') || 0);
    const insured = form.get('insured') === 'on';
    const estimatedCompensation = incident.incidentType === 'Damaged'
      ? (declaredValue || shippingFee * 2) * (insured ? 0.4 : 0.25)
      : incident.incidentType === 'Lost'
        ? (insured ? (declaredValue || shippingFee * 5) : Math.min(declaredValue || shippingFee * 3, shippingFee * 5 || declaredValue || 0))
        : Number(incident.claimAmountSuggested || 0);
    if (isReviewer() && estimatedCompensation > 100) {
      const notice = document.getElementById('claimApprovalNotice');
      notice?.classList.remove('hidden');
      openEscalateModal();
      return;
    }
    try {
      await api.updateClaim(id, {
        claimStatus: form.get('claimStatus'),
        insured,
        shippingFee,
        declaredValue
      });
      render();
    } catch (error) {
      alert(error.message || 'Failed to update claim.');
    }
  });

  document.getElementById('handlingNoteForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    try {
      await api.addIncidentNote(id, { note: form.get('note') });
      render();
    } catch (error) {
      alert(error.message || 'Failed to add note.');
    }
  });

  document.getElementById('agentAcceptPortalBtn')?.addEventListener('click', async () => {
    try {
      await api.updateStatus(id, { status: 'reviewed', notes: 'Customer portal report reviewed by agent.' });
      location.hash = '#/viewer?queue=my-reports';
      render();
    } catch (error) {
      alert(error.message || 'Failed to move report to my reports.');
    }
  });

  const confirmAgentResolved = async () => {
    try {
      await api.updateStatus(id, { status: 'published', notes: 'Confirmed by agent.' });
      location.hash = '#/viewer?queue=confirmed-mine';
      render();
    } catch (error) {
      alert(error.message || 'Failed to confirm resolved.');
    }
  };
  document.getElementById('agentConfirmResolvedBtn')?.addEventListener('click', confirmAgentResolved);
  document.getElementById('agentConfirmResolvedTopBtn')?.addEventListener('click', confirmAgentResolved);

  document.getElementById('reviewCompleteBtn')?.addEventListener('click', async () => {
    try {
      await api.updateStatus(id, { status: 'reviewed' });
      render();
    } catch (error) {
      alert(error.message || 'Failed to mark review complete.');
    }
  });

  document.getElementById('confirmResolutionBtn')?.addEventListener('click', async () => {
    try {
      await api.updateStatus(id, { status: 'reviewed', notes: isManager() ? 'Confirmed resolved by manager.' : 'Resolved by review.' });
      location.hash = '#/viewer';
      render();
    } catch (error) {
      alert(error.message || 'Failed to confirm resolution.');
    }
  });

  document.getElementById('reviewUnresolvedBtn')?.addEventListener('click', async () => {
    try {
      await api.updateStatus(id, { status: 'reviewed', notes: 'Marked unresolved by review.' });
      render();
    } catch (error) {
      alert(error.message || 'Failed to mark unresolved.');
    }
  });

  document.getElementById('toggleEscalateFormBtn')?.addEventListener('click', openEscalateModal);

  document.getElementById('escalateManagerForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    const notes = String(form.get('notes') || '').trim();
    const errorBox = document.getElementById('escalateModalError');
    if (!notes) {
      errorBox?.classList.remove('hidden');
      return;
    }
    errorBox?.classList.add('hidden');
    try {
      const files = form.getAll('files').filter((file) => file && file.size > 0);
      if (files.length) await api.uploadAttachments(id, form);
      await api.updateStatus(id, { status: 'special_issue', notes });
      closeEscalateModal();
      render();
    } catch (error) {
      alert(error.message || 'Failed to escalate the incident.');
    }
  });

  document.getElementById('managerReopenBtn')?.addEventListener('click', async () => {
    try {
      await api.updateStatus(id, { status: 'draft', notes: 'Reopened by manager.' });
      render();
    } catch (error) {
      alert(error.message || 'Failed to reopen incident.');
    }
  });

  document.getElementById('managerCloseSpecialBtn')?.addEventListener('click', async () => {
    try {
      await api.updateStatus(id, { status: 'published', notes: 'Special issue closed by manager.' });
      render();
    } catch (error) {
      alert(error.message || 'Failed to close special issue.');
    }
  });

  document.getElementById('deleteReportBtn')?.addEventListener('click', async () => {
    if (!confirm('Delete this special issue report?')) return;
    try {
      await api.deleteIncident(id);
      location.hash = '#/viewer';
      render();
    } catch (error) {
      alert(error.message || 'Failed to delete report.');
    }
  });

  const assistantDrawer = document.getElementById('assistantDrawer');
  const assistantOverlay = document.getElementById('assistantDrawerOverlay');
  const openAssistantDrawer = () => {
    assistantDrawer?.classList.remove('hidden');
    assistantOverlay?.classList.remove('hidden');
    document.body.classList.add('assistant-open');
  };
  const closeAssistantDrawer = () => {
    assistantDrawer?.classList.add('hidden');
    assistantOverlay?.classList.add('hidden');
    document.body.classList.remove('assistant-open');
  };
  document.getElementById('assistantFabBtn')?.addEventListener('click', openAssistantDrawer);
  document.getElementById('assistantFabInlineBtn')?.addEventListener('click', openAssistantDrawer);
  document.getElementById('assistantDrawerCloseBtn')?.addEventListener('click', closeAssistantDrawer);
  assistantOverlay?.addEventListener('click', closeAssistantDrawer);
  document.querySelectorAll('.assistant-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.assistant-tab').forEach((item) => item.classList.remove('active'));
      document.querySelectorAll('.assistant-tab-panel').forEach((panelEl) => panelEl.classList.add('hidden'));
      tab.classList.add('active');
      document.getElementById(tab.dataset.assistantTab)?.classList.remove('hidden');
    });
  });

  document.getElementById('copyReplyDraftBtn')?.addEventListener('click', () => copyText(document.getElementById('assistantReplyTextarea')?.value || assist.customerReplyDraft || ''));
  document.getElementById('copyReplyDraftBtnFooter')?.addEventListener('click', () => copyText(document.getElementById('assistantReplyTextarea')?.value || assist.customerReplyDraft || ''));
  document.getElementById('copyInlineReplyBtn')?.addEventListener('click', () => copyText(assist.customerReplyDraft || ''));
  document.getElementById('applyAiSuggestionsBtn')?.addEventListener('click', () => {
    const form = document.getElementById('editIncidentForm');
    if (!form) return;
    [['trackingNumber', incident.trackingNumber], ['orderNumber', incident.orderNumber], ['customerName', incident.customerName], ['customerContact', incident.customerContact], ['sourceChannel', incident.sourceChannel], ['addressFragment', incident.addressFragment], ['summary', incident.summary], ['description', incident.description]].forEach(([key, value]) => { const input = form.querySelector(`[name="${key}"]`); if (input) input.value = value || ''; });
    alert('AI suggestions were applied to the editable form. Please review before saving.');
  });
  document.getElementById('assistantAskForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    try {
      state.askAnswer = await api.askKnowledge({ incidentId: id, question: form.get('question') });
      document.getElementById('assistantAnswerBox').textContent = state.askAnswer.answer || 'No answer.';
    } catch (error) {
      alert(error.message || 'Failed to ask the assistant.');
    }
  });
  document.querySelectorAll('.copyKnowledgeBtn').forEach((button) => {
    button.addEventListener('click', () => copyText(decodeURIComponent(button.getAttribute('data-answer') || '')));
  });
}

async function usersView() {
  if (!canManageUsers()) {
    location.hash = '#/dashboard';
    return;
  }
  const params = getHashQuery();
  const role = params.get('role') || '';
  const users = await api.getUsers(role ? { role } : {});
  state.users = users;

  layout(`
    ${sectionTitle('User Management', 'Role assignment remains clear: Support Agent, Review Lead, Operations Manager, System Bot.')}
    <div class="grid gap-6 xl:grid-cols-[1.05fr,0.95fr]">
      <section class="rounded-[28px] border border-white/60 bg-white/90 p-6 shadow-glass">
        <form id="userFilterForm" class="flex flex-wrap gap-3">
          <select name="role" class="rounded-2xl border border-slate-200 px-4 py-3"><option value="">All Roles</option>${selectOptions(['agent', 'reviewer', 'manager', 'bot'], role)}</select>
          <button class="rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white">Filter</button>
          <button type="button" id="resetUserFilterBtn" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Reset</button>
        </form>
        <div class="mt-6 space-y-3">${users.map((user) => `
          <div class="rounded-2xl border border-slate-200 bg-white p-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div class="font-semibold text-slate-900">${escapeHtml(user.name)}</div>
                <div class="mt-1 text-sm text-slate-500">${escapeHtml(user.email)} · ${escapeHtml(roleLabel(user.role))} · ${user.active === false ? 'Inactive' : 'Active'}</div>
              </div>
              <button type="button" class="editUserBtn rounded-xl border border-slate-300 px-4 py-2 font-semibold" data-id="${user.id}">Edit</button>
            </div>
          </div>
        `).join('') || '<div class="text-sm text-slate-500">No users found.</div>'}</div>
      </section>

      <section class="rounded-[28px] border border-white/60 bg-white/90 p-6 shadow-glass">
        <h3 class="text-xl font-bold">${state.editingUser ? 'Edit User' : 'Add User'}</h3>
        <form id="userForm" class="mt-5 space-y-4">
          <div><label class="mb-2 block text-sm font-semibold">Name</label><input name="name" value="${escapeHtml(state.editingUser?.name || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" required /></div>
          <div><label class="mb-2 block text-sm font-semibold">Email</label><input name="email" type="email" value="${escapeHtml(state.editingUser?.email || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" required /></div>
          <div><label class="mb-2 block text-sm font-semibold">Role</label><select name="role" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${selectOptions(['agent', 'reviewer', 'manager', 'bot'], state.editingUser?.role || 'agent')}</select></div>
          <div><label class="mb-2 block text-sm font-semibold">Password ${state.editingUser ? '(optional reset)' : ''}</label><input name="password" type="text" class="w-full rounded-2xl border border-slate-200 px-4 py-3" ${state.editingUser ? '' : 'required'} /></div>
          ${state.editingUser ? `<label class="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" name="active" ${state.editingUser.active === false ? '' : 'checked'} /> Active</label>` : ''}
          <div class="flex flex-wrap gap-3">
            <button class="rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white">${state.editingUser ? 'Save Changes' : 'Add User'}</button>
            ${state.editingUser ? '<button type="button" id="deactivateUserBtn" class="rounded-2xl border border-rose-300 bg-rose-50 px-5 py-3 font-semibold text-rose-700">Deactivate User</button>' : ''}
            <button type="button" id="cancelUserEditBtn" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Cancel</button>
          </div>
        </form>
      </section>
    </div>
  `);

  document.getElementById('userFilterForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    const selected = String(form.get('role') || '').trim();
    location.hash = selected ? `#/users?role=${selected}` : '#/users';
  });
  document.getElementById('resetUserFilterBtn')?.addEventListener('click', () => { location.hash = '#/users'; });

  document.querySelectorAll('.editUserBtn').forEach((button) => {
    button.addEventListener('click', () => {
      state.editingUser = users.find((user) => user.id === button.dataset.id) || null;
      usersView();
    });
  });

  document.getElementById('userForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    const payload = {
      name: form.get('name'),
      email: form.get('email'),
      role: form.get('role')
    };
    if (String(form.get('password') || '').trim()) payload.password = form.get('password');
    if (state.editingUser) payload.active = form.get('active') === 'on';
    try {
      if (state.editingUser) {
        await api.updateUser(state.editingUser.id, payload);
      } else {
        await api.createUser(payload);
      }
      state.editingUser = null;
      render();
    } catch (error) {
      alert(error.message || 'Failed to save user.');
    }
  });

  document.getElementById('deactivateUserBtn')?.addEventListener('click', async () => {
    if (!state.editingUser) return;
    try {
      await api.updateUser(state.editingUser.id, { active: false });
      state.editingUser = null;
      render();
    } catch (error) {
      alert(error.message || 'Failed to deactivate user.');
    }
  });

  document.getElementById('cancelUserEditBtn')?.addEventListener('click', () => {
    state.editingUser = null;
    usersView();
  });
}

function automationStatusBadge(status = 'Success') {
  const isFailed = String(status).toLowerCase() === 'failed';
  return `<span class="rounded-full px-3 py-1 text-xs font-bold ${isFailed ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}">${escapeHtml(status || 'Success')}</span>`;
}

function rpaGeneratedBadge(incident) {
  return incident?.rpa?.generated || incident?.createdBy?.role === 'bot' || incident?.sourceChannel === 'RPA Import'
    ? '<span class="rounded-full bg-indigo-100 px-3 py-1 text-sm font-bold text-indigo-700">RPA GENERATED</span>'
    : '';
}

function rpaActivityEvidenceMarkup(activities = []) {
  if (!Array.isArray(activities) || !activities.length) return '';
  return `<div class="grid gap-3 md:grid-cols-2">${activities.map((item) => `
    <div class="rounded-2xl bg-slate-50 p-4 text-sm">
      <div class="font-bold text-slate-900">${escapeHtml(item.step || item.activity || 'UiPath Activity')}</div>
      <div class="mt-1 text-brand-700 font-semibold">${escapeHtml(item.activity || '')}</div>
      <div class="mt-2 text-slate-600">${escapeHtml(item.evidence || '')}</div>
    </div>
  `).join('')}</div>`;
}

function conflictWarningsMarkup(incident) {
  const warnings = incident?.conflictWarnings || incident?.aiMeta?.conflictWarnings || [];
  if (!Array.isArray(warnings) || !warnings.length) return '';
  return `<div class="rounded-3xl bg-amber-50 p-5 text-amber-900"><div class="text-sm font-semibold">Conflict / Outdated Information Alerts</div><div class="mt-3 space-y-2 text-sm">${warnings.map((w) => `<div class="rounded-2xl bg-white/70 p-3"><strong>${escapeHtml(w.type || w.level || 'alert')}</strong>: ${escapeHtml(w.message || w)}<div class="mt-1 text-xs text-amber-700">${escapeHtml(w.evidence || '')}</div></div>`).join('')}</div></div>`;
}

function linkedKnowledgeMarkup(incident) {
  const links = incident?.linkedKnowledge || incident?.aiMeta?.linkedKnowledge || [];
  if (!Array.isArray(links) || !links.length) return '';
  return `<div class="rounded-3xl bg-brand-50 p-5 text-brand-900"><div class="text-sm font-semibold">Linked Knowledge Base Evidence</div><div class="mt-3 grid gap-2 text-sm">${links.map((item) => `<a href="#/knowledge" class="rounded-2xl bg-white/80 p-3 font-semibold"><span>${escapeHtml(item.title || item.id)}</span><span class="ml-2 text-xs text-brand-600">${escapeHtml(item.kind || '')} · score ${escapeHtml(String(item.score || 0))}</span><div class="mt-1 text-xs text-slate-600">${escapeHtml(item.reason || '')}</div></a>`).join('')}</div></div>`;
}

function duplicateCheckMarkup(incident) {
  const check = incident?.duplicateCheck;
  if (!check && !(incident?.rpa?.generated || incident?.sourceChannel === 'RPA Import')) return '';
  const passed = !check || check.status === 'not_duplicate';
  return `<div class="rounded-3xl ${passed ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'} p-5"><div class="text-sm font-semibold">Duplicate Check</div><div class="mt-2 text-lg font-bold">${passed ? '✔ Not Duplicate' : '✖ Duplicate / Skipped'}</div><div class="mt-1 text-xs">${escapeHtml(check?.rule || '14-day hash check by RPA')}</div></div>`;
}

async function automationView() {
  if (!canSeeAutomation()) {
    location.hash = '#/dashboard';
    return;
  }
  const [logs, automationSettings] = await Promise.all([api.getAutomationLogs(), api.getAutomationSettings()]);
  const latest = logs[0] || null;
  const settings = automationSettings || {};
  const totalCreated = logs.reduce((sum, item) => sum + Number(item.created || 0), 0);
  const totalUpdated = logs.reduce((sum, item) => sum + Number(item.updated || 0), 0);
  const totalDuplicates = logs.reduce((sum, item) => sum + Number(item.duplicates || 0), 0);
  const totalFailed = logs.reduce((sum, item) => sum + Number(item.failed || 0), 0);

  layout(`
    ${sectionTitle('Automation Dashboard', 'Manager-only RPA visibility: trigger automation, monitor Google Drive ingestion, duplicate checks, screenshots, logs, and summary email evidence.')}
    <div class="space-y-6">
      <section class="rounded-[28px] border border-white/60 bg-white/90 p-6 shadow-glass">
        <div class="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 class="text-xl font-bold text-slate-900">Run RPA Now</h3>
            <p class="mt-1 text-sm text-slate-500">Triggers the web-visible RPA demo run and writes an auditable automation log.</p>
          </div>
          <div class="flex flex-wrap gap-3">
            <button id="runRpaNowBtn" class="rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white">Run RPA Now</button>
            <button id="runRpaFailureBtn" class="rounded-2xl border border-rose-300 bg-rose-50 px-5 py-3 font-semibold text-rose-700">Simulate Failure Screenshot</button>
            <button id="refreshAutomationBtn" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Refresh</button>
            <button id="downloadAutomationJsonBtn" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Download JSON</button>
            <button id="downloadAutomationCsvBtn" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Download CSV</button>
          </div>
        </div>
      </section>

      <section class="rounded-[28px] border border-white/60 bg-white/90 p-6 shadow-glass">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 class="text-xl font-bold text-slate-900">RPA Connection Settings</h3>
            <p class="mt-1 text-sm text-slate-500">Manager-only binding for the intake source, Google Drive folder, real mailbox, and summary email recipient used by RPA runs.</p>
          </div>
          <div class="rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">Current Admin Email: ${escapeHtml(settings.adminEmail || 'admin@dhl.com')}</div>
        </div>
        <form id="automationSettingsForm" class="mt-5 grid gap-4 md:grid-cols-3">
          <div>
            <label class="mb-2 block text-sm font-semibold">Source Type</label>
            <select name="sourceType" class="w-full rounded-2xl border border-slate-200 px-4 py-3">
              ${selectOptions(['Google Drive', 'Email Inbox', 'WhatsApp Export', 'Google Drive + Email'], settings.sourceType || 'Google Drive')}
            </select>
          </div>
          <div>
            <label class="mb-2 block text-sm font-semibold">Google Account Email</label>
            <input name="googleAccountEmail" type="email" value="${escapeHtml(settings.googleAccountEmail || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3 notranslate" translate="no" placeholder="rpa.drive@company.com" />
          </div>
          <div>
            <label class="mb-2 block text-sm font-semibold">Google Drive Folder Name</label>
            <input name="googleDriveFolderName" value="${escapeHtml(settings.googleDriveFolderName || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" placeholder="DHL Incident Intake" />
          </div>
          <div class="md:col-span-2">
            <label class="mb-2 block text-sm font-semibold">Google Drive Folder URL</label>
            <input name="googleDriveFolderUrl" value="${escapeHtml(settings.googleDriveFolderUrl || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3 notranslate" translate="no" placeholder="https://drive.google.com/drive/folders/..." />
          </div>
          <div>
            <label class="mb-2 block text-sm font-semibold">Folder ID</label>
            <input name="googleDriveFolderId" value="${escapeHtml(settings.googleDriveFolderId || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3 notranslate" translate="no" />
          </div>
          <div>
            <label class="mb-2 block text-sm font-semibold">Connected Intake Email</label>
            <input name="connectedEmail" type="email" value="${escapeHtml(settings.connectedEmail || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3 notranslate" translate="no" placeholder="incident.intake@company.com" />
          </div>
          <div>
            <label class="mb-2 block text-sm font-semibold">Summary Admin Email</label>
            <input name="adminEmail" type="email" value="${escapeHtml(settings.adminEmail || 'admin@dhl.com')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3 notranslate" translate="no" required />
          </div>
          <div>
            <label class="mb-2 block text-sm font-semibold">Drive Access Mode</label>
            <select name="driveAccessMode" class="w-full rounded-2xl border border-slate-200 px-4 py-3">
              ${selectOptions(['Google Drive API + UiPath Google Drive Scope', 'Google Drive Activity', 'Google Drive API', 'Synced Local Drive Folder'], settings.driveAccessMode || 'Google Drive API + UiPath Google Drive Scope')}
            </select>
          </div>
          <div>
            <label class="mb-2 block text-sm font-semibold">Excel / Drive Manifest Path</label>
            <input name="excelManifestPath" value="${escapeHtml(settings.excelManifestPath || 'InputDrive/intake-manifest.xlsx')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3 notranslate" translate="no" />
          </div>
          <div>
            <label class="mb-2 block text-sm font-semibold">Email Mode</label>
            <select name="emailMode" class="w-full rounded-2xl border border-slate-200 px-4 py-3">
              ${selectOptions(['Demo SMTP Record', 'Real SMTP Ready'], settings.emailMode || 'Demo SMTP Record')}
            </select>
          </div>
          <div>
            <label class="mb-2 block text-sm font-semibold">SMTP Host</label>
            <input name="smtpHost" value="${escapeHtml(settings.smtpHost || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3 notranslate" translate="no" placeholder="smtp.gmail.com" />
          </div>
          <div>
            <label class="mb-2 block text-sm font-semibold">SMTP Port</label>
            <input name="smtpPort" value="${escapeHtml(settings.smtpPort || '587')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3 notranslate" translate="no" />
          </div>
          <div>
            <label class="mb-2 block text-sm font-semibold">SMTP User</label>
            <input name="smtpUser" type="email" value="${escapeHtml(settings.smtpUser || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3 notranslate" translate="no" />
          </div>
          <label class="flex items-center gap-3 rounded-2xl bg-slate-50 px-4 py-3 text-sm font-semibold">
            <input name="smtpSecure" type="checkbox" ${settings.smtpSecure ? 'checked' : ''} /> Use SSL / secure SMTP
          </label>
          <div class="md:col-span-3 flex flex-wrap items-center gap-3">
            <button class="rounded-2xl bg-brand-600 px-5 py-3 font-semibold text-white" type="submit">Save RPA Binding</button>
            <span id="automationSettingsSaved" class="hidden rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">Saved. Future RPA runs will use these bindings.</span>
          </div>
        </form>
        <div class="mt-4 rounded-2xl bg-slate-50 p-4 text-sm text-slate-600">
          Last updated by <strong>${escapeHtml(settings.lastUpdatedBy || 'System')}</strong> · ${escapeHtml(formatDateTime(settings.lastUpdatedAt))}. Passwords are not stored in this demo package; use UiPath Orchestrator assets or environment variables for production secrets.
        </div>
      </section>

      <div class="grid gap-4 md:grid-cols-5">
        ${mini('Created', totalCreated, false)}
        ${mini('Updated', totalUpdated, false)}
        ${mini('Duplicate / Skipped', totalDuplicates, false)}
        ${mini('Failed', totalFailed, false)}
        ${mini('Last Status', latest ? (latest.status || 'Success') : 'No Runs', false)}
      </div>

      ${latest ? panel('Last Summary Email', `
        <div class="grid gap-4 md:grid-cols-5 text-sm">
          <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Sent To</div><div class="mt-1 font-bold">${escapeHtml(latest.summaryEmail?.to || 'admin@dhl.com')}</div></div>
          <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Created</div><div class="mt-1 font-bold">${escapeHtml(String(latest.summaryEmail?.created ?? latest.created ?? 0))}</div></div>
          <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Updated</div><div class="mt-1 font-bold">${escapeHtml(String(latest.summaryEmail?.updated ?? latest.updated ?? 0))}</div></div>
          <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Duplicate</div><div class="mt-1 font-bold">${escapeHtml(String(latest.summaryEmail?.duplicates ?? latest.duplicates ?? 0))}</div></div>
          <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Failed</div><div class="mt-1 font-bold">${escapeHtml(String(latest.summaryEmail?.failed ?? latest.failed ?? 0))}</div></div>
        </div>
        <div class="mt-4 rounded-2xl bg-emerald-50 p-4 text-sm font-semibold text-emerald-700">Summary Email: ${latest.summaryEmail?.sent === false ? 'Not Sent' : 'Sent'} · ${escapeHtml(formatDateTime(latest.summaryEmail?.sentAt || latest.runAt))}</div>
      `) : ''}

      ${panel('Current RPA Bindings', `
        <div class="grid gap-4 md:grid-cols-4 text-sm">
          <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Source</div><div class="mt-1 font-bold">${escapeHtml(settings.sourceType || 'Google Drive')}</div></div>
          <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Drive Folder</div><div class="mt-1 font-bold">${escapeHtml(settings.googleDriveFolderName || settings.googleDriveFolderId || 'Not set')}</div></div>
          <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Intake Email</div><div class="mt-1 font-bold notranslate" translate="no">${escapeHtml(settings.connectedEmail || 'Not set')}</div></div>
          <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Summary Email To</div><div class="mt-1 font-bold notranslate" translate="no">${escapeHtml(settings.adminEmail || 'admin@dhl.com')}</div></div>
        </div>
      `)}


      ${panel('Google Drive OAuth / Real API Connection', `
        <div class="grid gap-4 md:grid-cols-4 text-sm">
          <div class="rounded-2xl ${settings.googleOAuthConnected ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'} p-4"><div class="text-slate-500">OAuth Status</div><div class="mt-1 font-bold">${settings.googleOAuthConnected ? 'Connected' : (settings.googleOAuthConfigured ? 'Ready to Connect' : 'Env Not Configured')}</div></div>
          <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Google Account</div><div class="mt-1 font-bold notranslate" translate="no">${escapeHtml(settings.googleOAuthEmail || settings.googleAccountEmail || 'Not connected')}</div></div>
          <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Last Drive Sync</div><div class="mt-1 font-bold">${escapeHtml(formatDateTime(settings.googleLastSyncAt))}</div></div>
          <div class="rounded-2xl bg-slate-50 p-4"><div class="text-slate-500">Folder ID</div><div class="mt-1 font-bold notranslate" translate="no">${escapeHtml(settings.googleDriveFolderId || 'Not set')}</div></div>
        </div>
        <div class="mt-4 flex flex-wrap gap-3">
          <button id="connectGoogleDriveBtn" class="rounded-2xl bg-emerald-600 px-5 py-3 font-semibold text-white" type="button">Connect Google Drive OAuth</button>
          <button id="syncGoogleDriveBtn" class="rounded-2xl border border-emerald-300 bg-emerald-50 px-5 py-3 font-semibold text-emerald-700" type="button">Test Real Drive Sync</button>
        </div>
        <div class="mt-4 rounded-2xl bg-slate-50 p-4 text-sm text-slate-600">
          Real connection uses Google OAuth 2.0 + Drive API on the web backend, and the UiPath workflow mirrors this with Google Drive Scope / For Each File / Download File activities. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI in backend/.env first.
        </div>
        ${(settings.googleLastFiles || []).length ? `<div class="mt-4"><div class="mb-2 font-bold">Last Synced Real Drive Files</div><div class="space-y-2">${(settings.googleLastFiles || []).map((file) => `<div class="rounded-2xl border border-slate-200 bg-white p-3"><div class="font-semibold notranslate" translate="no">${escapeHtml(file.name || 'Untitled')}</div><div class="mt-1 text-xs text-slate-500 notranslate" translate="no">${escapeHtml(file.id || '')} · ${escapeHtml(file.mimeType || '')} · ${escapeHtml(formatDateTime(file.modifiedTime))}</div>${file.webViewLink ? `<a class="mt-2 inline-block text-sm font-semibold text-brand-700" href="${escapeHtml(file.webViewLink)}" target="_blank">Open in Google Drive</a>` : ''}</div>`).join('')}</div></div>` : '<div class="mt-4 text-sm text-slate-500">No live Drive files synced yet.</div>'}
      `)}

      ${panel('Automation Flow Summary', '<div class="grid gap-3 md:grid-cols-6 text-sm"><div class="rounded-2xl bg-slate-50 p-4 font-semibold">1. Drive / Email Ingest</div><div class="rounded-2xl bg-slate-50 p-4 font-semibold">2. 14-day Hash Check</div><div class="rounded-2xl bg-slate-50 p-4 font-semibold">3. Create Draft</div><div class="rounded-2xl bg-slate-50 p-4 font-semibold">4. Attach Files</div><div class="rounded-2xl bg-slate-50 p-4 font-semibold">5. Try/Catch + Screenshot</div><div class="rounded-2xl bg-slate-50 p-4 font-semibold">6. Summary Email</div></div>')}

      ${panel('UiPath Activity Evidence', rpaActivityEvidenceMarkup(latest?.rpaActivities || []))}

      ${panel('Execution Logs', `<div class="space-y-4">${logs.map((log) => `
        <div class="rounded-2xl border border-slate-200 bg-white p-5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div class="font-semibold">${escapeHtml(log.actor || 'System Bot')} · ${escapeHtml(log.source || 'Google Drive')}</div>
              <div class="mt-1 text-sm text-slate-500">${escapeHtml(formatDateTime(log.runAt))}</div>
            </div>
            ${automationStatusBadge(log.status || (Number(log.failed || 0) > 0 ? 'Failed' : 'Success'))}
          </div>
          <div class="mt-4 grid gap-3 md:grid-cols-4">
            <div class="rounded-2xl bg-slate-50 p-4 text-sm">Created: <strong>${escapeHtml(String(log.created || 0))}</strong></div>
            <div class="rounded-2xl bg-slate-50 p-4 text-sm">Updated: <strong>${escapeHtml(String(log.updated || 0))}</strong></div>
            <div class="rounded-2xl bg-slate-50 p-4 text-sm">Duplicates: <strong>${escapeHtml(String(log.duplicates || 0))}</strong></div>
            <div class="rounded-2xl bg-slate-50 p-4 text-sm">Failed: <strong>${escapeHtml(String(log.failed || 0))}</strong></div>
          </div>
          <div class="mt-4 rounded-2xl bg-slate-950 p-4 font-mono text-xs leading-6 text-slate-100">${(log.executionLines || log.details || []).map((item) => escapeHtml(item)).join('<br />') || '[INFO] No execution details'}</div>
          <div class="mt-4 text-sm text-slate-600">${(log.details || []).map((item) => `• ${escapeHtml(item)}`).join('<br />') || 'No details'}</div>
          ${log.rpaActivities?.length ? `<div class="mt-4"><div class="mb-2 text-sm font-bold text-slate-700">UiPath Activities Used</div>${rpaActivityEvidenceMarkup(log.rpaActivities)}</div>` : ''}
          <div class="mt-4 flex flex-wrap gap-3">
            ${log.logFileUrl ? `<a href="${escapeHtml(log.logFileUrl)}" target="_blank" class="rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold">Open Log File</a>` : ''}
            ${log.screenshotUrl ? `<a href="${escapeHtml(log.screenshotUrl)}" target="_blank" class="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">View Failure Screenshot</a>` : ''}
          </div>
        </div>
      `).join('') || '<div class="text-sm text-slate-500">No automation logs yet. Click Run RPA Now to create a visible demo run.</div>'}</div>`)}
    </div>
  `);

  document.getElementById('connectGoogleDriveBtn')?.addEventListener('click', async () => {
    try {
      const result = await api.getGoogleAuthUrl();
      window.open(result.url, '_blank', 'width=900,height=760');
      alert('Google OAuth page opened. After connecting, return here and click Refresh or Test Real Drive Sync.');
    } catch (error) {
      alert(error.message || 'Google OAuth is not configured. Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI in backend/.env.');
    }
  });
  document.getElementById('syncGoogleDriveBtn')?.addEventListener('click', async () => {
    try {
      await api.syncGoogleDrive({ folderId: settings.googleDriveFolderId || '' });
      await render();
    } catch (error) {
      alert(error.message || 'Failed to sync Google Drive. Check OAuth and folder permissions.');
    }
  });
  document.getElementById('refreshAutomationBtn')?.addEventListener('click', () => render());
  document.getElementById('automationSettingsForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    payload.smtpSecure = form.get('smtpSecure') === 'on';
    try {
      await api.updateAutomationSettings(payload);
      document.getElementById('automationSettingsSaved')?.classList.remove('hidden');
      await render();
    } catch (error) {
      alert(error.message || 'Failed to save RPA settings.');
    }
  });
  document.getElementById('runRpaNowBtn')?.addEventListener('click', async () => {
    try {
      await api.runAutomation({ source: settings.sourceType || 'Google Drive' });
      await render();
    } catch (error) {
      alert(error.message || 'Failed to run RPA.');
    }
  });
  document.getElementById('runRpaFailureBtn')?.addEventListener('click', async () => {
    try {
      await api.runAutomation({ source: settings.sourceType || 'Google Drive', simulateFailure: true, sourceFile: `failed-upload-${Date.now()}.png` });
      await render();
    } catch (error) {
      alert(error.message || 'Failed to run RPA failure simulation.');
    }
  });
  document.getElementById('downloadAutomationJsonBtn')?.addEventListener('click', () => downloadBlob(JSON.stringify(logs, null, 2), 'automation-logs.json', 'application/json'));
  document.getElementById('downloadAutomationCsvBtn')?.addEventListener('click', () => {
    const header = ['runAt', 'source', 'status', 'actor', 'created', 'updated', 'duplicates', 'failed'];
    const rows = logs.map((log) => header.map((key) => JSON.stringify(log[key] ?? '')).join(','));
    downloadBlob([header.join(','), ...rows].join('\n'), 'automation-logs.csv', 'text/csv;charset=utf-8');
  });
}

function knowledgeFormMarkup(item = null) {
  return `
    <div class="rounded-[28px] border border-white/60 bg-white/90 p-6 shadow-glass">
      <h3 class="text-xl font-bold">${item ? 'Edit Knowledge Item' : 'Add Knowledge Item'}</h3>
      <form id="knowledgeForm" class="mt-5 space-y-4">
        <div><label class="mb-2 block text-sm font-semibold">Title</label><input name="title" value="${escapeHtml(item?.title || '')}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" required /></div>
        <div><label class="mb-2 block text-sm font-semibold">Question / Scenario</label><textarea name="question" rows="3" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${escapeHtml(item?.question || '')}</textarea></div>
        <div><label class="mb-2 block text-sm font-semibold">Answer</label><textarea name="answer" rows="7" class="w-full rounded-2xl border border-slate-200 px-4 py-3" required>${escapeHtml(item?.answer || '')}</textarea></div>
        <div class="grid gap-4 md:grid-cols-3">
          <div><label class="mb-2 block text-sm font-semibold">Kind</label><select name="kind" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${selectOptions(KNOWLEDGE_KINDS, item?.kind || 'faq')}</select></div>
          <div><label class="mb-2 block text-sm font-semibold">Status</label><select name="status" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${selectOptions(KNOWLEDGE_STATUSES, item?.status || 'draft')}</select></div>
          <div><label class="mb-2 block text-sm font-semibold">Incident Type</label><select name="incidentType" class="w-full rounded-2xl border border-slate-200 px-4 py-3">${selectOptions(INCIDENT_TYPES, item?.incidentType || 'Other')}</select></div>
        </div>
        <div><label class="mb-2 block text-sm font-semibold">Keywords (comma separated)</label><input name="keywords" value="${escapeHtml((item?.keywords || []).join(', '))}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" /></div>
        <div><label class="mb-2 block text-sm font-semibold">Linked Incident IDs (comma separated)</label><input name="linkedIncidentIds" value="${escapeHtml((item?.linkedIncidentIds || []).join(', '))}" class="w-full rounded-2xl border border-slate-200 px-4 py-3" /></div>
        <div class="flex flex-wrap gap-3">
          <button class="rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white">${item ? 'Save Changes' : 'Publish Knowledge'}</button>
          <button type="button" id="cancelKnowledgeEditBtn" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Cancel</button>
        </div>
      </form>
    </div>
  `;
}

async function knowledgeView() {
  if (!canAccessKnowledge()) {
    location.hash = '#/login';
    return;
  }
  const params = getHashQuery();
  const query = params.get('q') || '';
  const kind = params.get('kind') || '';
  const status = params.get('status') || '';
  const incidentType = params.get('incidentType') || '';
  const items = await api.getKnowledge({ q: query, kind, status, incidentType });
  state.knowledgeItems = items;

  layout(`
    ${sectionTitle('Knowledge Base', 'Operational responses, templates and case knowledge arranged in a cleaner card workspace.')}
    <div class="knowledge-layout">
      <div class="knowledge-main-stack">
        <section class="rounded-[32px] border border-white/60 bg-white/95 p-6 shadow-glass">
          <form id="knowledgeFilterForm" class="knowledge-filter-grid">
            <input name="q" value="${escapeHtml(query)}" class="rounded-2xl border border-slate-200 px-4 py-3" placeholder="Search FAQ, answer, keyword" />
            <select name="kind" class="rounded-2xl border border-slate-200 px-4 py-3"><option value="">All Kinds</option>${selectOptions(KNOWLEDGE_KINDS, kind)}</select>
            <select name="status" class="rounded-2xl border border-slate-200 px-4 py-3"><option value="">All Statuses</option>${selectOptions(KNOWLEDGE_STATUSES, status)}</select>
            <select name="incidentType" class="rounded-2xl border border-slate-200 px-4 py-3"><option value="">All Incident Types</option>${selectOptions(INCIDENT_TYPES, incidentType)}</select>
            <div class="knowledge-filter-actions">
              <button class="rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white">Search</button>
              <button type="button" id="resetKnowledgeFilterBtn" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Reset Filters</button>
            </div>
          </form>
        </section>
        ${canManageKnowledge() ? knowledgeFormMarkup(state.editingKnowledge) : ``}

        <div class="knowledge-card-grid">${items.map((item) => `
          <article class="knowledge-card rounded-[30px] border border-white/60 bg-white/95 p-6 shadow-glass">
            <div class="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div class="flex flex-wrap gap-2">${knowledgeKindBadge(item.kind)}${knowledgeStatusBadge(item.status)}</div>
                <h3 class="mt-3 text-xl font-bold text-slate-900">${escapeHtml(item.title)}</h3>
                ${item.question ? `<p class="mt-2 text-sm leading-6 text-slate-500 line-clamp-3">${escapeHtml(item.question)}</p>` : ''}
              </div>
              <div class="text-xs text-slate-500">Updated ${escapeHtml(formatDateTime(item.updatedAt))}</div>
            </div>
            <div class="knowledge-answer mt-5 rounded-3xl bg-slate-50 p-5 text-sm leading-6 text-slate-700">${escapeHtml(item.answer)}</div>
            <div class="mt-4 flex flex-wrap gap-2">${(item.keywords || []).map((keyword) => `<span class="rounded-full bg-brand-50 px-3 py-1 text-sm font-semibold text-brand-700">${escapeHtml(keyword)}</span>`).join('') || '<span class="text-sm text-slate-400">No keywords</span>'}</div>
            <div class="mt-5 knowledge-action-row">
              <button type="button" class="copyKnowledgeReplyBtn rounded-2xl border border-slate-300 px-4 py-2 font-semibold" data-answer="${encodeURIComponent(item.answer || '')}">One-click Quote</button>
              ${(item.linkedIncidentIds || []).slice(0, 2).map((incidentId) => `<button type="button" class="rounded-2xl border border-slate-300 px-4 py-2 font-semibold" data-hash="#/incident/${incidentId}">Link to Incident</button>`).join('')}
              ${canManageKnowledge() ? `<button type="button" class="editKnowledgeBtn rounded-2xl border border-slate-300 px-4 py-2 font-semibold" data-id="${item.id}">Edit</button>` : ''}
              ${canManageKnowledge() && item.status !== 'published' ? `<button type="button" class="publishKnowledgeBtn rounded-2xl border border-emerald-300 bg-emerald-50 px-4 py-2 font-semibold text-emerald-700" data-id="${item.id}">Publish Knowledge</button>` : ''}
            </div>
          </article>
        `).join('') || '<div class="rounded-[28px] border border-white/60 bg-white/90 p-6 shadow-glass text-sm text-slate-500">No knowledge items found.</div>'}</div>
      </div>
    </div>
  `);

  document.getElementById('knowledgeFilterForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    const qs = new URLSearchParams();
    for (const [key, value] of form.entries()) {
      if (String(value).trim()) qs.set(key, String(value));
    }
    location.hash = qs.toString() ? `#/knowledge?${qs}` : '#/knowledge';
  });
  document.getElementById('resetKnowledgeFilterBtn')?.addEventListener('click', () => {
    location.hash = '#/knowledge';
  });
  document.querySelectorAll('.copyKnowledgeReplyBtn').forEach((button) => {
    button.addEventListener('click', () => copyText(decodeURIComponent(button.getAttribute('data-answer') || '')));
  });
  document.querySelectorAll('.editKnowledgeBtn').forEach((button) => {
    button.addEventListener('click', () => {
      state.editingKnowledge = state.knowledgeItems.find((item) => item.id === button.dataset.id) || null;
      knowledgeView();
    });
  });
  document.querySelectorAll('.publishKnowledgeBtn').forEach((button) => {
    button.addEventListener('click', async () => {
      try {
        await api.updateKnowledge(button.dataset.id, { status: 'published' });
        render();
      } catch (error) {
        alert(error.message || 'Failed to publish knowledge item.');
      }
    });
  });

  document.getElementById('knowledgeForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    const payload = {
      title: form.get('title'),
      question: form.get('question'),
      answer: form.get('answer'),
      kind: form.get('kind'),
      status: form.get('status'),
      incidentType: form.get('incidentType'),
      keywords: String(form.get('keywords') || '').split(',').map((item) => item.trim()).filter(Boolean),
      linkedIncidentIds: String(form.get('linkedIncidentIds') || '').split(',').map((item) => item.trim()).filter(Boolean)
    };
    try {
      if (state.editingKnowledge) {
        await api.updateKnowledge(state.editingKnowledge.id, payload);
      } else {
        await api.createKnowledge(payload);
      }
      state.editingKnowledge = null;
      render();
    } catch (error) {
      alert(error.message || 'Failed to save knowledge item.');
    }
  });
  document.getElementById('cancelKnowledgeEditBtn')?.addEventListener('click', () => {
    state.editingKnowledge = null;
    knowledgeView();
  });
}

function portalResultCard(item) {
  return `
    <div class="rounded-[28px] border border-white/60 bg-white/90 p-6 shadow-glass">
      <div class="flex flex-wrap gap-2">${badge(item.status)}${priorityBadge(item.priority)}${claimBadge(item.claimStatus)}</div>
      <h3 class="mt-4 text-2xl font-bold">${escapeHtml(item.title)}</h3>
      <p class="mt-2 text-sm text-slate-600">${escapeHtml(item.summary || '')}</p>
      <div class="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4 text-sm text-slate-600">
        <div><strong>Tracking</strong><br />${escapeHtml(item.trackingNumber || '—')}</div>
        <div><strong>Order</strong><br />${escapeHtml(item.orderNumber || '—')}</div>
        <div><strong>SLA Deadline</strong><br />${escapeHtml(formatDateTime(item.slaDeadline))}</div>
        <div><strong>Overdue</strong><br />${item.legalDeadlineWarning ? 'Yes' : 'No'}</div>
      </div>
      <form class="portalFeedbackForm mt-5 space-y-3" data-id="${item.id}">
        <div class="text-sm font-semibold text-slate-700">Satisfaction rating</div>
        <div class="flex flex-wrap gap-2">${[1, 2, 3, 4, 5].map((score) => `<label class="rounded-2xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold"><input type="radio" name="score" value="${score}" class="mr-2" ${item.portalFeedback?.score === score ? 'checked' : ''} />${score}</label>`).join('')}</div>
        <textarea name="comments" rows="3" class="w-full rounded-2xl border border-slate-200 px-4 py-3" placeholder="Optional feedback">${escapeHtml(item.portalFeedback?.comments || '')}</textarea>
        <button class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Submit Feedback</button>
      </form>
    </div>
  `;
}

function portalView() {
  layout(`
    ${sectionTitle('Customer Portal', 'Self-service tracking, incident submission, status viewing and satisfaction rating.')}
    <div class="grid gap-6 xl:grid-cols-[1fr,1fr]">
      <section class="rounded-[28px] border border-white/60 bg-white/90 p-6 shadow-glass">
        <h3 class="text-xl font-bold">Lookup Existing Incident</h3>
        <form id="portalLookupForm" class="mt-5 grid gap-4 md:grid-cols-2">
          <input name="trackingNumber" class="rounded-2xl border border-slate-200 px-4 py-3" placeholder="Tracking Number" />
          <input name="orderNumber" class="rounded-2xl border border-slate-200 px-4 py-3" placeholder="Order Number" />
          <div class="md:col-span-2 flex flex-wrap gap-3">
            <button class="rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white">Search</button>
            <button type="button" id="portalResetBtn" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Reset</button>
          </div>
        </form>
        <div id="portalSearchResults" class="mt-6 space-y-4">${state.portalResults.map(portalResultCard).join('') || '<div class="rounded-3xl bg-slate-50 p-6 text-sm text-slate-500">No portal query yet.</div>'}</div>
      </section>

      <section class="rounded-[28px] border border-white/60 bg-white/90 p-6 shadow-glass">
        <h3 class="text-xl font-bold">Submit New Incident</h3>
        <form id="portalCreateForm" class="mt-5 space-y-4">
          <div class="grid gap-4 md:grid-cols-2">
            <input name="customerName" class="rounded-2xl border border-slate-200 px-4 py-3" placeholder="Customer Name" />
            <input name="customerContact" class="rounded-2xl border border-slate-200 px-4 py-3" placeholder="Email / Phone / WhatsApp" />
            <input name="trackingNumber" class="rounded-2xl border border-slate-200 px-4 py-3" placeholder="Tracking Number" />
            <input name="orderNumber" class="rounded-2xl border border-slate-200 px-4 py-3" placeholder="Order Number" />
          </div>
          <input name="title" class="w-full rounded-2xl border border-slate-200 px-4 py-3" placeholder="Issue title" />
          <textarea name="description" rows="6" class="w-full rounded-2xl border border-slate-200 px-4 py-3" placeholder="Describe the delivery issue, claim request, or address problem."></textarea>
          <textarea name="textInput" rows="4" class="w-full rounded-2xl border border-slate-200 px-4 py-3" placeholder="Optional extra text: paste chat, email, or OCR result."></textarea>
          <div class="grid gap-4 md:grid-cols-3">
            <input type="number" step="0.01" name="shippingFee" class="rounded-2xl border border-slate-200 px-4 py-3" placeholder="Shipping Fee" />
            <input type="number" step="0.01" name="declaredValue" class="rounded-2xl border border-slate-200 px-4 py-3" placeholder="Declared Value" />
            <label class="rounded-2xl border border-slate-200 px-4 py-3 text-sm font-semibold"><input type="checkbox" name="insured" class="mr-2" /> Shipment Insured</label>
          </div>
          <label class="rounded-3xl border border-dashed border-slate-300 p-5 text-center font-semibold text-slate-600">
            Upload files / photos
            <input id="portalFilesInput" type="file" multiple class="mt-3 block w-full text-sm" />
            <div id="portalAnalyzeStatus" class="mt-3 hidden rounded-2xl border border-sky-200 bg-sky-50 p-3 text-sm font-semibold text-sky-700">Analyzing uploaded files, extracting text and auto-filling the form...</div>
          </label>
          <div id="portalDropZone" class="rounded-3xl border border-dashed border-slate-300 p-8 text-center text-slate-500">Drag & Drop evidence here</div>
          <div id="portalFileList">${filesMarkup(getPortalFiles())}</div>
          <div class="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">All uploaded text and image OCR will run through Auto Detect before the report is sent to the agent queue.</div>
          <div class="flex flex-wrap gap-3"><button type="button" id="portalAutoCleanBtn" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold">Auto Detect</button><button class="rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white">Submit Incident</button></div>
        </form>
      </section>
    </div>
  `, 'Customer Portal', true);

  document.getElementById('portalFilesInput')?.addEventListener('change', async (e) => {
    const files = readFilesFromInput(e.target);
    setPortalFiles(files);
    const statusBox = document.getElementById('portalAnalyzeStatus');
    const formEl = document.getElementById('portalCreateForm');
    if (!files.length || !formEl) return;
    if (statusBox) {
      statusBox.classList.remove('hidden');
      statusBox.textContent = 'Analyzing uploaded files, extracting text and auto-filling the form...';
    }
    const form = new FormData(formEl);
    files.forEach((file) => form.append('files', file));
    try {
      const result = await api.portalDraftFromUpload(form);
      const fields = result.fields || result.aiDraft || {};
      const setField = (name, value) => {
        const field = formEl.elements?.[name];
        if (field && value && !String(field.value || '').trim()) field.value = cleanAiExtractedText(String(value));
      };
      setField('title', fields.title || result.aiDraft?.title);
      setField('description', fields.description || result.aiDraft?.description || result.aiDraft?.summary);
      setField('textInput', fields.textInput || result.textPreview);
      setField('customerName', fields.customerName || result.aiDraft?.customerName);
      setField('customerContact', fields.customerContact || result.aiDraft?.customerContact);
      setField('trackingNumber', fields.trackingNumber || result.aiDraft?.trackingNumber);
      setField('orderNumber', fields.orderNumber || result.aiDraft?.orderNumber);
      if (statusBox) {
        statusBox.textContent = result.duplicateIncidentId
          ? `Auto Detect complete. Possible duplicate found: ${result.duplicateIncidentId}. Please review before submitting.`
          : 'Auto Detect complete. Key fields have been filled where possible.';
      }
    } catch (error) {
      if (statusBox) statusBox.textContent = error.message || 'Auto Detect failed. You can still submit the incident manually.';
    }
  });
  bindDropZone('portalDropZone', setPortalFiles);

  document.getElementById('portalLookupForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    try {
      state.portalResults = await api.portalLookup({
        trackingNumber: form.get('trackingNumber') || '',
        orderNumber: form.get('orderNumber') || ''
      });
      portalView();
    } catch (error) {
      alert(error.message || 'Failed to search portal status.');
    }
  });

  document.getElementById('portalResetBtn')?.addEventListener('click', () => {
    state.portalResults = [];
    portalView();
  });

  document.getElementById('portalAutoCleanBtn')?.addEventListener('click', () => {
    const formEl = document.getElementById('portalCreateForm');
    ['title', 'description', 'textInput', 'customerName', 'customerContact'].forEach((name) => {
      const field = formEl?.elements?.[name];
      if (field?.value) field.value = cleanAiExtractedText(field.value);
    });
  });

  document.getElementById('portalCreateForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    ['title', 'description', 'textInput', 'customerName', 'customerContact'].forEach((name) => {
      const field = e.target.elements?.[name];
      if (field?.value) field.value = cleanAiExtractedText(field.value);
    });
    const form = new FormData(e.target);
    getPortalFiles().forEach((file) => form.append('files', file));
    try {
      const created = await api.portalCreateIncident(form);
      alert(`Incident submitted and sent to the agent queue. Reference: ${created.id}`);
      state.portalResults = [created, ...state.portalResults];
      state.portalFiles = [];
      portalView();
    } catch (error) {
      alert(error.message || 'Failed to submit incident.');
    }
  });

  document.querySelectorAll('.portalFeedbackForm').forEach((formEl) => {
    formEl.addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = new FormData(formEl);
      try {
        const updated = await api.portalSubmitFeedback(formEl.dataset.id, {
          score: Number(form.get('score') || 0),
          comments: form.get('comments') || ''
        });
        state.portalResults = state.portalResults.map((item) => item.id === updated.id ? updated : item);
        alert('Thank you for your feedback.');
        portalView();
      } catch (error) {
        alert(error.message || 'Failed to submit feedback.');
      }
    });
  });
}


function bindReportsDropdown() {
  document.querySelectorAll('.nav-dropdown-btn').forEach((button) => {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const menu = button.closest('.nav-dropdown');
      document.querySelectorAll('.nav-dropdown.open').forEach((item) => {
        if (item !== menu) item.classList.remove('open');
      });
      menu?.classList.toggle('open');
    });
  });
  document.addEventListener('click', () => {
    document.querySelectorAll('.nav-dropdown.open').forEach((item) => item.classList.remove('open'));
  }, { once: true });
}

async function render() {
  ensureGoogleTranslateLoaded();
  loadStoredUser();
  const route = location.hash || '#/dashboard';
  const [path] = route.split('?');

  if (path === '#' && state.user) {
    location.hash = '#/dashboard';
    return;
  }

  if (!state.user && !['#/login', '#/portal', '#'].includes(path)) {
    loginView();
    return;
  }

  try {
    if (path === '#/login' || path === '#') loginView();
    else if (path === '#/dashboard') await dashboardView();
    else if (path === '#/upload') uploadView();
    else if (path === '#/viewer') await viewerView();
    else if (path.startsWith('#/incident/')) await incidentDetailView(path.split('/')[2]);
    else if (path === '#/users') await usersView();
    else if (path === '#/automation') await automationView();
    else if (path === '#/knowledge') await knowledgeView();
    else if (path === '#/portal') portalView();
    else if (state.user) await dashboardView();
    else loginView();
    bindReportsDropdown();
    maybePostRenderReload(route);
  } catch (error) {
    layout(`
      <section class="rounded-[28px] border border-white/60 bg-white/90 p-8 shadow-glass">
        <h2 class="text-2xl font-bold text-slate-900">Something went wrong</h2>
        <p class="mt-3 text-slate-600">${escapeHtml(error.message || 'Unknown error.')}</p>
        <div class="mt-6 flex flex-wrap gap-3">
          <button type="button" class="rounded-2xl bg-slate-900 px-5 py-3 font-semibold text-white" data-hash="#/dashboard">Back to Dashboard</button>
          <button type="button" class="rounded-2xl border border-slate-300 px-5 py-3 font-semibold" onclick="window.location.reload()">Reload</button>
        </div>
      </section>
    `, 'Error', !state.user);
  }
}

let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  setTimeout(() => {
    renderQueued = false;
    render();
  }, 0);
}

const appObserver = new MutationObserver(() => {
  if (getLanguage() !== 'en') scheduleLanguageSync();
});
appObserver.observe(app, { childList: true, subtree: true });
window.addEventListener('hashchange', () => {
  if (maybeReloadForTranslatedRoute(location.hash)) return;
  render();
  if (getLanguage() !== 'en') scheduleLanguageSync();
});
window.addEventListener('appLanguageChanged', () => {
  sessionStorage.removeItem(LANGUAGE_ROUTE_REFRESH_KEY);
  window.location.reload();
});
if (!maybeReloadForTranslatedRoute(location.hash)) render();
