// =======================================================================
// AUTHENTICATION, ROLE-BASED ACCESS CONTROL (RBAC) & USER LIMIT ENGINE
// =======================================================================
const AUTH_USERS_KEY = 'acaci_pay_users_v1';
const AUTH_SESSION_KEY = 'acaci_pay_session_v1';

function normalizeUserRecord(u, index = 0) {
  const role = u.role || (index === 0 ? 'Admin' : 'User');
  const isAdmin = role === 'Admin';
  return {
    name: u.name || 'Operator',
    email: (u.email || '').toLowerCase(),
    password: u.password || '',
    passkeyEnabled: Boolean(u.passkeyEnabled),
    role,
    status: u.status || 'Active',
    maxTransferLimit: u.maxTransferLimit !== undefined ? Number(u.maxTransferLimit) : (isAdmin ? 0 : 50000),
    dailyTransferLimit: u.dailyTransferLimit !== undefined ? Number(u.dailyTransferLimit) : (isAdmin ? 0 : 150000),
    canUpload: u.canUpload !== undefined ? Boolean(u.canUpload) : isAdmin,
    canApprove: u.canApprove !== undefined ? Boolean(u.canApprove) : isAdmin,
    createdAt: u.createdAt || getFormattedNow()
  };
}

function getRegisteredUsers() {
  try {
    const raw = localStorage.getItem(AUTH_USERS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((u, idx) => normalizeUserRecord(u, idx));
  } catch (err) {
    return [];
  }
}

function saveRegisteredUsers(users) {
  try {
    const normalized = users.map((u, idx) => normalizeUserRecord(u, idx));
    localStorage.setItem(AUTH_USERS_KEY, JSON.stringify(normalized));
    if (typeof state !== 'undefined' && state) {
      state.corporateUsers = normalized;
      saveState();
    }
  } catch (err) {
    // Ignore storage quota errors
  }
}

function getActiveSession() {
  try {
    const localSess = localStorage.getItem(AUTH_SESSION_KEY);
    if (localSess) return JSON.parse(localSess);
    const sess = sessionStorage.getItem(AUTH_SESSION_KEY);
    return sess ? JSON.parse(sess) : null;
  } catch (err) {
    return null;
  }
}

function getCurrentUserProfile() {
  const sess = getActiveSession();
  if (!sess || !sess.email) return null;
  const users = getRegisteredUsers();
  const found = users.find(u => u.email.toLowerCase() === sess.email.toLowerCase());
  if (found) return found;
  return normalizeUserRecord({
    name: sess.name,
    email: sess.email,
    role: sess.role || 'Admin'
  }, 0);
}

function isCurrentUserAdmin() {
  const profile = getCurrentUserProfile();
  return (profile?.role || 'Admin') === 'Admin';
}

function getVisibleTransactions() {
  const profile = getCurrentUserProfile();
  if (!profile || profile.role === 'Admin') {
    return state.transactions;
  }
  const userEmail = profile.email.toLowerCase();
  const userNameUpper = (profile.name || '').toUpperCase();
  return state.transactions.filter(t => {
    if (t.makerEmail && t.makerEmail.toLowerCase() === userEmail) return true;
    if (!t.makerEmail && (t.maker || '').toUpperCase() === userNameUpper) return true;
    return false;
  });
}

function getVisiblePendingApprovals() {
  const profile = getCurrentUserProfile();
  if (!profile || profile.role === 'Admin') {
    return state.pendingApprovals;
  }
  const userEmail = profile.email.toLowerCase();
  const userNameUpper = (profile.name || '').toUpperCase();
  return state.pendingApprovals.filter(t => {
    if (t.makerEmail && t.makerEmail.toLowerCase() === userEmail) return true;
    if (!t.makerEmail && (t.maker || '').toUpperCase() === userNameUpper) return true;
    return false;
  });
}

function checkUserTransferPolicy(amountKes) {
  const profile = getCurrentUserProfile();
  if (!profile) return { ok: true };
  if ((profile.status || 'Active') === 'Suspended') {
    return { ok: false, message: 'Your user profile is SUSPENDED by the Administrator.' };
  }

  const numericKes = Number(amountKes) || 0;
  const singleCap = Number(profile.maxTransferLimit) || 0;
  if (singleCap > 0 && numericKes > singleCap) {
    return {
      ok: false,
      message: `Transfer blocked: Amount (${formatCurrency(numericKes)}) exceeds your per-transfer limit of ${formatCurrency(singleCap)} set by Admin.`
    };
  }

  const dailyCap = Number(profile.dailyTransferLimit) || 0;
  if (dailyCap > 0) {
    const todayStr = getFormattedNow().slice(0, 10);
    const userEmail = profile.email.toLowerCase();
    const userNameUpper = (profile.name || '').toUpperCase();
    const usedToday = state.transactions
      .filter(t => {
        if (t.status === 'Rejected' || t.status === 'Cancelled by Maker' || t.type === 'Wallet Top-Up') return false;
        if (!(t.date || '').startsWith(todayStr)) return false;
        if (t.makerEmail) return t.makerEmail.toLowerCase() === userEmail;
        return (t.maker || '').toUpperCase() === userNameUpper;
      })
      .reduce((sum, t) => sum + convertToKes(t.amount || 0, t.currency || 'KES'), 0);

    if (usedToday + numericKes > dailyCap) {
      return {
        ok: false,
        message: `Daily limit exceeded: Used ${formatCurrency(usedToday)} today; adding ${formatCurrency(numericKes)} exceeds your ${formatCurrency(dailyCap)} daily limit.`
      };
    }
  }

  return { ok: true };
}

function setActiveSession(user, remember) {
  const normalized = normalizeUserRecord(user);
  const payload = JSON.stringify({
    name: normalized.name,
    email: normalized.email,
    role: normalized.role,
    signedInAt: Date.now()
  });
  try {
    if (remember) {
      localStorage.setItem(AUTH_SESSION_KEY, payload);
      sessionStorage.removeItem(AUTH_SESSION_KEY);
    } else {
      sessionStorage.setItem(AUTH_SESSION_KEY, payload);
      localStorage.removeItem(AUTH_SESSION_KEY);
    }
  } catch (err) {
    // Ignore storage errors
  }
}

function clearActiveSession() {
  try {
    localStorage.removeItem(AUTH_SESSION_KEY);
    sessionStorage.removeItem(AUTH_SESSION_KEY);
  } catch (err) {
    // Ignore storage errors
  }
}

function switchAuthView(view) {
  ['signin', 'signup', 'forgot'].forEach(v => {
    const el = document.getElementById(`auth-view-${v}`);
    if (el) el.classList.toggle('hidden', v !== view);
    const msg = document.getElementById(`auth-${v}-msg`);
    if (msg) msg.classList.add('hidden');
  });
}

function showAuthFeedback(view, message, isError = true) {
  const box = document.getElementById(`auth-${view}-msg`);
  if (!box) return;
  box.textContent = message;
  box.className = `text-xs font-semibold px-3 py-2 rounded ${
    isError
      ? 'bg-red-50 text-[#D90036] border border-red-200'
      : 'bg-blue-50 text-[#0052CC] border border-blue-200'
  }`;
  box.classList.remove('hidden');
}

function togglePasswordVisibility(inputId, btnId) {
  const input = document.getElementById(inputId);
  const btn = document.getElementById(btnId);
  if (!input || !btn) return;
  const isHidden = input.type === 'password';
  input.type = isHidden ? 'text' : 'password';
  btn.textContent = isHidden ? 'HIDE' : 'SHOW';
}

function handleTopCloseClick() {
  logoutUser();
}

// =======================================================================
// STATE & PERSISTENCE (ZERO PRE-POPULATED DEMO DATA)
// =======================================================================
const STORAGE_KEY = 'acaci_pay_state_v1';

const defaultState = {
  activeSection: 'Payments',
  activeWorkflow: null,
  corporateUsers: [],
  accounts: [],
  beneficiaries: [],
  pendingApprovals: [],
  transactions: [],
  standingInstructions: [],
  templates: [],
  billHistory: [],
  bankDetails: [],
  bulkRows: [],
  notifications: [],
  ledgerEntries: [],
  authOtpCode: null,
  preferences: {
    fontFamily: "'Cambria', Georgia, serif",
    theme: 'ocean'
  },
  fxRates: {
    KES: 1,
    USD: 129.50,
    EUR: 140.20,
    GBP: 164.80,
    updatedAt: 'Daily Treasury Rate'
  },
  darajaConfig: {
    environment: 'sandbox',
    consumerKey: '',
    consumerSecret: '',
    shortCode: '',
    passkey: '',
    initiatorName: '',
    callbackUrl: 'https://acacipay.co.ke/api/daraja/callback',
    lastToken: '',
    tokenExpiresAt: 0
  },
  darajaLogs: [],
  supportTickets: [],
  cardProfile: {
    holderName: '',
    cardNumber: '',
    expiry: '12/29',
    cvv: '',
    locked: false,
    spendingLimit: 0,
    linkedAccount: ''
  }
};

function createFreshCardProfile(holderName = 'ACACI OPERATOR') {
  const randDigits = () => String(Math.floor(1000 + Math.random() * 9000));
  const p1 = randDigits();
  const p2 = randDigits();
  const p3 = randDigits();
  const p4 = randDigits();
  const cvv = String(Math.floor(100 + Math.random() * 900));
  return {
    holderName: (holderName || 'ACACI OPERATOR').toUpperCase(),
    cardNumber: `${p1} ${p2} ${p3} ${p4}`,
    expiry: '12/29',
    cvv,
    locked: false,
    spendingLimit: 0,
    linkedAccount: ''
  };
}

let state = loadState();

function loadState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      const sessionName = getActiveSession()?.name || 'ACACI OPERATOR';
      const mergedCard = {
        ...createFreshCardProfile(sessionName),
        ...(parsed.cardProfile || {})
      };
      if (!mergedCard.cardNumber) {
        const generated = createFreshCardProfile(sessionName);
        mergedCard.cardNumber = generated.cardNumber;
        mergedCard.cvv = generated.cvv;
      }
      const localUsers = getRegisteredUsers();
      const syncedUsers = localUsers.length
        ? localUsers
        : (Array.isArray(parsed.corporateUsers) ? parsed.corporateUsers.map((u, i) => normalizeUserRecord(u, i)) : []);
      if (syncedUsers.length && !localUsers.length) {
        localStorage.setItem(AUTH_USERS_KEY, JSON.stringify(syncedUsers));
      }

      return {
        ...defaultState,
        ...parsed,
        corporateUsers: syncedUsers,
        accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
        beneficiaries: Array.isArray(parsed.beneficiaries) ? parsed.beneficiaries : [],
        pendingApprovals: Array.isArray(parsed.pendingApprovals) ? parsed.pendingApprovals : [],
        transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
        standingInstructions: Array.isArray(parsed.standingInstructions) ? parsed.standingInstructions : [],
        templates: Array.isArray(parsed.templates) ? parsed.templates : [],
        billHistory: Array.isArray(parsed.billHistory) ? parsed.billHistory : [],
        bankDetails: Array.isArray(parsed.bankDetails) ? parsed.bankDetails : [],
        bulkRows: Array.isArray(parsed.bulkRows) ? parsed.bulkRows : [],
        notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
        ledgerEntries: Array.isArray(parsed.ledgerEntries) ? parsed.ledgerEntries : [],
        authOtpCode: parsed.authOtpCode || null,
        preferences: {
          ...defaultState.preferences,
          ...(parsed.preferences || {})
        },
        fxRates: {
          ...defaultState.fxRates,
          ...(parsed.fxRates || {})
        },
        darajaConfig: {
          ...defaultState.darajaConfig,
          ...(parsed.darajaConfig || {})
        },
        darajaLogs: Array.isArray(parsed.darajaLogs) ? parsed.darajaLogs : [],
        supportTickets: Array.isArray(parsed.supportTickets) ? parsed.supportTickets : [],
        cardProfile: mergedCard
      };
    }
  } catch (e) {
    // Ignore storage errors
  }
  return {
    ...defaultState,
    corporateUsers: getRegisteredUsers(),
    cardProfile: createFreshCardProfile(getActiveSession()?.name || 'ACACI OPERATOR')
  };
}

function hasMeaningfulLiveData() {
  return Boolean(
    state.corporateUsers.length ||
    state.accounts.length ||
    state.beneficiaries.length ||
    state.pendingApprovals.length ||
    state.transactions.length ||
    state.standingInstructions.length ||
    state.templates.length ||
    state.billHistory.length ||
    state.bankDetails.length ||
    state.bulkRows.length ||
    state.ledgerEntries.length ||
    state.supportTickets.length ||
    (state.darajaLogs && state.darajaLogs.length) ||
    (state.darajaConfig && state.darajaConfig.consumerKey)
  );
}

function getLiveStateSnapshot() {
  return {
    corporateUsers: getRegisteredUsers(),
    accounts: state.accounts,
    beneficiaries: state.beneficiaries,
    pendingApprovals: state.pendingApprovals,
    transactions: state.transactions,
    standingInstructions: state.standingInstructions,
    templates: state.templates,
    billHistory: state.billHistory,
    bankDetails: state.bankDetails,
    bulkRows: state.bulkRows,
    notifications: state.notifications,
    ledgerEntries: state.ledgerEntries,
    authOtpCode: state.authOtpCode,
    preferences: state.preferences,
    fxRates: state.fxRates,
    darajaConfig: state.darajaConfig,
    darajaLogs: state.darajaLogs,
    supportTickets: state.supportTickets,
    cardProfile: state.cardProfile
  };
}

window.hasMeaningfulLiveData = hasMeaningfulLiveData;
window.getLiveStateSnapshot = getLiveStateSnapshot;

function saveState() {
  try {
    state.corporateUsers = getRegisteredUsers();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    // Ignore storage errors
  }
  if (window.acaciCloud && typeof window.acaciCloud.pushState === 'function') {
    window.acaciCloud.pushState(getLiveStateSnapshot());
  }
}

window.applyRemoteLiveState = applyRemoteLiveState;
function applyRemoteLiveState(remoteData) {
  if (!remoteData || typeof remoteData !== 'object') return;
  if (Array.isArray(remoteData.corporateUsers) && remoteData.corporateUsers.length) {
    const normalizedUsers = remoteData.corporateUsers.map((u, i) => normalizeUserRecord(u, i));
    localStorage.setItem(AUTH_USERS_KEY, JSON.stringify(normalizedUsers));
    state.corporateUsers = normalizedUsers;
  }
  state = {
    ...state,
    ...remoteData,
    corporateUsers: getRegisteredUsers(),
    accounts: Array.isArray(remoteData.accounts) ? remoteData.accounts : state.accounts,
    beneficiaries: Array.isArray(remoteData.beneficiaries) ? remoteData.beneficiaries : state.beneficiaries,
    pendingApprovals: Array.isArray(remoteData.pendingApprovals) ? remoteData.pendingApprovals : state.pendingApprovals,
    transactions: Array.isArray(remoteData.transactions) ? remoteData.transactions : state.transactions,
    standingInstructions: Array.isArray(remoteData.standingInstructions) ? remoteData.standingInstructions : state.standingInstructions,
    templates: Array.isArray(remoteData.templates) ? remoteData.templates : state.templates,
    billHistory: Array.isArray(remoteData.billHistory) ? remoteData.billHistory : state.billHistory,
    bankDetails: Array.isArray(remoteData.bankDetails) ? remoteData.bankDetails : state.bankDetails,
    bulkRows: Array.isArray(remoteData.bulkRows) ? remoteData.bulkRows : state.bulkRows,
    notifications: Array.isArray(remoteData.notifications) ? remoteData.notifications : state.notifications,
    ledgerEntries: Array.isArray(remoteData.ledgerEntries) ? remoteData.ledgerEntries : state.ledgerEntries,
    preferences: remoteData.preferences ? { ...state.preferences, ...remoteData.preferences } : state.preferences,
    fxRates: remoteData.fxRates ? { ...state.fxRates, ...remoteData.fxRates } : state.fxRates,
    supportTickets: Array.isArray(remoteData.supportTickets) ? remoteData.supportTickets : state.supportTickets,
    cardProfile: remoteData.cardProfile ? { ...state.cardProfile, ...remoteData.cardProfile } : state.cardProfile
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    // Ignore storage issues
  }
  applyUserPreferences();
  syncRoleUI();
  syncCounters();
  if (state.activeWorkflow) {
    openWorkflow(state.activeWorkflow);
  } else if (state.activeSection && state.activeSection !== 'Payments') {
    showSectionOverview(state.activeSection);
  }
}

// Cross-tab instant synchronization
window.addEventListener('storage', (e) => {
  if ((e.key === STORAGE_KEY || e.key === AUTH_USERS_KEY) && e.newValue) {
    try {
      if (e.key === STORAGE_KEY) {
        applyRemoteLiveState(JSON.parse(e.newValue));
      } else {
        syncRoleUI();
        syncCounters();
        if (state.activeWorkflow) openWorkflow(state.activeWorkflow);
      }
    } catch (err) {
      // Ignore malformed event
    }
  }
});

// =======================================================================
// UI HELPERS & NAVIGATION
// =======================================================================
function getFxRateToKes(currency = 'KES') {
  const code = (currency || 'KES').toUpperCase();
  const rates = state.fxRates || defaultState.fxRates;
  return Number(rates[code]) || 1;
}

function convertToKes(amount, currency = 'KES') {
  return (Number(amount) || 0) * getFxRateToKes(currency);
}

function convertCurrencyAmount(amount, fromCurrency = 'KES', toCurrency = 'KES') {
  const fromCode = (fromCurrency || 'KES').toUpperCase();
  const toCode = (toCurrency || 'KES').toUpperCase();
  const numeric = Number(amount) || 0;
  if (fromCode === toCode) return numeric;
  const inKes = numeric * getFxRateToKes(fromCode);
  return Number((inKes / getFxRateToKes(toCode)).toFixed(2));
}

function getTotalConsolidatedKesBalance() {
  return state.accounts.reduce((sum, a) => sum + convertToKes(a.balance, a.currency || 'KES'), 0);
}

function formatCurrency(amount, currency = 'KES') {
  const num = Number(amount) || 0;
  return `${currency} ${num.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function generateRef(prefix = 'AC') {
  const rand = Math.floor(100000 + Math.random() * 900000);
  return `${prefix}${Date.now().toString().slice(-4)}${rand}`;
}

function getFormattedNow() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  const borderColor = type === 'error' ? 'border-[#D90036]' : type === 'success' ? 'border-[#0052CC]' : 'border-gray-700';
  const badgeText = type === 'error' ? 'Error' : type === 'success' ? 'Success' : 'Info';
  const badgeColor = type === 'error' ? 'text-[#D90036]' : 'text-[#0052CC]';

  toast.className = `bg-white border-l-4 ${borderColor} border border-gray-300 shadow-lg px-4 py-3 text-xs text-gray-900 flex items-start justify-between gap-3 rounded`;
  toast.innerHTML = `
    <div>
      <div class="font-bold ${badgeColor} uppercase text-[10px] tracking-wider">${badgeText}</div>
      <div class="mt-0.5 font-medium">${message}</div>
    </div>
    <button onclick="this.parentElement.remove()" class="text-gray-400 hover:text-gray-700 font-bold cursor-pointer">×</button>
  `;
  container.appendChild(toast);
  setTimeout(() => {
    if (toast.parentElement) toast.remove();
  }, 4500);
}

function addNotification(text) {
  state.notifications.unshift({
    id: 'N' + Date.now() + Math.floor(Math.random() * 100),
    text,
    time: 'Just now',
    unread: true
  });
  syncCounters();
}

function syncRoleUI() {
  const profile = getCurrentUserProfile();
  const isAdmin = (profile?.role || 'Admin') === 'Admin';
  const users = getRegisteredUsers();

  const roleBadge = document.getElementById('header-user-role-badge');
  if (roleBadge) {
    roleBadge.textContent = isAdmin ? 'ADMIN' : 'USER';
    roleBadge.className = isAdmin
      ? 'mt-0.5 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.2 rounded bg-white text-[#0052CC] leading-tight'
      : 'mt-0.5 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.2 rounded bg-white/20 text-white leading-tight';
  }

  const dropRolePill = document.getElementById('dropdown-user-role-pill');
  if (dropRolePill) {
    dropRolePill.textContent = isAdmin ? 'ADMIN' : 'USER';
    dropRolePill.className = isAdmin
      ? 'text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-[#0052CC] text-white'
      : 'text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-gray-700 text-white';
  }

  const dropLimits = document.getElementById('dropdown-user-limits');
  const policyPill = document.getElementById('active-policy-pill');
  if (profile) {
    const singleCapStr = Number(profile.maxTransferLimit) > 0 ? formatCurrency(profile.maxTransferLimit) : 'Unlimited';
    const uploadStr = profile.canUpload ? 'Upload: YES' : 'Upload: NO';
    const approveStr = profile.canApprove ? 'Approve: YES' : 'Approve: NO';
    if (dropLimits) {
      dropLimits.textContent = isAdmin
        ? `Admin • Sees All • Limit: ${singleCapStr}`
        : `Limit: ${singleCapStr} • ${uploadStr} • ${approveStr}`;
    }
    if (policyPill) {
      policyPill.textContent = isAdmin
        ? `Role: ADMIN • Sees All`
        : `Role: USER • Cap: ${singleCapStr} • ${uploadStr} • ${approveStr}`;
    }
  }

  const hubScope = document.getElementById('hub-role-scope-badge');
  if (hubScope) {
    hubScope.textContent = isAdmin
      ? 'ADMIN VIEW: ALL ORG TRANSACTIONS'
      : 'USER VIEW: MY INITIATED ACTIVITY';
    hubScope.className = isAdmin
      ? 'text-[10px] font-bold px-2 py-0.5 rounded bg-gray-900 text-white'
      : 'text-[10px] font-bold px-2 py-0.5 rounded bg-[#EBF3FF] text-[#0052CC] border border-[#0052CC]/30';
  }

  const hubUploadTag = document.getElementById('hub-upload-tag');
  if (hubUploadTag && profile) {
    hubUploadTag.textContent = profile.canUpload ? 'CSV' : 'LOCKED';
    hubUploadTag.className = profile.canUpload
      ? 'text-[10px] text-gray-400 font-semibold'
      : 'text-[10px] text-[#D90036] font-bold';
  }

  // Toggle Admin-only navigation items
  ['sidebar-users-btn', 'ql-user-mgmt-btn', 'profile-user-mgmt-btn', 'hub-admin-users-item'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', !isAdmin);
  });

  const hubCountUsers = document.getElementById('hub-count-users');
  if (hubCountUsers) hubCountUsers.textContent = String(users.length);
  const profUsersCount = document.getElementById('profile-users-count');
  if (profUsersCount) profUsersCount.textContent = String(users.length);
}

function syncCounters() {
  syncRoleUI();
  const visiblePending = getVisiblePendingApprovals();
  const visibleTx = getVisibleTransactions();
  const pendingCount = visiblePending.length;
  const unreadCount = state.notifications.filter(n => n.unread).length;

  const walletAmtEl = document.getElementById('wallet-balance-amount');
  if (walletAmtEl) {
    if (!state.accounts.length) {
      walletAmtEl.innerHTML = `<span>No Active Wallets</span>`;
    } else {
      walletAmtEl.innerHTML = state.accounts.map(a => {
        const curr = (a.currency || 'KES').toUpperCase();
        return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-[#0052CC]/20 text-[11px] font-bold text-gray-900"><span class="text-[#0052CC]">${a.alias}:</span> ${formatCurrency(a.balance, curr)}</span>`;
      }).join('');
    }
  }

  const walletAcctEl = document.getElementById('wallet-account-count');
  if (walletAcctEl) walletAcctEl.textContent = `(${state.accounts.length} ${state.accounts.length === 1 ? 'Wallet' : 'Wallets'})`;

  const badge = document.getElementById('notif-badge');
  if (badge) badge.textContent = String(unreadCount);

  const qlBadge = document.getElementById('ql-pending-badge');
  if (qlBadge) qlBadge.textContent = String(pendingCount);

  const menuPill = document.getElementById('menu-pending-pill');
  if (menuPill) menuPill.textContent = String(pendingCount);

  const hubTopPending = document.getElementById('hub-top-pending-badge');
  if (hubTopPending) hubTopPending.textContent = String(pendingCount);

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  setText('hub-count-accounts', state.accounts.length);
  setText('hub-count-beneficiaries', state.beneficiaries.length);
  setText('hub-count-banks', state.bankDetails.length);
  setText('hub-count-bulk', state.bulkRows.length);
  setText('hub-count-ready', visibleTx.filter(t => t.status === 'Authorized & Settled' && !t.bankAck).length);
  setText('hub-count-si', state.standingInstructions.length);
  setText('hub-count-tpl', state.templates.length);
  setText('hub-count-tx', visibleTx.length);
  setText('hub-count-bills', state.billHistory.length);

  const profCount = document.getElementById('profile-pending-count');
  if (profCount) profCount.textContent = String(pendingCount);

  renderNotificationsList();
}

function renderNotificationsList() {
  const listEl = document.getElementById('notifications-list');
  if (!listEl) return;
  if (!state.notifications || !state.notifications.length) {
    listEl.innerHTML = `<div class="p-4 text-center text-gray-400">No new alerts or notifications.</div>`;
    return;
  }
  listEl.innerHTML = state.notifications.slice(0, 25).map(n => `
    <div class="px-3.5 py-2.5 ${n.unread ? 'bg-[#EBF3FF]/60 font-semibold' : 'bg-white'}">
      <div class="text-gray-800">${n.text}</div>
      <div class="text-[10px] text-gray-400 mt-0.5">${n.time || 'Just now'}</div>
    </div>
  `).join('');
}

function clearNotifications() {
  state.notifications = [];
  saveState();
  syncCounters();
  showToast('All notifications cleared.', 'info');
}

function closeAllDropdowns(exceptId = null) {
  ['quick-links-menu', 'accessibility-menu', 'notifications-menu', 'user-profile-menu'].forEach(id => {
    if (id !== exceptId) {
      const el = document.getElementById(id);
      if (el) el.classList.add('hidden');
    }
  });
}

function filterPaymentsHubCards(query) {
  const q = (query || '').trim().toLowerCase();
  document.querySelectorAll('#payments-mega-menu li[data-hub-item]').forEach(li => {
    const hay = (li.getAttribute('data-hub-item') || '').toLowerCase();
    li.classList.toggle('hidden', q.length > 0 && !hay.includes(q));
  });
}

function toggleDropdown(id) {
  const target = document.getElementById(id);
  const isHidden = target.classList.contains('hidden');
  closeAllDropdowns(id);
  if (isHidden) {
    target.classList.remove('hidden');
    if (id === 'notifications-menu') {
      state.notifications.forEach(n => (n.unread = false));
      saveState();
      syncCounters();
    }
  } else {
    target.classList.add('hidden');
  }
}

function toggleSearchBar() {
  const pop = document.getElementById('search-popover');
  closeAllDropdowns();
  pop.classList.toggle('hidden');
  if (!pop.classList.contains('hidden')) {
    const input = document.getElementById('menu-search-input');
    input.value = '';
    input.focus();
    filterMenuItems('');
  }
}

const ALL_MENU_ITEMS = [
  { name: 'Account Alias Name', group: 'Masters' },
  { name: 'Beneficiary', group: 'Masters' },
  { name: 'Beneficiary Upload', group: 'Masters' },
  { name: 'Bank Details', group: 'Masters' },
  { name: 'User & Limit Management', group: 'Masters (Admin)', adminOnly: true },
  { name: 'Dashboard', group: 'Authorization', workflow: 'Authorization Dashboard' },
  { name: 'Mobile Payment', group: 'Instant Payment' },
  { name: 'Own Account Transfer', group: 'Transactions' },
  { name: 'Single Payment Request', group: 'Transactions' },
  { name: 'Bulk Payment Request', group: 'Transactions' },
  { name: 'Cancel Payment Request', group: 'Transactions' },
  { name: 'Send to Bank', group: 'Transactions' },
  { name: 'SI Management', group: 'Transactions' },
  { name: 'Template Management', group: 'Transactions' },
  { name: 'Transaction Query', group: 'Process' },
  { name: 'Query Builder', group: 'Process' },
  { name: 'Bill Payment Request', group: 'Utility Payments' },
  { name: 'Bill Payment History', group: 'Utility Payments' },
  { name: 'Tax Payment Request', group: 'Utility Payments' },
  { name: 'Credit Card Payment', group: 'Utility Payments' }
];

function filterMenuItems(query) {
  const q = query.trim().toLowerCase();
  const list = document.getElementById('search-results-list');
  const isAdmin = isCurrentUserAdmin();
  const matches = ALL_MENU_ITEMS.filter(item =>
    (!item.adminOnly || isAdmin) &&
    (item.name.toLowerCase().includes(q) || item.group.toLowerCase().includes(q))
  );
  if (!matches.length) {
    list.innerHTML = `<div class="py-3 text-center text-gray-400">No matching payment menu item</div>`;
    return;
  }
  list.innerHTML = matches.map(item => {
    const wf = item.workflow || item.name;
    return `
      <button
        onclick="openWorkflow('${wf}'); document.getElementById('search-popover').classList.add('hidden');"
        class="w-full text-left py-2 px-2 hover:bg-[#EBF3FF] flex items-center justify-between cursor-pointer"
      >
        <span class="font-medium text-gray-800">${item.name}</span>
        <span class="text-[10px] text-gray-500">${item.group}</span>
      </button>
    `;
  }).join('');
}

function toggleAccessibility(mode, enabled) {
  const root = document.documentElement;
  if (mode === 'largeText') root.classList.toggle('a11y-large-text', enabled);
  if (mode === 'highContrast') root.classList.toggle('a11y-high-contrast', enabled);
  if (mode === 'underlineLinks') root.classList.toggle('a11y-links', enabled);
}

function resetAccessibility() {
  document.documentElement.classList.remove('a11y-large-text', 'a11y-high-contrast', 'a11y-links');
  ['a11y-large-text', 'a11y-high-contrast', 'a11y-underline'].forEach(id => {
    const cb = document.getElementById(id);
    if (cb) cb.checked = false;
  });
  showToast('Accessibility settings reset.', 'info');
}

function toggleMobileSidebar() {
  const sb = document.getElementById('left-sidebar');
  sb.classList.toggle('hidden');
}

function highlightSidebarButton(navName) {
  document.querySelectorAll('.sidebar-item').forEach(btn => {
    const isActive = btn.getAttribute('data-nav') === navName;
    btn.classList.toggle('active', isActive);
    btn.classList.toggle('bg-[#0052CC]', isActive);
    btn.classList.toggle('text-white', isActive);
    btn.classList.toggle('font-bold', isActive);
    btn.classList.toggle('text-gray-800', !isActive);
    btn.classList.toggle('font-medium', !isActive);

    const existingArrow = btn.querySelector('.nav-arrow');
    if (isActive && !existingArrow) {
      const span = document.createElement('span');
      span.className = 'nav-arrow w-5 h-5 rounded-full bg-white text-[#0052CC] flex items-center justify-center';
      span.innerHTML = `<svg class="w-3.5 h-3.5" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z" clip-rule="evenodd" /></svg>`;
      btn.appendChild(span);
    } else if (!isActive && existingArrow) {
      existingArrow.remove();
    }
  });
}

function selectSidebarSection(sectionName) {
  state.activeSection = sectionName;
  highlightSidebarButton(sectionName);

  if (sectionName === 'Payments') {
    returnToMegaMenu();
  } else {
    showSectionOverview(sectionName);
  }

  if (window.innerWidth < 768) {
    document.getElementById('left-sidebar').classList.add('hidden');
  }
}

function returnToMegaMenu() {
  state.activeWorkflow = null;
  state.activeSection = 'Payments';
  highlightSidebarButton('Payments');
  document.getElementById('workflow-workspace').classList.add('hidden');
  document.getElementById('payments-mega-menu').classList.remove('hidden');
  document.getElementById('breadcrumb-trail').textContent = state.activeSection;
}

function showSectionOverview(sectionName) {
  document.getElementById('payments-mega-menu').classList.add('hidden');
  document.getElementById('workflow-workspace').classList.remove('hidden');
  document.getElementById('workspace-title').textContent = `${sectionName} — ACACI PAY`;
  document.getElementById('workspace-meta').textContent = `Section: ${sectionName}`;
  document.getElementById('breadcrumb-trail').textContent = `${sectionName} / Overview`;

  const container = document.getElementById('workspace-content');
  if (sectionName === 'Dashboard') {
    container.innerHTML = renderDashboardView();
  } else if (sectionName === 'Setup') {
    container.innerHTML = renderSetupView();
  } else if (sectionName === 'Account Services') {
    container.innerHTML = renderAccountsView();
  } else if (sectionName === 'Reports') {
    container.innerHTML = renderReportsView();
  } else if (sectionName === 'Settings') {
    container.innerHTML = renderSettingsView();
  }
}

function renderDashboardView() {
  const totalBalance = getTotalConsolidatedKesBalance();
  const visibleTx = getVisibleTransactions();
  const visiblePending = getVisiblePendingApprovals();
  const settledTotal = visibleTx
    .filter(t => t.status === 'Authorized & Settled')
    .reduce((s, t) => s + convertToKes(t.amount || 0, t.currency || 'KES'), 0);
  const pendingTotal = visiblePending.reduce((s, t) => s + convertToKes(t.amount || 0, t.currency || 'KES'), 0);
  const activeAccts = state.accounts.filter(a => (a.status || 'Active') !== 'Frozen').length;
  const recentTx = visibleTx.slice(0, 6);
  const profile = getCurrentUserProfile();
  const isAdmin = (profile?.role || 'Admin') === 'Admin';

  return `
    <div class="space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="flex items-center gap-2">
            <h2 class="text-base sm:text-lg font-bold text-gray-900">Executive Treasury & Wallet Dashboard</h2>
            <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded ${isAdmin ? 'bg-[#0052CC] text-white' : 'bg-gray-200 text-gray-800'}">
              ${isAdmin ? 'ADMIN • ALL ORG VISIBILITY' : 'USER • PERSONAL ACTIVITY VIEW'}
            </span>
          </div>
          <p class="text-xs text-gray-500 mt-0.5">
            Welcome back, <strong>${(profile?.name || 'OPERATOR').toUpperCase()}</strong>
            ${!isAdmin ? ` • Transfer Cap: <strong>${Number(profile?.maxTransferLimit) > 0 ? formatCurrency(profile.maxTransferLimit) : 'Unlimited'}</strong> • Upload: <strong>${profile?.canUpload ? 'Allowed' : 'Restricted'}</strong> • Approve: <strong>${profile?.canApprove ? 'Allowed' : 'Restricted'}</strong>` : ' • Full Administrative Oversight across all corporate operators.'}
          </p>
        </div>
        <div class="flex flex-wrap gap-2">
          ${isAdmin ? `
            <button onclick="openWorkflow('User & Limit Management')" class="px-3.5 py-1.5 text-xs font-bold bg-gray-900 hover:bg-black text-white rounded cursor-pointer">
              Users & Limits (${getRegisteredUsers().length})
            </button>
          ` : ''}
          <button onclick="openWorkflow('Account Alias Name')" class="px-3.5 py-1.5 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white rounded cursor-pointer">
            + Deposit / Wallet
          </button>
          <button onclick="openWorkflow('Single Payment Request')" class="px-3.5 py-1.5 text-xs font-bold bg-white hover:bg-gray-100 border border-gray-300 text-gray-800 rounded cursor-pointer">
            New Payment
          </button>
        </div>
      </div>

      <!-- 4 KPI Summary Cards -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div class="p-4 bg-[#EBF3FF] border border-[#0052CC]/25 rounded">
          <div class="text-[11px] font-bold uppercase tracking-wider text-[#0052CC]">Active Wallets (${activeAccts})</div>
          <div class="mt-1.5 space-y-1">
            ${state.accounts.length ? state.accounts.map(a => {
              const curr = (a.currency || 'KES').toUpperCase();
              return `<div class="flex items-center justify-between text-xs font-bold text-gray-900"><span class="truncate pr-2 text-gray-700">${a.alias}</span><span class="text-[#0052CC] whitespace-nowrap">${formatCurrency(a.balance, curr)}</span></div>`;
            }).join('') : `<div class="text-sm font-bold text-gray-900">0 Wallets Opened</div>`}
          </div>
          <div class="text-[11px] text-gray-600 mt-1.5">Each wallet tracked in its own currency</div>
        </div>

        <div class="p-4 bg-gray-50 border border-gray-200 rounded">
          <div class="text-[11px] font-bold uppercase tracking-wider text-gray-500">${isAdmin ? 'All Settled Outflows' : 'My Settled Outflows'}</div>
          <div class="text-xl font-bold text-gray-900 mt-1.5">${formatCurrency(settledTotal)}</div>
          <div class="text-[11px] text-gray-600 mt-1">${visibleTx.filter(t => t.status === 'Authorized & Settled').length} completed transactions</div>
        </div>

        <div class="p-4 bg-gray-50 border border-gray-200 rounded">
          <div class="text-[11px] font-bold uppercase tracking-wider text-gray-500">${isAdmin ? 'All Pending Approvals' : 'My Pending Requests'}</div>
          <div class="text-xl font-bold text-[#0052CC] mt-1.5">${formatCurrency(pendingTotal)}</div>
          <div class="text-[11px] text-gray-600 mt-1 flex items-center justify-between">
            <span>${visiblePending.length} item(s) in queue</span>
            <button onclick="openWorkflow('Authorization Dashboard')" class="text-[#0052CC] font-bold hover:underline cursor-pointer">Review →</button>
          </div>
        </div>

        <div class="p-4 bg-gray-50 border border-gray-200 rounded">
          <div class="text-[11px] font-bold uppercase tracking-wider text-gray-500">Payees & Standing Orders</div>
          <div class="text-xl font-bold text-gray-900 mt-1.5">${state.beneficiaries.length} Payees</div>
          <div class="text-[11px] text-gray-600 mt-1">${state.standingInstructions.length} active standing instructions</div>
        </div>
      </div>

      <!-- Interactive Analytics Graphs Section -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-7 border border-gray-200 rounded bg-white p-4 flex flex-col justify-between">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-gray-100">
            <div>
              <h3 class="text-xs font-bold uppercase tracking-wider text-gray-800">Cash Flow Analytics (Inflows vs. Outflows)</h3>
              <p class="text-[11px] text-gray-500">Live ledger credits and settled payment outflows across recent activity</p>
            </div>
            <div class="flex items-center gap-3 text-[11px] font-bold">
              <span class="inline-flex items-center gap-1.5 text-[#0052CC]">
                <span class="w-2.5 h-2.5 rounded-sm bg-[#0052CC]"></span> Inflows / Credits
              </span>
              <span class="inline-flex items-center gap-1.5 text-[#0F172A]">
                <span class="w-2.5 h-2.5 rounded-sm bg-[#64748B]"></span> Settled Outflows
              </span>
            </div>
          </div>
          <div class="mt-3">
            ${renderDashboardCashFlowSvg()}
          </div>
        </div>

        <div class="lg:col-span-5 border border-gray-200 rounded bg-white p-4 flex flex-col justify-between">
          <div class="pb-3 border-b border-gray-100">
            <h3 class="text-xs font-bold uppercase tracking-wider text-gray-800">Payment Channel & Liquidity Mix</h3>
            <p class="text-[11px] text-gray-500">Distribution by payment rail or corporate account balance</p>
          </div>
          <div class="mt-3 flex-1 flex items-center justify-center">
            ${renderDashboardDonutSvg()}
          </div>
        </div>

        <div class="lg:col-span-12 border border-gray-200 rounded bg-white p-4">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-gray-100">
            <div>
              <h3 class="text-xs font-bold uppercase tracking-wider text-gray-800">Cumulative Treasury Balance Trajectory</h3>
              <p class="text-[11px] text-gray-500">Running net liquidity curve across chronological ledger postings</p>
            </div>
            <span class="text-xs font-bold text-[#0052CC]">Current Net Position: ${formatCurrency(totalBalance)}</span>
          </div>
          <div class="mt-3">
            ${renderDashboardLiquidityLineSvg()}
          </div>
        </div>
      </div>

      <!-- Account Balances + Recent Transactions Grid -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-5 border border-gray-200 rounded bg-white overflow-hidden">
          <div class="px-4 py-2.5 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
            <span class="text-xs font-bold uppercase tracking-wider text-gray-800">Corporate Accounts</span>
            <button onclick="openWorkflow('Account Alias Name')" class="text-[11px] font-bold text-[#0052CC] hover:underline cursor-pointer">Manage All</button>
          </div>
          <div class="divide-y divide-gray-200 text-xs">
            ${state.accounts.length ? state.accounts.map(a => {
              const curr = (a.currency || 'KES').toUpperCase();
              const kesEq = convertToKes(a.balance, curr);
              return `
              <div class="px-4 py-3 flex items-center justify-between gap-2 hover:bg-gray-50">
                <div>
                  <div class="font-bold text-gray-900">${a.alias}</div>
                  <div class="text-[11px] font-mono text-gray-500">${a.number} • ${curr} • ${a.status || 'Active'}</div>
                </div>
                <div class="text-right whitespace-nowrap">
                  <div class="font-bold text-[#0052CC]">${formatCurrency(a.balance, curr)}</div>
                  ${curr !== 'KES' ? `<div class="text-[10px] font-semibold text-gray-500">≈ ${formatCurrency(kesEq, 'KES')} @ ${getFxRateToKes(curr).toFixed(2)}</div>` : ''}
                </div>
              </div>
            `;
            }).join('') : `
              <div class="p-6 text-center text-gray-400">
                No accounts registered yet. <button onclick="openWorkflow('Account Alias Name')" class="text-[#0052CC] font-bold hover:underline cursor-pointer">Open an account</button> to start.
              </div>
            `}
          </div>
        </div>

        <div class="lg:col-span-7 border border-gray-200 rounded bg-white overflow-hidden">
          <div class="px-4 py-2.5 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
            <span class="text-xs font-bold uppercase tracking-wider text-gray-800">${isAdmin ? 'All Organization Payment Activity' : 'My Payment Activity'}</span>
            <button onclick="openWorkflow('Transaction Query')" class="text-[11px] font-bold text-[#0052CC] hover:underline cursor-pointer">Full Ledger</button>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse text-xs">
              <thead class="bg-gray-50 text-gray-600 uppercase text-[10px]">
                <tr>
                  <th class="py-2 px-3 border-b">Ref #</th>
                  <th class="py-2 px-3 border-b">Beneficiary / Type</th>
                  <th class="py-2 px-3 border-b">Maker</th>
                  <th class="py-2 px-3 border-b text-right">Amount</th>
                  <th class="py-2 px-3 border-b">Status</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-200">
                ${recentTx.length ? recentTx.map(t => `
                  <tr class="hover:bg-gray-50">
                    <td class="py-2 px-3 font-mono font-bold text-[#0052CC]">${t.ref}</td>
                    <td class="py-2 px-3">
                      <div class="font-semibold text-gray-900">${t.beneficiary}</div>
                      <div class="text-[10px] text-gray-500">${t.type} • ${t.date}</div>
                    </td>
                    <td class="py-2 px-3 text-[11px] font-semibold text-gray-700">${t.maker || 'OPERATOR'}</td>
                    <td class="py-2 px-3 text-right font-bold whitespace-nowrap">${formatCurrency(t.amount, t.currency)}</td>
                    <td class="py-2 px-3 whitespace-nowrap">
                      <span class="px-1.5 py-0.5 text-[10px] font-bold rounded ${t.status === 'Authorized & Settled' ? 'bg-[#EBF3FF] text-[#0052CC]' : 'bg-gray-100 text-gray-800'}">${t.status}</span>
                    </td>
                  </tr>
                `).join('') : `
                  <tr><td colspan="5" class="py-6 text-center text-gray-400">No recent payment activity yet.</td></tr>
                `}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderDashboardCashFlowSvg() {
  const bucketMap = new Map();

  state.ledgerEntries.forEach(entry => {
    const day = (entry.date || getFormattedNow()).slice(0, 10);
    if (!bucketMap.has(day)) bucketMap.set(day, { label: day.slice(5), inflow: 0, outflow: 0 });
    const rec = bucketMap.get(day);
    if (entry.entryType === 'CREDIT') rec.inflow += Number(entry.amount) || 0;
    else rec.outflow += Number(entry.amount) || 0;
  });

  if (bucketMap.size === 0 && state.transactions.length > 0) {
    state.transactions.forEach(tx => {
      const day = (tx.date || getFormattedNow()).slice(0, 10);
      if (!bucketMap.has(day)) bucketMap.set(day, { label: day.slice(5), inflow: 0, outflow: 0 });
      const rec = bucketMap.get(day);
      if (tx.type === 'Wallet Top-Up') rec.inflow += Number(tx.amount) || 0;
      else rec.outflow += Number(tx.amount) || 0;
    });
  }

  const buckets = Array.from(bucketMap.values()).slice(-7);
  if (!buckets.length) {
    return `
      <div class="h-48 flex flex-col items-center justify-center text-center bg-gray-50/70 rounded border border-dashed border-gray-200 p-4">
        <div class="text-xs font-bold text-gray-600">No Cash Flow Data Yet</div>
        <div class="text-[11px] text-gray-400 mt-1 max-w-xs">
          Open an account, deposit funds, or settle a payment to visualize real-time inflow and outflow bars.
        </div>
      </div>
    `;
  }

  const maxVal = Math.max(1, ...buckets.map(b => Math.max(b.inflow, b.outflow)));
  const svgW = 520;
  const svgH = 195;
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const chartW = svgW - padL - padR;
  const chartH = svgH - padT - padB;
  const groupW = chartW / buckets.length;
  const barW = Math.min(22, Math.max(10, groupW * 0.28));

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map(ratio => {
    const y = padT + chartH - ratio * chartH;
    const val = maxVal * ratio;
    const shortVal = val >= 1000000
      ? (val / 1000000).toFixed(1) + 'M'
      : val >= 1000
      ? (val / 1000).toFixed(0) + 'K'
      : val.toFixed(0);
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${svgW - padR}" y2="${y.toFixed(1)}" stroke="#E5E7EB" stroke-dasharray="3 3" stroke-width="1" />
      <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" fill="#6B7280" font-size="9" font-weight="bold">${shortVal}</text>
    `;
  }).join('');

  const bars = buckets.map((b, i) => {
    const cx = padL + i * groupW + groupW / 2;
    const inH = (b.inflow / maxVal) * chartH;
    const outH = (b.outflow / maxVal) * chartH;
    const inY = padT + chartH - inH;
    const outY = padT + chartH - outH;

    return `
      <g>
        <rect x="${(cx - barW - 2).toFixed(1)}" y="${inY.toFixed(1)}" width="${barW}" height="${Math.max(2, inH).toFixed(1)}" rx="3" fill="#0052CC">
          <title>${b.label} Inflows: ${formatCurrency(b.inflow)}</title>
        </rect>
        <rect x="${(cx + 2).toFixed(1)}" y="${outY.toFixed(1)}" width="${barW}" height="${Math.max(2, outH).toFixed(1)}" rx="3" fill="#64748B">
          <title>${b.label} Outflows: ${formatCurrency(b.outflow)}</title>
        </rect>
        <text x="${cx.toFixed(1)}" y="${svgH - 8}" text-anchor="middle" fill="#4B5563" font-size="9.5" font-weight="bold">${b.label}</text>
      </g>
    `;
  }).join('');

  return `
    <svg viewBox="0 0 ${svgW} ${svgH}" class="w-full h-48 overflow-visible">
      ${gridLines}
      <line x1="${padL}" y1="${padT + chartH}" x2="${svgW - padR}" y2="${padT + chartH}" stroke="#9CA3AF" stroke-width="1.2" />
      ${bars}
    </svg>
  `;
}

function renderDashboardDonutSvg() {
  const palette = ['#0052CC', '#0EA5E9', '#047857', '#6366F1', '#334155', '#D90036'];
  const sliceMap = new Map();

  getVisibleTransactions().forEach(tx => {
    const key = tx.channel || tx.type || 'Other';
    sliceMap.set(key, (sliceMap.get(key) || 0) + (Number(tx.amount) || 0));
  });

  let modeLabel = 'Tx Volume';
  if (sliceMap.size === 0 && state.accounts.length > 0) {
    modeLabel = 'Wallet Mix';
    state.accounts.forEach(acc => {
      sliceMap.set(acc.alias, (sliceMap.get(acc.alias) || 0) + Math.max(0, convertToKes(acc.balance, acc.currency || 'KES')));
    });
  }

  const items = Array.from(sliceMap.entries())
    .map(([label, value]) => ({ label, value }))
    .filter(item => item.value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 5);

  const total = items.reduce((s, x) => s + x.value, 0);

  if (!items.length || total <= 0) {
    return `
      <div class="w-full h-48 flex flex-col items-center justify-center text-center bg-gray-50/70 rounded border border-dashed border-gray-200 p-4">
        <div class="text-xs font-bold text-gray-600">No Allocation Data Yet</div>
        <div class="text-[11px] text-gray-400 mt-1 max-w-xs">
          Fund an account or initiate a payment to view channel and liquidity share breakdown.
        </div>
      </div>
    `;
  }

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let cumulativePercent = 0;

  const segments = items.map((item, idx) => {
    const pct = item.value / total;
    const dashArray = `${(pct * circumference).toFixed(2)} ${circumference.toFixed(2)}`;
    const dashOffset = (-cumulativePercent * circumference).toFixed(2);
    cumulativePercent += pct;
    const color = palette[idx % palette.length];
    return `
      <circle
        cx="70"
        cy="70"
        r="${radius}"
        fill="transparent"
        stroke="${color}"
        stroke-width="18"
        stroke-dasharray="${dashArray}"
        stroke-dashoffset="${dashOffset}"
        transform="rotate(-90 70 70)"
      >
        <title>${item.label}: ${formatCurrency(item.value)} (${(pct * 100).toFixed(1)}%)</title>
      </circle>
    `;
  }).join('');

  const legend = items.map((item, idx) => {
    const pct = ((item.value / total) * 100).toFixed(1);
    const color = palette[idx % palette.length];
    return `
      <div class="flex items-center justify-between gap-2 text-[11px]">
        <div class="flex items-center gap-1.5 min-w-0">
          <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color: ${color}"></span>
          <span class="truncate font-semibold text-gray-800">${item.label}</span>
        </div>
        <span class="font-bold text-gray-600 shrink-0">${pct}%</span>
      </div>
    `;
  }).join('');

  return `
    <div class="w-full flex flex-col sm:flex-row items-center gap-4">
      <div class="relative w-36 h-36 shrink-0 flex items-center justify-center">
        <svg viewBox="0 0 140 140" class="w-36 h-36">
          <circle cx="70" cy="70" r="${radius}" fill="transparent" stroke="#F1F5F9" stroke-width="18" />
          ${segments}
        </svg>
        <div class="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
          <span class="text-[9px] font-bold uppercase tracking-wider text-gray-400">${modeLabel}</span>
          <span class="text-xs font-bold text-gray-900 mt-0.5">${items.length} ${items.length === 1 ? 'Item' : 'Items'}</span>
        </div>
      </div>
      <div class="flex-1 w-full space-y-2">
        ${legend}
      </div>
    </div>
  `;
}

function renderDashboardLiquidityLineSvg() {
  const chronological = [...state.ledgerEntries].reverse().slice(-12);
  if (chronological.length < 2) {
    return `
      <div class="h-32 flex flex-col items-center justify-center text-center bg-gray-50/70 rounded border border-dashed border-gray-200 p-3">
        <div class="text-xs font-bold text-gray-600">Insufficient Ledger Points for Trajectory Curve</div>
        <div class="text-[11px] text-gray-400 mt-0.5">Record at least 2 ledger postings (deposits, transfers, or approved payments) to plot the running balance curve.</div>
      </div>
    `;
  }

  const values = chronological.map(e => Number(e.runningBalance) || 0);
  const maxVal = Math.max(1, ...values);
  const minVal = Math.min(0, ...values);
  const span = Math.max(1, maxVal - minVal);

  const svgW = 860;
  const svgH = 145;
  const padL = 62;
  const padR = 24;
  const padT = 16;
  const padB = 24;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const coords = chronological.map((entry, idx) => {
    const x = padL + (idx / (chronological.length - 1)) * plotW;
    const y = padT + plotH - (((Number(entry.runningBalance) || 0) - minVal) / span) * plotH;
    return { x, y, entry };
  });

  const polylinePoints = coords.map(c => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPoints = `${padL},${padT + plotH} ${polylinePoints} ${(padL + plotW).toFixed(1)},${padT + plotH}`;

  const dots = coords.map(c => `
    <g>
      <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4" fill="#0052CC" stroke="#FFFFFF" stroke-width="1.5">
        <title>${c.entry.date} • ${c.entry.ref}: ${formatCurrency(c.entry.runningBalance)}</title>
      </circle>
      <text x="${c.x.toFixed(1)}" y="${svgH - 6}" text-anchor="middle" fill="#6B7280" font-size="8.5" font-weight="bold">${(c.entry.date || '').slice(5, 10)}</text>
    </g>
  `).join('');

  return `
    <svg viewBox="0 0 ${svgW} ${svgH}" class="w-full h-36 overflow-visible">
      <defs>
        <linearGradient id="acaciAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#0052CC" stop-opacity="0.25" />
          <stop offset="100%" stop-color="#0052CC" stop-opacity="0.01" />
        </linearGradient>
      </defs>
      <line x1="${padL}" y1="${padT}" x2="${svgW - padR}" y2="${padT}" stroke="#E5E7EB" stroke-dasharray="3 3" />
      <line x1="${padL}" y1="${padT + plotH}" x2="${svgW - padR}" y2="${padT + plotH}" stroke="#9CA3AF" stroke-width="1.2" />
      <text x="${padL - 6}" y="${padT + 3}" text-anchor="end" fill="#6B7280" font-size="9" font-weight="bold">${(maxVal / 1000).toFixed(0)}K</text>
      <text x="${padL - 6}" y="${padT + plotH}" text-anchor="end" fill="#6B7280" font-size="9" font-weight="bold">${(minVal / 1000).toFixed(0)}K</text>
      <polygon points="${areaPoints}" fill="url(#acaciAreaGrad)" />
      <polyline fill="none" stroke="#0052CC" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${polylinePoints}" />
      ${dots}
    </svg>
  `;
}

// =======================================================================
// CORE WORKFLOW ROUTER & BANKING LEDGER HELPERS
// =======================================================================
function accountOptionsHtml() {
  if (!state.accounts.length) {
    return `<option value="">-- Open a Corporate Account first --</option>`;
  }
  return state.accounts.map(a => {
    const frozenTag = (a.status || 'Active') === 'Frozen' ? ' [FROZEN]' : '';
    return `<option value="${a.number}">${a.alias} (${a.number}) — ${formatCurrency(a.balance, a.currency || 'KES')}${frozenTag}</option>`;
  }).join('');
}

function postLedgerEntry({ accountNumber, entryType, amount, ref, narration }) {
  const acc = state.accounts.find(a => a.number === accountNumber);
  if (!acc) return;
  const numericAmt = Number(amount) || 0;
  const accCurrency = (acc.currency || 'KES').toUpperCase();
  if (entryType === 'CREDIT') {
    acc.balance = (Number(acc.balance) || 0) + numericAmt;
  } else {
    acc.balance = Math.max(0, (Number(acc.balance) || 0) - numericAmt);
  }
  state.ledgerEntries.unshift({
    id: 'LED' + Date.now() + Math.floor(Math.random() * 100),
    date: getFormattedNow(),
    accountNumber: acc.number,
    accountAlias: acc.alias,
    currency: accCurrency,
    entryType,
    amount: numericAmt,
    runningBalance: acc.balance,
    ref,
    narration
  });
}

function validateAccountForDebit(accountNumber, amount) {
  if (!accountNumber) {
    return { ok: false, message: 'Please open and select an active debit account first.' };
  }
  const acc = state.accounts.find(a => a.number === accountNumber);
  if (!acc) {
    return { ok: false, message: 'Selected debit account was not found.' };
  }
  if ((acc.status || 'Active') === 'Frozen') {
    return { ok: false, message: `Account "${acc.alias}" is FROZEN. Unfreeze it to transact.` };
  }
  const numericAmt = Number(amount) || 0;
  if (numericAmt <= 0) {
    return { ok: false, message: 'Amount must be greater than zero.' };
  }
  if (numericAmt > (Number(acc.balance) || 0)) {
    return { ok: false, message: `Insufficient balance in "${acc.alias}" (${formatCurrency(acc.balance, acc.currency || 'KES')} available).` };
  }
  const dailyLimit = Number(acc.dailyLimit) || 0;
  if (dailyLimit > 0) {
    const todayStr = getFormattedNow().slice(0, 10);
    const spentToday = state.ledgerEntries
      .filter(e => e.accountNumber === accountNumber && e.entryType === 'DEBIT' && (e.date || '').startsWith(todayStr))
      .reduce((sum, e) => sum + Number(e.amount || 0), 0);
    if (spentToday + numericAmt > dailyLimit) {
      return { ok: false, message: `Daily debit limit of ${formatCurrency(dailyLimit)} exceeded for "${acc.alias}".` };
    }
  }
  const userPolicy = checkUserTransferPolicy(convertToKes(numericAmt, acc.currency || 'KES'));
  if (!userPolicy.ok) {
    return { ok: false, message: userPolicy.message };
  }
  return { ok: true, account: acc };
}

function openWorkflow(workflowName) {
  if (workflowName === 'User & Limit Management' && !isCurrentUserAdmin()) {
    showToast('Access Denied: Only Administrators can open User & Limit Management.', 'error');
    return;
  }

  state.activeWorkflow = workflowName;
  if (workflowName === 'User & Limit Management') {
    highlightSidebarButton('User & Limit Management');
  }
  document.getElementById('payments-mega-menu').classList.add('hidden');
  document.getElementById('workflow-workspace').classList.remove('hidden');
  document.getElementById('workspace-title').textContent = workflowName;
  document.getElementById('workspace-meta').textContent = `ACACI PAY • ${workflowName}`;
  document.getElementById('breadcrumb-trail').textContent = `${state.activeSection} / ${workflowName}`;

  const container = document.getElementById('workspace-content');
  switch (workflowName) {
    case 'User & Limit Management':
      container.innerHTML = renderUserLimitManagementView();
      break;
    case 'Account Alias Name':
      container.innerHTML = renderAccountsView();
      break;
    case 'Beneficiary':
      container.innerHTML = renderBeneficiariesView();
      break;
    case 'Beneficiary Upload':
      container.innerHTML = renderBeneficiaryUploadView();
      break;
    case 'Bank Details':
      container.innerHTML = renderBankDetailsView();
      break;
    case 'Authorization Dashboard':
      container.innerHTML = renderAuthorizationDashboard();
      break;
    case 'Mobile Payment':
      container.innerHTML = renderMobilePaymentForm();
      break;
    case 'Own Account Transfer':
      container.innerHTML = renderOwnAccountTransferForm();
      break;
    case 'Single Payment Request':
      container.innerHTML = renderSinglePaymentForm();
      break;
    case 'Bulk Payment Request':
      container.innerHTML = renderBulkPaymentForm();
      break;
    case 'Cancel Payment Request':
      container.innerHTML = renderCancelPaymentView();
      break;
    case 'Send to Bank':
      container.innerHTML = renderSendToBankView();
      break;
    case 'SI Management':
      container.innerHTML = renderSIManagementView();
      break;
    case 'Template Management':
      container.innerHTML = renderTemplatesView();
      break;
    case 'Transaction Query':
      container.innerHTML = renderTransactionQueryView();
      break;
    case 'Query Builder':
      container.innerHTML = renderQueryBuilderView();
      break;
    case 'Bill Payment Request':
      container.innerHTML = renderBillPaymentForm();
      break;
    case 'Bill Payment History':
      container.innerHTML = renderBillHistoryView();
      break;
    case 'Tax Payment Request':
      container.innerHTML = renderTaxPaymentForm();
      break;
    case 'Credit Card Payment':
      container.innerHTML = renderCreditCardPaymentForm();
      break;
    default:
      container.innerHTML = `<div class="text-xs text-gray-500">Module "${workflowName}" loaded.</div>`;
  }

  if (window.innerWidth < 768) {
    document.getElementById('left-sidebar')?.classList.add('hidden');
  }
}

// =======================================================================
// ADMIN: USER & LIMIT MANAGEMENT WORKSPACE
// =======================================================================
function renderUserLimitManagementView() {
  const users = getRegisteredUsers();
  const activeEmail = (getActiveSession()?.email || '').toLowerCase();

  return `
    <div class="space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="flex items-center gap-2">
            <h2 class="text-base font-bold text-gray-900">Admin User & Transfer Limit Control Center</h2>
            <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-[#0052CC] text-white">ADMIN ONLY</span>
          </div>
          <p class="text-xs text-gray-500 mt-0.5">
            Admins see all organization transactions and approvals. Add operator users below, set maximum transfer caps, and restrict Bulk/CSV uploads or Payment Approvals.
          </p>
        </div>
        <div class="text-xs font-bold text-[#0052CC] bg-[#EBF3FF] px-3 py-1.5 rounded border border-[#0052CC]/25">
          Total Corporate Users: ${users.length}
        </div>
      </div>

      <!-- ADD NEW CORPORATE USER & LIMITS FORM -->
      <form onsubmit="adminAddCorporateUser(event)" class="p-4 bg-gray-50 border border-gray-300 rounded space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-2">
          <span class="text-xs font-bold uppercase tracking-wider text-[#0052CC]">+ Add Corporate User & Configure Limits</span>
          <span class="text-[11px] text-gray-500">New users sign in at the login gate using their work email & password</span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label class="block text-[11px] font-bold text-gray-700 mb-1">Full Name *</label>
            <input id="new-usr-name" type="text" required placeholder="e.g. Jane Wanjiku" class="w-full px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-gray-700 mb-1">Work Email *</label>
            <input id="new-usr-email" type="email" required placeholder="jane@company.co.ke" class="w-full px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-gray-700 mb-1">Login Password *</label>
            <input id="new-usr-pass" type="text" required minlength="4" placeholder="Temporary password" class="w-full px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-gray-700 mb-1">System Role *</label>
            <select id="new-usr-role" onchange="handleNewUserRoleChange(this.value)" class="w-full px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded font-semibold">
              <option value="User" selected>User (Restricted Operator)</option>
              <option value="Admin">Admin (Full Oversight & Control)</option>
            </select>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div>
            <label class="block text-[11px] font-bold text-gray-700 mb-1">1. Max Single Transfer Amount (KES)</label>
            <input id="new-usr-max-tx" type="number" step="0.01" min="0" value="50000" placeholder="0 = Unlimited" class="w-full px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded font-semibold" />
            <span class="text-[10px] text-gray-500">Enter 0 for unlimited</span>
          </div>
          <div>
            <label class="block text-[11px] font-bold text-gray-700 mb-1">2. Daily Cumulative Limit (KES)</label>
            <input id="new-usr-daily-tx" type="number" step="0.01" min="0" value="150000" placeholder="0 = Unlimited" class="w-full px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded font-semibold" />
            <span class="text-[10px] text-gray-500">Enter 0 for unlimited</span>
          </div>
          <div class="p-2.5 bg-white border border-gray-300 rounded space-y-1.5">
            <label class="flex items-center gap-2 text-xs font-bold text-gray-800 cursor-pointer">
              <input id="new-usr-can-upload" type="checkbox" class="w-4 h-4 accent-[#0052CC] rounded" />
              <span>Can Upload Bulk / CSV Files</span>
            </label>
            <div class="text-[10px] text-gray-500">Unchecked = User cannot upload files</div>
          </div>
          <div class="p-2.5 bg-white border border-gray-300 rounded space-y-1.5">
            <label class="flex items-center gap-2 text-xs font-bold text-gray-800 cursor-pointer">
              <input id="new-usr-can-approve" type="checkbox" class="w-4 h-4 accent-[#0052CC] rounded" />
              <span>Can Approve Payments</span>
            </label>
            <div class="text-[10px] text-gray-500">Unchecked = User cannot approve</div>
          </div>
        </div>

        <div class="flex justify-end">
          <button type="submit" class="px-5 py-2 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white rounded cursor-pointer">
            + Create User & Enforce Limits
          </button>
        </div>
      </form>

      <!-- REGISTERED USERS & LIMITS DIRECTORY -->
      <div class="overflow-x-auto border border-gray-200 rounded">
        <table class="w-full text-left border-collapse text-xs">
          <thead class="bg-gray-100 text-gray-700 uppercase text-[10px]">
            <tr>
              <th class="py-2.5 px-3 border-b">User / Email</th>
              <th class="py-2.5 px-3 border-b">Role</th>
              <th class="py-2.5 px-3 border-b">Max Single Transfer (KES)</th>
              <th class="py-2.5 px-3 border-b">Daily Limit (KES)</th>
              <th class="py-2.5 px-3 border-b text-center">Upload Files</th>
              <th class="py-2.5 px-3 border-b text-center">Approve Payments</th>
              <th class="py-2.5 px-3 border-b text-center">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200">
            ${users.map((u, idx) => {
              const isSelf = u.email.toLowerCase() === activeEmail;
              const isSuspended = (u.status || 'Active') === 'Suspended';
              return `
                <tr class="hover:bg-gray-50 ${isSuspended ? 'bg-red-50/40' : ''}">
                  <td class="py-2.5 px-3">
                    <div class="font-bold text-gray-900 flex items-center gap-1.5">
                      <span>${u.name}</span>
                      ${isSelf ? '<span class="text-[9px] px-1.5 py-0.2 bg-[#EBF3FF] text-[#0052CC] rounded font-bold">YOU</span>' : ''}
                      ${isSuspended ? '<span class="text-[9px] px-1.5 py-0.2 bg-[#D90036] text-white rounded font-bold">SUSPENDED</span>' : ''}
                    </div>
                    <div class="text-[11px] font-mono text-gray-500">${u.email}</div>
                  </td>
                  <td class="py-2.5 px-3">
                    <select
                      onchange="adminUpdateUserField(${idx}, 'role', this.value)"
                      ${isSelf ? 'disabled' : ''}
                      class="px-2 py-1 text-xs border border-gray-300 bg-white rounded font-bold ${u.role === 'Admin' ? 'text-[#0052CC]' : 'text-gray-800'}"
                    >
                      <option value="Admin" ${u.role === 'Admin' ? 'selected' : ''}>Admin</option>
                      <option value="User" ${u.role === 'User' ? 'selected' : ''}>User</option>
                    </select>
                  </td>
                  <td class="py-2.5 px-3">
                    <div class="flex items-center gap-1.5">
                      <input
                        id="usr-max-${idx}"
                        type="number"
                        step="0.01"
                        min="0"
                        value="${Number(u.maxTransferLimit) || 0}"
                        class="w-28 px-2 py-1 text-xs border border-gray-300 bg-white rounded font-semibold"
                      />
                      <button
                        type="button"
                        onclick="adminSaveUserLimits(${idx})"
                        class="px-2 py-1 text-[10px] font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white rounded cursor-pointer"
                      >Save</button>
                    </div>
                    <div class="text-[10px] text-gray-400 mt-0.5">${Number(u.maxTransferLimit) > 0 ? formatCurrency(u.maxTransferLimit) : 'Unlimited (0)'}</div>
                  </td>
                  <td class="py-2.5 px-3">
                    <div class="flex items-center gap-1.5">
                      <input
                        id="usr-daily-${idx}"
                        type="number"
                        step="0.01"
                        min="0"
                        value="${Number(u.dailyTransferLimit) || 0}"
                        class="w-28 px-2 py-1 text-xs border border-gray-300 bg-white rounded font-semibold"
                      />
                    </div>
                    <div class="text-[10px] text-gray-400 mt-0.5">${Number(u.dailyTransferLimit) > 0 ? formatCurrency(u.dailyTransferLimit) : 'Unlimited (0)'}</div>
                  </td>
                  <td class="py-2.5 px-3 text-center">
                    <button
                      type="button"
                      onclick="adminToggleUserPermission(${idx}, 'canUpload')"
                      class="px-2.5 py-1 text-[10px] font-bold rounded cursor-pointer ${u.canUpload ? 'bg-[#EBF3FF] text-[#0052CC] border border-[#0052CC]/30' : 'bg-red-50 text-[#D90036] border border-red-200'}"
                    >
                      ${u.canUpload ? 'ALLOWED' : 'BLOCKED'}
                    </button>
                  </td>
                  <td class="py-2.5 px-3 text-center">
                    <button
                      type="button"
                      onclick="adminToggleUserPermission(${idx}, 'canApprove')"
                      class="px-2.5 py-1 text-[10px] font-bold rounded cursor-pointer ${u.canApprove ? 'bg-[#EBF3FF] text-[#0052CC] border border-[#0052CC]/30' : 'bg-red-50 text-[#D90036] border border-red-200'}"
                    >
                      ${u.canApprove ? 'ALLOWED' : 'BLOCKED'}
                    </button>
                  </td>
                  <td class="py-2.5 px-3 text-center whitespace-nowrap space-x-1">
                    ${!isSelf ? `
                      <button
                        type="button"
                        onclick="adminToggleUserSuspend(${idx})"
                        class="px-2 py-1 text-[10px] font-bold bg-gray-100 hover:bg-gray-200 text-gray-800 rounded cursor-pointer"
                      >${isSuspended ? 'Activate' : 'Suspend'}</button>
                      <button
                        type="button"
                        onclick="adminDeleteUser(${idx})"
                        class="px-2 py-1 text-[10px] font-bold text-[#D90036] hover:bg-red-50 rounded cursor-pointer"
                      >Remove</button>
                    ` : '<span class="text-[10px] text-gray-400">Primary Admin</span>'}
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function handleNewUserRoleChange(role) {
  const isAdmin = role === 'Admin';
  const maxInput = document.getElementById('new-usr-max-tx');
  const dailyInput = document.getElementById('new-usr-daily-tx');
  const uploadCb = document.getElementById('new-usr-can-upload');
  const approveCb = document.getElementById('new-usr-can-approve');
  if (maxInput) maxInput.value = isAdmin ? '0' : '50000';
  if (dailyInput) dailyInput.value = isAdmin ? '0' : '150000';
  if (uploadCb) uploadCb.checked = isAdmin;
  if (approveCb) approveCb.checked = isAdmin;
}

function adminAddCorporateUser(e) {
  e.preventDefault();
  if (!isCurrentUserAdmin()) {
    showToast('Only Admins can create corporate users.', 'error');
    return;
  }
  const name = document.getElementById('new-usr-name').value.trim();
  const email = document.getElementById('new-usr-email').value.trim().toLowerCase();
  const password = document.getElementById('new-usr-pass').value;
  const role = document.getElementById('new-usr-role').value;
  const maxTransferLimit = Math.max(0, parseFloat(document.getElementById('new-usr-max-tx').value) || 0);
  const dailyTransferLimit = Math.max(0, parseFloat(document.getElementById('new-usr-daily-tx').value) || 0);
  const canUpload = document.getElementById('new-usr-can-upload').checked;
  const canApprove = document.getElementById('new-usr-can-approve').checked;

  const users = getRegisteredUsers();
  if (users.some(u => u.email.toLowerCase() === email)) {
    showToast('A user with this work email already exists.', 'error');
    return;
  }

  users.push(normalizeUserRecord({
    name,
    email,
    password,
    passkeyEnabled: true,
    role,
    status: 'Active',
    maxTransferLimit,
    dailyTransferLimit,
    canUpload,
    canApprove,
    createdAt: getFormattedNow()
  }, users.length));

  saveRegisteredUsers(users);
  addNotification(`Admin added ${role} "${name}" (${email}) with transfer cap ${maxTransferLimit > 0 ? formatCurrency(maxTransferLimit) : 'Unlimited'}.`);
  syncCounters();
  showToast(`User "${name}" (${role}) added successfully.`, 'success');
  openWorkflow('User & Limit Management');
}

function adminSaveUserLimits(idx) {
  if (!isCurrentUserAdmin()) return;
  const users = getRegisteredUsers();
  const user = users[idx];
  if (!user) return;
  const maxVal = Math.max(0, parseFloat(document.getElementById(`usr-max-${idx}`)?.value) || 0);
  const dailyVal = Math.max(0, parseFloat(document.getElementById(`usr-daily-${idx}`)?.value) || 0);
  user.maxTransferLimit = maxVal;
  user.dailyTransferLimit = dailyVal;
  saveRegisteredUsers(users);
  addNotification(`Updated transfer limits for ${user.name}: Single Cap ${maxVal > 0 ? formatCurrency(maxVal) : 'Unlimited'}, Daily Cap ${dailyVal > 0 ? formatCurrency(dailyVal) : 'Unlimited'}.`);
  syncCounters();
  showToast(`Limits updated for ${user.name}.`, 'success');
  openWorkflow('User & Limit Management');
}

function adminToggleUserPermission(idx, field) {
  if (!isCurrentUserAdmin()) return;
  const users = getRegisteredUsers();
  const user = users[idx];
  if (!user) return;
  user[field] = !user[field];
  saveRegisteredUsers(users);
  const label = field === 'canUpload' ? 'Bulk/CSV Upload' : 'Payment Approval';
  addNotification(`${user.name}: ${label} set to ${user[field] ? 'ALLOWED' : 'BLOCKED'}.`);
  syncCounters();
  showToast(`${user.name}: ${label} is now ${user[field] ? 'ALLOWED' : 'BLOCKED'}.`, 'info');
  openWorkflow('User & Limit Management');
}

function adminUpdateUserField(idx, field, value) {
  if (!isCurrentUserAdmin()) return;
  const users = getRegisteredUsers();
  const user = users[idx];
  if (!user) return;
  user[field] = value;
  if (field === 'role' && value === 'Admin') {
    user.canUpload = true;
    user.canApprove = true;
  }
  saveRegisteredUsers(users);
  syncCounters();
  showToast(`Updated ${user.name} role to ${value}.`, 'success');
  openWorkflow('User & Limit Management');
}

function adminToggleUserSuspend(idx) {
  if (!isCurrentUserAdmin()) return;
  const users = getRegisteredUsers();
  const user = users[idx];
  if (!user) return;
  user.status = (user.status || 'Active') === 'Suspended' ? 'Active' : 'Suspended';
  saveRegisteredUsers(users);
  syncCounters();
  showToast(`${user.name} is now ${user.status}.`, 'info');
  openWorkflow('User & Limit Management');
}

function adminDeleteUser(idx) {
  if (!isCurrentUserAdmin()) return;
  const users = getRegisteredUsers();
  const removed = users.splice(idx, 1)[0];
  if (removed) {
    saveRegisteredUsers(users);
    addNotification(`User "${removed.name}" (${removed.email}) removed by Admin.`);
    syncCounters();
    showToast(`User "${removed.name}" removed.`, 'info');
    openWorkflow('User & Limit Management');
  }
}

function renderAccountsView() {
  const usdRate = getFxRateToKes('USD');
  const acctSelectOptions = state.accounts.length
    ? state.accounts.map(a => `<option value="${a.number}">${a.alias} (${a.number}) — ${formatCurrency(a.balance, a.currency || 'KES')}</option>`).join('')
    : `<option value="">-- Open an account first --</option>`;

  return `
    <div class="space-y-6">
      <div class="p-4 bg-[#EBF3FF] border border-[#0052CC]/25 rounded space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-[11px] font-bold uppercase tracking-wider text-[#0052CC]">Individual Account Wallets (Separate Currency Balances)</div>
          <div class="text-[11px] text-gray-600">
            Daily FX Reference: <strong>1 USD = ${usdRate.toFixed(2)} KES</strong> • <strong>1 EUR = ${getFxRateToKes('EUR').toFixed(2)} KES</strong> • <strong>1 GBP = ${getFxRateToKes('GBP').toFixed(2)} KES</strong>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          ${state.accounts.length ? state.accounts.map(a => {
            const curr = (a.currency || 'KES').toUpperCase();
            return `
              <div class="p-3 bg-white border border-[#0052CC]/25 rounded shadow-xs flex items-center justify-between gap-2">
                <div class="min-w-0">
                  <div class="text-xs font-bold text-gray-900 truncate">${a.alias}</div>
                  <div class="text-[10px] font-mono text-gray-500">${a.number} • ${curr}</div>
                </div>
                <div class="text-right shrink-0">
                  <div class="text-sm font-bold text-[#0052CC]">${formatCurrency(a.balance, curr)}</div>
                  <div class="text-[10px] text-gray-500">${a.status || 'Active'}</div>
                </div>
              </div>
            `;
          }).join('') : `
            <div class="sm:col-span-3 text-xs text-gray-500">No wallets opened yet. Each account you open below keeps its own separate wallet balance in its chosen currency.</div>
          `}
        </div>
      </div>

      <!-- 1. Open New Corporate Account -->
      <form onsubmit="addCorporateAccount(event)" class="p-4 bg-gray-50 border border-gray-200 rounded space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-xs font-bold uppercase tracking-wider text-[#0052CC]">1. Open Corporate Account / Sub-Wallet</div>
          <div id="acc-open-fx-preview" class="text-[11px] font-semibold text-gray-600">Account stays in selected currency; portfolio value converts at daily FX rate.</div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-6 gap-3">
          <input id="acc-alias" type="text" required placeholder="Account Alias (e.g. USD Treasury)" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
          <input id="acc-number" type="text" required placeholder="Account Number (e.g. 0110092831)" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
          <select id="acc-currency" onchange="updateOpenAccountFxPreview()" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded">
            <option value="KES">KES (Kenyan Shilling)</option>
            <option value="USD">USD (US Dollar)</option>
            <option value="EUR">EUR (Euro)</option>
            <option value="GBP">GBP (British Pound)</option>
          </select>
          <select id="acc-type" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded">
            <option value="Current Account">Current Account</option>
            <option value="Treasury Wallet">Treasury Wallet</option>
            <option value="Payroll Account">Payroll Account</option>
            <option value="Escrow / Collection">Escrow / Collection</option>
          </select>
          <input id="acc-balance" type="number" step="0.01" min="0" oninput="updateOpenAccountFxPreview()" placeholder="Opening Balance (Native)" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
          <input id="acc-limit" type="number" step="0.01" min="0" placeholder="Daily Limit (0=None)" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        </div>
        <button type="submit" class="px-4 py-1.5 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white rounded cursor-pointer">
          + Open Account
        </button>
      </form>

      <!-- 2. Instant Wallet Deposit & Cash-Out -->
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <form onsubmit="topUpWalletAccount(event)" class="p-4 bg-gray-50 border border-gray-200 rounded space-y-3">
          <div class="text-xs font-bold uppercase tracking-wider text-[#0052CC]">2. Instant Wallet Top-Up / Deposit (Native Currency)</div>
          <select id="topup-account" required class="w-full px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded">
            ${acctSelectOptions}
          </select>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <select id="topup-source" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded">
              <option value="M-Pesa STK / Till Deposit">M-Pesa STK / Till Deposit</option>
              <option value="RTGS / SWIFT Inbound">RTGS / SWIFT Inbound</option>
              <option value="Card Instant Top-Up">Card Instant Top-Up</option>
              <option value="Cash / Cheque Deposit">Cash / Cheque Deposit</option>
            </select>
            <input id="topup-amount" type="number" step="0.01" min="1" required placeholder="Deposit Amount (Account Currency)" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
          </div>
          <button type="submit" class="px-4 py-1.5 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white rounded cursor-pointer">
            + Deposit Funds
          </button>
        </form>

        <form onsubmit="withdrawFromWalletAccount(event)" class="p-4 bg-gray-50 border border-gray-200 rounded space-y-3">
          <div class="text-xs font-bold uppercase tracking-wider text-gray-800">3. Instant Wallet Cash-Out / Withdraw (Native Currency)</div>
          <select id="wd-account" required class="w-full px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded">
            ${acctSelectOptions}
          </select>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input id="wd-dest" type="text" required placeholder="M-Pesa # or External Bank Acct" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
            <input id="wd-amount" type="number" step="0.01" min="1" required placeholder="Withdraw Amount (Account Currency)" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
          </div>
          <button type="submit" class="px-4 py-1.5 text-xs font-bold bg-gray-800 hover:bg-gray-900 text-white rounded cursor-pointer">
            Withdraw Now
          </button>
        </form>
      </div>

      <!-- 4. Active Corporate Accounts Table -->
      <div class="overflow-x-auto border border-gray-200 rounded">
        <table class="w-full text-left border-collapse text-xs">
          <thead class="bg-gray-100 text-gray-700 uppercase text-[11px]">
            <tr>
              <th class="py-2.5 px-3 border-b">Account Alias</th>
              <th class="py-2.5 px-3 border-b">Account Number</th>
              <th class="py-2.5 px-3 border-b">Currency / Type</th>
              <th class="py-2.5 px-3 border-b text-right">Native Balance</th>
              <th class="py-2.5 px-3 border-b text-right">Daily Rate Value (KES)</th>
              <th class="py-2.5 px-3 border-b">Status</th>
              <th class="py-2.5 px-3 border-b text-center">Controls</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200">
            ${state.accounts.length ? state.accounts.map((a, idx) => {
              const isFrozen = (a.status || 'Active') === 'Frozen';
              const curr = (a.currency || 'KES').toUpperCase();
              const rate = getFxRateToKes(curr);
              const kesVal = convertToKes(a.balance, curr);
              return `
                <tr class="hover:bg-gray-50">
                  <td class="py-2.5 px-3 font-bold text-gray-900">${a.alias}</td>
                  <td class="py-2.5 px-3 font-mono">${a.number}</td>
                  <td class="py-2.5 px-3"><span class="font-bold text-[#0052CC]">${curr}</span> • ${a.type || 'Current Account'}</td>
                  <td class="py-2.5 px-3 text-right font-bold text-[#0052CC]">${formatCurrency(a.balance, curr)}</td>
                  <td class="py-2.5 px-3 text-right font-semibold text-gray-800">
                    ${formatCurrency(kesVal, 'KES')}
                    ${curr !== 'KES' ? `<div class="text-[10px] text-gray-500">@ ${rate.toFixed(2)}</div>` : ''}
                  </td>
                  <td class="py-2.5 px-3">
                    <span class="px-2 py-0.5 text-[10px] font-bold rounded ${isFrozen ? 'bg-red-50 text-[#D90036]' : 'bg-[#EBF3FF] text-[#0052CC]'}">${a.status || 'Active'}</span>
                  </td>
                  <td class="py-2.5 px-3 text-center whitespace-nowrap space-x-1">
                    <button onclick="toggleAccountFreeze(${idx})" class="px-2 py-1 text-[11px] font-bold bg-gray-100 hover:bg-gray-200 text-gray-800 rounded cursor-pointer">
                      ${isFrozen ? 'Unfreeze' : 'Freeze'}
                    </button>
                    <button onclick="deleteCorporateAccount(${idx})" class="px-2 py-1 text-[11px] font-bold text-[#D90036] hover:bg-red-50 rounded cursor-pointer">
                      Remove
                    </button>
                  </td>
                </tr>
              `;
            }).join('') : `
              <tr><td colspan="7" class="py-6 text-center text-gray-400">No corporate accounts opened yet. Create your first account above.</td></tr>
            `}
          </tbody>
        </table>
      </div>

      <!-- 5. Real-Time Double-Entry Ledger Statement -->
      <div class="space-y-2">
        <h3 class="text-xs font-bold uppercase tracking-wider text-gray-800">Real-Time Account Ledger Statement</h3>
        <div class="overflow-x-auto border border-gray-200 rounded">
          <table class="w-full text-left border-collapse text-xs">
            <thead class="bg-gray-100 text-gray-700 uppercase text-[10px]">
              <tr>
                <th class="py-2 px-3 border-b">Date</th>
                <th class="py-2 px-3 border-b">Ref #</th>
                <th class="py-2 px-3 border-b">Account</th>
                <th class="py-2 px-3 border-b">Narration</th>
                <th class="py-2 px-3 border-b text-right">Credit (+)</th>
                <th class="py-2 px-3 border-b text-right">Debit (-)</th>
                <th class="py-2 px-3 border-b text-right">Balance</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-200">
              ${state.ledgerEntries.length ? state.ledgerEntries.slice(0, 25).map(le => {
                const matchedAcc = state.accounts.find(a => a.number === le.accountNumber);
                const rowCurrency = (le.currency || matchedAcc?.currency || 'KES').toUpperCase();
                return `
                <tr class="hover:bg-gray-50">
                  <td class="py-2 px-3 whitespace-nowrap">${le.date}</td>
                  <td class="py-2 px-3 font-mono font-bold text-[#0052CC]">${le.ref}</td>
                  <td class="py-2 px-3">${le.accountAlias} (${le.accountNumber})</td>
                  <td class="py-2 px-3">${le.narration}</td>
                  <td class="py-2 px-3 text-right font-bold text-[#0052CC]">${le.entryType === 'CREDIT' ? formatCurrency(le.amount, rowCurrency) : '-'}</td>
                  <td class="py-2 px-3 text-right font-bold text-[#D90036]">${le.entryType === 'DEBIT' ? formatCurrency(le.amount, rowCurrency) : '-'}</td>
                  <td class="py-2 px-3 text-right font-bold text-gray-900">${formatCurrency(le.runningBalance, rowCurrency)}</td>
                </tr>
              `;
              }).join('') : `
                <tr><td colspan="7" class="py-5 text-center text-gray-400">No ledger postings recorded yet.</td></tr>
              `}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

function updateOpenAccountFxPreview() {
  const preview = document.getElementById('acc-open-fx-preview');
  if (!preview) return;
  const curr = (document.getElementById('acc-currency')?.value || 'KES').toUpperCase();
  const bal = parseFloat(document.getElementById('acc-balance')?.value) || 0;
  if (curr === 'KES') {
    preview.textContent = 'Base currency KES (1.00).';
    return;
  }
  const rate = getFxRateToKes(curr);
  const kesEq = convertToKes(bal, curr);
  preview.innerHTML = `Retained in <strong>${curr}</strong> • Daily Rate: <strong>1 ${curr} = ${rate.toFixed(2)} KES</strong>${bal > 0 ? ` • Converted Value: <strong>${formatCurrency(kesEq, 'KES')}</strong>` : ''}`;
}

function addCorporateAccount(e) {
  e.preventDefault();
  const alias = document.getElementById('acc-alias').value.trim();
  const number = document.getElementById('acc-number').value.trim();
  const currency = (document.getElementById('acc-currency')?.value || 'KES').toUpperCase();
  const balance = parseFloat(document.getElementById('acc-balance').value) || 0;
  const dailyLimit = parseFloat(document.getElementById('acc-limit').value) || 0;
  const type = document.getElementById('acc-type').value;

  if (state.accounts.some(a => a.number === number)) {
    showToast('An account with that account number already exists.', 'error');
    return;
  }

  const newAcc = { alias, number, balance: 0, currency, type, status: 'Active', dailyLimit };
  state.accounts.push(newAcc);
  if (balance > 0) {
    const kesEq = convertToKes(balance, currency);
    const fxSuffix = currency !== 'KES' ? ` [Daily Rate 1 ${currency} = ${getFxRateToKes(currency).toFixed(2)} KES ≈ ${formatCurrency(kesEq, 'KES')}]` : '';
    postLedgerEntry({
      accountNumber: number,
      entryType: 'CREDIT',
      amount: balance,
      ref: generateRef('OPN'),
      narration: `Opening Balance (${formatCurrency(balance, currency)}) — ${alias}${fxSuffix}`
    });
  }
  const kesSummary = currency !== 'KES' && balance > 0 ? ` (≈ ${formatCurrency(convertToKes(balance, currency), 'KES')} at daily rate)` : '';
  addNotification(`Account "${alias}" (${number}) opened in ${currency} with ${formatCurrency(balance, currency)}${kesSummary}.`);
  saveState();
  syncCounters();
  showToast(`Account "${alias}" opened in ${currency}${kesSummary}.`, 'success');
  openWorkflow('Account Alias Name');
}

function topUpWalletAccount(e) {
  e.preventDefault();
  const accNum = document.getElementById('topup-account').value;
  const source = document.getElementById('topup-source').value;
  const amount = parseFloat(document.getElementById('topup-amount').value);

  const acc = state.accounts.find(a => a.number === accNum);
  if (!acc) {
    showToast('Please select a valid account to top up.', 'error');
    return;
  }
  if ((acc.status || 'Active') === 'Frozen') {
    showToast(`Account ${acc.alias} is FROZEN. Unfreeze it first to top up.`, 'error');
    return;
  }
  if (isNaN(amount) || amount <= 0) {
    showToast('Enter a valid deposit amount greater than zero.', 'error');
    return;
  }

  const curr = (acc.currency || 'KES').toUpperCase();
  const kesEq = convertToKes(amount, curr);
  const fxNote = curr !== 'KES' ? ` (≈ ${formatCurrency(kesEq, 'KES')} @ ${getFxRateToKes(curr).toFixed(2)})` : '';
  const ref = generateRef('TOP');
  const nowStr = getFormattedNow();
  const activeUser = getCurrentUserProfile();

  postLedgerEntry({
    accountNumber: accNum,
    entryType: 'CREDIT',
    amount,
    ref,
    narration: `${source} into ${acc.alias}${fxNote}`
  });

  state.transactions.unshift({
    ref,
    date: nowStr,
    type: 'Wallet Top-Up',
    channel: source,
    sourceAccount: source,
    beneficiary: `${acc.alias} (${acc.number})`,
    beneficiaryAcc: acc.number,
    amount,
    currency: curr,
    narration: `${source} credit${fxNote}`,
    maker: (activeUser?.name || 'OPERATOR').toUpperCase(),
    makerEmail: activeUser?.email || '',
    status: 'Authorized & Settled'
  });

  addNotification(`Wallet topped up with ${formatCurrency(amount, curr)}${fxNote} via ${source} (${ref}).`);
  saveState();
  syncCounters();
  showToast(`Deposited ${formatCurrency(amount, curr)}${fxNote} into ${acc.alias}.`, 'success');
  openWorkflow('Account Alias Name');
}

function withdrawFromWalletAccount(e) {
  e.preventDefault();
  const accNum = document.getElementById('wd-account').value;
  const dest = document.getElementById('wd-dest').value.trim();
  const amount = parseFloat(document.getElementById('wd-amount').value);

  const check = validateAccountForDebit(accNum, amount);
  if (!check.ok) {
    showToast(check.message, 'error');
    return;
  }

  const curr = (check.account.currency || 'KES').toUpperCase();
  const kesEq = convertToKes(amount, curr);
  const fxNote = curr !== 'KES' ? ` (≈ ${formatCurrency(kesEq, 'KES')} @ ${getFxRateToKes(curr).toFixed(2)})` : '';
  const ref = generateRef('WDR');
  const nowStr = getFormattedNow();
  const activeUser = getCurrentUserProfile();

  postLedgerEntry({
    accountNumber: accNum,
    entryType: 'DEBIT',
    amount,
    ref,
    narration: `Wallet Cash-Out to ${dest}${fxNote}`
  });

  state.transactions.unshift({
    ref,
    date: nowStr,
    type: 'Wallet Withdrawal',
    channel: 'Instant Cash-Out',
    sourceAccount: accNum,
    beneficiary: dest,
    beneficiaryAcc: dest,
    amount,
    currency: curr,
    narration: `Cash-out to ${dest}${fxNote}`,
    maker: (activeUser?.name || 'OPERATOR').toUpperCase(),
    makerEmail: activeUser?.email || '',
    status: 'Authorized & Settled'
  });

  addNotification(`Withdrew ${formatCurrency(amount, curr)}${fxNote} from ${check.account.alias} to ${dest} (${ref}).`);
  saveState();
  syncCounters();
  showToast(`Withdrew ${formatCurrency(amount, curr)}${fxNote} to ${dest}.`, 'success');
  openWorkflow('Account Alias Name');
}

function toggleAccountFreeze(idx) {
  const acc = state.accounts[idx];
  if (!acc) return;
  acc.status = (acc.status || 'Active') === 'Frozen' ? 'Active' : 'Frozen';
  addNotification(`Account ${acc.alias} (${acc.number}) status changed to ${acc.status}.`);
  saveState();
  syncCounters();
  showToast(`Account ${acc.alias} is now ${acc.status}.`, 'info');
  openWorkflow('Account Alias Name');
}

function deleteCorporateAccount(idx) {
  const removed = state.accounts.splice(idx, 1)[0];
  if (removed) {
    addNotification(`Account "${removed.alias}" removed.`);
    saveState();
    syncCounters();
    showToast(`Account "${removed.alias}" removed.`, 'info');
    openWorkflow('Account Alias Name');
  }
}

function renderBeneficiariesView() {
  return `
    <div class="space-y-6">
      <div>
        <h2 class="text-base font-bold text-gray-900">Beneficiary Master Registry</h2>
        <p class="text-xs text-gray-500">Add and manage approved payment beneficiaries.</p>
      </div>

      <form onsubmit="addBeneficiary(event)" class="grid grid-cols-1 sm:grid-cols-5 gap-3 p-4 bg-gray-50 border border-gray-200 rounded">
        <div>
          <label class="block text-[11px] font-bold text-gray-700 mb-1">Beneficiary Name *</label>
          <input id="ben-name" type="text" required placeholder="Payee / Vendor Name" class="w-full px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        </div>
        <div>
          <label class="block text-[11px] font-bold text-gray-700 mb-1">Bank / Mobile Network *</label>
          <input id="ben-bank" type="text" required placeholder="e.g. KCB / M-Pesa" class="w-full px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        </div>
        <div>
          <label class="block text-[11px] font-bold text-gray-700 mb-1">Account / Phone *</label>
          <input id="ben-acc" type="text" required placeholder="Account or 2547..." class="w-full px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        </div>
        <div>
          <label class="block text-[11px] font-bold text-gray-700 mb-1">Channel</label>
          <select id="ben-channel" class="w-full px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded">
            <option value="EFT">EFT</option>
            <option value="RTGS">RTGS</option>
            <option value="Mobile Money">Mobile Money</option>
            <option value="Internal">Internal Transfer</option>
          </select>
        </div>
        <div class="flex items-end">
          <button type="submit" class="w-full py-1.5 px-3 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">
            + Add Beneficiary
          </button>
        </div>
      </form>

      <div class="overflow-x-auto border border-gray-200 rounded">
        <table class="w-full text-left border-collapse text-xs">
          <thead class="bg-gray-100 text-gray-700 uppercase text-[11px]">
            <tr>
              <th class="py-2.5 px-3 border-b">ID</th>
              <th class="py-2.5 px-3 border-b">Name</th>
              <th class="py-2.5 px-3 border-b">Bank / Network</th>
              <th class="py-2.5 px-3 border-b">Account / Number</th>
              <th class="py-2.5 px-3 border-b">Channel</th>
              <th class="py-2.5 px-3 border-b text-center">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200">
            ${state.beneficiaries.length ? state.beneficiaries.map((b, i) => `
              <tr class="hover:bg-gray-50">
                <td class="py-2.5 px-3 font-mono">${b.id}</td>
                <td class="py-2.5 px-3 font-bold text-gray-900">${b.name}</td>
                <td class="py-2.5 px-3">${b.bank}</td>
                <td class="py-2.5 px-3 font-mono">${b.account}</td>
                <td class="py-2.5 px-3"><span class="px-2 py-0.5 text-[10px] font-bold bg-[#EBF3FF] text-[#0052CC] rounded">${b.channel}</span></td>
                <td class="py-2.5 px-3 text-center">
                  <button onclick="deleteBeneficiary(${i})" class="px-2 py-1 text-[11px] font-bold text-[#D90036] hover:bg-red-50 rounded cursor-pointer">Delete</button>
                </td>
              </tr>
            `).join('') : `
              <tr><td colspan="6" class="py-6 text-center text-gray-400">No beneficiaries registered yet.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function addBeneficiary(e) {
  e.preventDefault();
  const name = document.getElementById('ben-name').value.trim();
  const bank = document.getElementById('ben-bank').value.trim();
  const account = document.getElementById('ben-acc').value.trim();
  const channel = document.getElementById('ben-channel').value;
  const id = 'BEN' + String(state.beneficiaries.length + 1).padStart(3, '0');

  state.beneficiaries.push({ id, name, bank, account, channel });
  addNotification(`New beneficiary "${name}" (${id}) added.`);
  saveState();
  syncCounters();
  showToast(`Beneficiary "${name}" added.`, 'success');
  openWorkflow('Beneficiary');
}

function deleteBeneficiary(idx) {
  const removed = state.beneficiaries.splice(idx, 1)[0];
  if (removed) {
    saveState();
    showToast(`Beneficiary "${removed.name}" removed.`, 'info');
    openWorkflow('Beneficiary');
  }
}

function renderBeneficiaryUploadView() {
  const profile = getCurrentUserProfile();
  const canUpload = profile ? Boolean(profile.canUpload) : true;

  if (!canUpload) {
    return `
      <div class="max-w-2xl p-5 bg-red-50 border border-red-200 rounded space-y-2">
        <div class="text-xs font-bold uppercase tracking-wider text-[#D90036]">Upload Permission Restricted by Admin</div>
        <p class="text-xs text-gray-700">
          Your operator account (<strong>${profile.email}</strong>) is not permitted to upload CSV or Excel beneficiary files. Contact your ACACI PAY Administrator to enable <strong>Can Upload Bulk / CSV Files</strong>.
        </p>
        <button type="button" onclick="openWorkflow('Beneficiary')" class="mt-2 px-3.5 py-1.5 text-xs font-bold bg-white border border-gray-300 text-gray-800 rounded cursor-pointer">
          Add Beneficiary Manually Instead
        </button>
      </div>
    `;
  }

  return `
    <div class="space-y-4 max-w-3xl">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-base font-bold text-gray-900">Bulk Beneficiary CSV Upload</h2>
          <p class="text-xs text-gray-600">Upload a <code class="bg-gray-100 px-1 py-0.5 rounded">.csv</code> file or paste lines: <code class="bg-gray-100 px-1.5 py-0.5 rounded">Beneficiary Name, Bank/Network, Account/Phone, Channel</code></p>
        </div>
        <button type="button" onclick="downloadBeneficiaryCsvTemplate()" class="px-3 py-1.5 text-xs font-bold bg-white border border-gray-300 hover:bg-gray-100 text-gray-800 rounded cursor-pointer">
          Download CSV Template
        </button>
      </div>
      <div class="p-3.5 bg-gray-50 border border-dashed border-gray-300 rounded flex flex-wrap items-center justify-between gap-3">
        <span class="text-xs font-semibold text-gray-700">Select CSV File from Device:</span>
        <input type="file" accept=".csv,.txt" onchange="loadBeneficiaryCsvFile(event)" class="text-xs text-gray-700 file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:text-xs file:font-bold file:bg-[#0052CC] file:text-white hover:file:bg-[#0041A3] cursor-pointer" />
      </div>
      <textarea id="ben-csv-input" rows="5" placeholder="Acme Supplies Ltd, Equity Bank, 05501928374, EFT" class="w-full p-3 text-xs font-mono border border-gray-300 bg-white rounded"></textarea>
      <div class="flex gap-2">
        <button onclick="processBeneficiaryCsv()" class="px-4 py-2 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">
          Import Beneficiaries
        </button>
      </div>
    </div>
  `;
}

function downloadBeneficiaryCsvTemplate() {
  const sample = 'Beneficiary Name,Bank or Network,Account or Mobile,Channel\n';
  const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'acaci_pay_beneficiary_template.csv';
  a.click();
  URL.revokeObjectURL(url);
}

function loadBeneficiaryCsvFile(e) {
  if (!getCurrentUserProfile()?.canUpload) {
    showToast('Upload blocked: Your user role does not have file upload permission.', 'error');
    return;
  }
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    const text = String(ev.target?.result || '');
    const lines = text.split(/\r?\n/).filter(l => l.trim() && !l.toLowerCase().startsWith('beneficiary name'));
    document.getElementById('ben-csv-input').value = lines.join('\n');
    showToast(`Loaded ${lines.length} row(s) from ${file.name}.`, 'info');
  };
  reader.readAsText(file);
}

function processBeneficiaryCsv() {
  if (!getCurrentUserProfile()?.canUpload) {
    showToast('Upload blocked: Your user role does not have file upload permission.', 'error');
    return;
  }
  const raw = document.getElementById('ben-csv-input').value.trim();
  if (!raw) {
    showToast('Please paste at least one CSV line to import.', 'error');
    return;
  }
  let added = 0;
  raw.split('\n').forEach(line => {
    const parts = line.split(',').map(s => s.trim());
    if (parts.length >= 3 && parts[0] && parts[2]) {
      const id = 'BEN' + String(state.beneficiaries.length + 1).padStart(3, '0');
      state.beneficiaries.push({
        id,
        name: parts[0],
        bank: parts[1] || 'Bank Transfer',
        account: parts[2],
        channel: parts[3] || 'EFT'
      });
      added++;
    }
  });
  if (!added) {
    showToast('No valid rows found. Use Name, Bank, Account, Channel.', 'error');
    return;
  }
  addNotification(`Imported ${added} beneficiaries via CSV upload.`);
  saveState();
  syncCounters();
  showToast(`${added} beneficiaries imported.`, 'success');
  openWorkflow('Beneficiary');
}

function renderBankDetailsView() {
  return `
    <div class="space-y-5">
      <div>
        <h2 class="text-base font-bold text-gray-900">Clearing & Bank Directory</h2>
        <p class="text-xs text-gray-500">Add and manage bank clearing codes and settlement channels.</p>
      </div>
      <form onsubmit="addBankEntry(event)" class="grid grid-cols-1 sm:grid-cols-4 gap-3 p-4 bg-gray-50 border border-gray-200 rounded">
        <input id="bd-code" type="text" required placeholder="Bank Code (e.g. 01)" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        <input id="bd-name" type="text" required placeholder="Bank Name" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        <input id="bd-swift" type="text" required placeholder="SWIFT / BIC Code" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        <button type="submit" class="py-1.5 px-3 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">+ Add Bank</button>
      </form>
      <div class="overflow-x-auto border border-gray-200 rounded">
        <table class="w-full text-left border-collapse text-xs">
          <thead class="bg-gray-100 text-gray-700 uppercase text-[11px]">
            <tr>
              <th class="py-2.5 px-3 border-b">Bank Code</th>
              <th class="py-2.5 px-3 border-b">Bank Name</th>
              <th class="py-2.5 px-3 border-b">SWIFT / BIC</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200">
            ${state.bankDetails.length ? state.bankDetails.map(b => `
              <tr>
                <td class="py-2.5 px-3 font-mono font-bold">${b.code}</td>
                <td class="py-2.5 px-3">${b.name}</td>
                <td class="py-2.5 px-3 font-mono">${b.swift}</td>
              </tr>
            `).join('') : `
              <tr><td colspan="3" class="py-6 text-center text-gray-400">No bank clearing entries added yet.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function addBankEntry(e) {
  e.preventDefault();
  const code = document.getElementById('bd-code').value.trim();
  const name = document.getElementById('bd-name').value.trim();
  const swift = document.getElementById('bd-swift').value.trim().toUpperCase();
  state.bankDetails.push({ code, name, swift });
  saveState();
  showToast(`Bank "${name}" added.`, 'success');
  openWorkflow('Bank Details');
}

function renderAuthorizationDashboard() {
  const profile = getCurrentUserProfile();
  const canApprove = profile ? Boolean(profile.canApprove) : true;
  const isAdmin = (profile?.role || 'Admin') === 'Admin';
  const queueItems = getVisiblePendingApprovals();
  const activeOtp = state.authOtpCode || generateAuthorizationOtp();

  return `
    <div class="space-y-4">
      ${!canApprove ? `
        <div class="p-3.5 bg-red-50 border border-red-200 rounded flex flex-wrap items-center justify-between gap-2">
          <div>
            <div class="text-xs font-bold uppercase tracking-wider text-[#D90036]">Approval Controls Restricted — Maker-Only Role</div>
            <p class="text-xs text-gray-700 mt-0.5">
              Your user profile (<strong>${profile?.email}</strong>) is restricted from approving or rejecting payments. An Admin or Checker must authorize your queued requests.
            </p>
          </div>
          <span class="text-[10px] font-bold px-2.5 py-1 rounded bg-[#D90036] text-white uppercase">Cannot Approve</span>
        </div>
      ` : ''}

      <div class="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-gray-50 border border-gray-200 rounded">
        <div>
          <h2 class="text-base font-bold text-gray-900">Payment Authorization Queue (${isAdmin ? 'All Organization Requests' : 'My Initiated Requests'})</h2>
          <p class="text-xs text-gray-500">
            ${canApprove
              ? 'Enter the authorization token below to approve individual items or batch-authorize all queued requests.'
              : 'View the live status of your submitted payment requests awaiting Admin / Checker authorization.'}
          </p>
        </div>
        ${canApprove ? `
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs font-bold text-gray-700">Token: <span class="font-mono px-2 py-0.5 bg-[#EBF3FF] text-[#0052CC] rounded">${activeOtp}</span></span>
            <input id="checker-otp-input" type="text" maxlength="6" placeholder="Enter 6-digit OTP" class="w-32 px-2.5 py-1.5 text-xs font-mono border border-gray-300 bg-white rounded" />
            <button type="button" onclick="refreshAuthorizationOtp()" class="px-2.5 py-1.5 text-xs font-bold bg-white border border-gray-300 hover:bg-gray-100 text-gray-800 rounded cursor-pointer">New OTP</button>
            ${queueItems.length > 0 ? `
              <button type="button" onclick="batchApproveAllPending()" class="px-3 py-1.5 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white rounded cursor-pointer">
                Approve All (${queueItems.length})
              </button>
              <button type="button" onclick="batchRejectAllPending()" class="px-3 py-1.5 text-xs font-bold bg-[#D90036] hover:bg-red-700 text-white rounded cursor-pointer">
                Reject All (${queueItems.length})
              </button>
            ` : ''}
          </div>
        ` : ''}
      </div>

      <div class="overflow-x-auto border border-gray-200 rounded">
        <table class="w-full text-left border-collapse text-xs">
          <thead class="bg-gray-100 text-gray-700 uppercase text-[11px]">
            <tr>
              <th class="py-2.5 px-3 border-b">Ref #</th>
              <th class="py-2.5 px-3 border-b">Date</th>
              <th class="py-2.5 px-3 border-b">Type</th>
              <th class="py-2.5 px-3 border-b">Source Account</th>
              <th class="py-2.5 px-3 border-b">Beneficiary / Details</th>
              <th class="py-2.5 px-3 border-b text-right">Amount</th>
              <th class="py-2.5 px-3 border-b">Maker</th>
              <th class="py-2.5 px-3 border-b text-center">Decision</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200">
            ${queueItems.length ? queueItems.map((item) => `
              <tr class="hover:bg-gray-50">
                <td class="py-2.5 px-3 font-mono font-bold text-[#0052CC]">${item.ref}</td>
                <td class="py-2.5 px-3 whitespace-nowrap">${item.date}</td>
                <td class="py-2.5 px-3 font-medium">${item.type}</td>
                <td class="py-2.5 px-3 font-mono">${item.sourceAccount}</td>
                <td class="py-2.5 px-3">
                  <div class="font-semibold text-gray-900">${item.beneficiary}</div>
                  <div class="text-[11px] text-gray-500">${item.narration || ''}</div>
                </td>
                <td class="py-2.5 px-3 text-right font-bold whitespace-nowrap">${formatCurrency(item.amount, item.currency)}</td>
                <td class="py-2.5 px-3">
                  <div class="font-semibold">${item.maker}</div>
                  ${item.makerEmail ? `<div class="text-[10px] text-gray-400">${item.makerEmail}</div>` : ''}
                </td>
                <td class="py-2.5 px-3 text-center whitespace-nowrap space-x-1.5">
                  ${canApprove ? `
                    <button onclick="decideApprovalByRef('${item.ref}', 'approve')" class="px-2.5 py-1 text-[11px] font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">Approve</button>
                    <button onclick="decideApprovalByRef('${item.ref}', 'reject')" class="px-2.5 py-1 text-[11px] font-bold bg-white hover:bg-red-50 text-[#D90036] border border-[#D90036] cursor-pointer rounded">Reject</button>
                  ` : `
                    <span class="px-2 py-0.5 text-[10px] font-bold bg-gray-100 text-gray-500 rounded">Awaiting Checker</span>
                  `}
                </td>
              </tr>
            `).join('') : `
              <tr><td colspan="8" class="py-8 text-center text-gray-400">No pending items awaiting authorization.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function batchApproveAllPending() {
  if (!getCurrentUserProfile()?.canApprove) {
    showToast('Approval blocked: Your user profile does not have approval permission.', 'error');
    return;
  }
  const enteredOtp = (document.getElementById('checker-otp-input')?.value || '').trim();
  const expectedOtp = state.authOtpCode || generateAuthorizationOtp();
  if (enteredOtp !== expectedOtp) {
    showToast(`Invalid authorization OTP. Enter token ${expectedOtp} to batch approve.`, 'error');
    return;
  }
  let settledCount = 0;
  const remaining = [];
  for (const item of state.pendingApprovals) {
    const acc = state.accounts.find(a => a.number === item.sourceAccount);
    if (!acc || (acc.status || 'Active') === 'Frozen' || Number(item.amount) > Number(acc.balance)) {
      remaining.push(item);
      continue;
    }
    postLedgerEntry({
      accountNumber: item.sourceAccount,
      entryType: 'DEBIT',
      amount: item.amount,
      ref: item.ref,
      narration: `${item.type} — ${item.beneficiary} (${item.narration || ''})`
    });
    item.status = 'Authorized & Settled';
    const txRecord = state.transactions.find(t => t.ref === item.ref);
    if (txRecord) txRecord.status = 'Authorized & Settled';
    const billRec = state.billHistory.find(b => b.ref === item.ref);
    if (billRec) billRec.status = 'Paid';
    settledCount++;
  }
  state.pendingApprovals = remaining;
  generateAuthorizationOtp();
  if (settledCount > 0) {
    addNotification(`Batch authorized ${settledCount} payment(s) and posted to ledger.`);
    showToast(`Batch approved ${settledCount} payment(s).`, 'success');
  } else {
    showToast('No queued items could be approved due to account balance or freeze checks.', 'error');
  }
  saveState();
  syncCounters();
  openWorkflow('Authorization Dashboard');
}

function batchRejectAllPending() {
  if (!getCurrentUserProfile()?.canApprove) {
    showToast('Rejection blocked: Your user profile does not have approval permission.', 'error');
    return;
  }
  if (!state.pendingApprovals.length) return;
  const count = state.pendingApprovals.length;
  state.pendingApprovals.forEach(item => {
    item.status = 'Rejected';
    const txRecord = state.transactions.find(t => t.ref === item.ref);
    if (txRecord) txRecord.status = 'Rejected';
    const billRec = state.billHistory.find(b => b.ref === item.ref);
    if (billRec) billRec.status = 'Rejected';
  });
  state.pendingApprovals = [];
  addNotification(`Batch rejected ${count} pending payment request(s).`);
  saveState();
  syncCounters();
  showToast(`Rejected ${count} queued payment request(s).`, 'info');
  openWorkflow('Authorization Dashboard');
}

function generateAuthorizationOtp() {
  const code = String(Math.floor(100000 + Math.random() * 900000));
  state.authOtpCode = code;
  saveState();
  return code;
}

function refreshAuthorizationOtp() {
  generateAuthorizationOtp();
  showToast('Fresh 6-digit authorization OTP generated.', 'info');
  openWorkflow('Authorization Dashboard');
}

function decideApprovalByRef(ref, action) {
  if (!getCurrentUserProfile()?.canApprove) {
    showToast('Approval blocked: Your user profile does not have approval permission.', 'error');
    return;
  }
  const idx = state.pendingApprovals.findIndex(p => p.ref === ref);
  if (idx === -1) return;
  const item = state.pendingApprovals[idx];
  const txRecord = state.transactions.find(t => t.ref === item.ref);

  if (action === 'approve') {
    const enteredOtp = (document.getElementById('checker-otp-input')?.value || '').trim();
    const expectedOtp = state.authOtpCode || generateAuthorizationOtp();
    if (enteredOtp !== expectedOtp) {
      showToast(`Invalid authorization OTP. Enter token ${expectedOtp} to approve.`, 'error');
      return;
    }

    const acc = state.accounts.find(a => a.number === item.sourceAccount);
    if (!acc || (acc.status || 'Active') === 'Frozen' || Number(item.amount) > Number(acc.balance)) {
      showToast(`Cannot approve ${item.ref}: Insufficient account balance or frozen account.`, 'error');
      return;
    }

    postLedgerEntry({
      accountNumber: item.sourceAccount,
      entryType: 'DEBIT',
      amount: item.amount,
      ref: item.ref,
      narration: `${item.type} — ${item.beneficiary} (${item.narration || ''})`
    });

    item.status = 'Authorized & Settled';
    if (txRecord) txRecord.status = 'Authorized & Settled';

    const billRec = state.billHistory.find(b => b.ref === item.ref);
    if (billRec) billRec.status = 'Paid';

    state.pendingApprovals.splice(idx, 1);
    generateAuthorizationOtp();
    addNotification(`Payment ${item.ref} (${formatCurrency(item.amount)}) approved and posted to ledger.`);
    showToast(`Payment ${item.ref} approved and settled.`, 'success');
  } else {
    item.status = 'Rejected';
    if (txRecord) txRecord.status = 'Rejected';

    const billRec = state.billHistory.find(b => b.ref === item.ref);
    if (billRec) billRec.status = 'Rejected';

    state.pendingApprovals.splice(idx, 1);
    addNotification(`Payment ${item.ref} was rejected.`);
    showToast(`Payment ${item.ref} rejected.`, 'info');
  }

  saveState();
  syncCounters();
  openWorkflow('Authorization Dashboard');
}

function renderUserLimitBannerHtml() {
  const profile = getCurrentUserProfile();
  if (!profile || profile.role === 'Admin') return '';
  const singleCap = Number(profile.maxTransferLimit) > 0 ? formatCurrency(profile.maxTransferLimit) : 'Unlimited';
  const dailyCap = Number(profile.dailyTransferLimit) > 0 ? formatCurrency(profile.dailyTransferLimit) : 'Unlimited';
  return `
    <div class="p-3 bg-[#EBF3FF] border border-[#0052CC]/25 rounded text-[11px] text-gray-800 flex flex-wrap items-center justify-between gap-2">
      <span><strong>Operator Policy (${profile.name}):</strong> Max Single Transfer: <strong>${singleCap}</strong> • Daily Cap: <strong>${dailyCap}</strong></span>
      <span class="font-bold text-[#0052CC]">Approval: ${profile.canApprove ? 'Allowed' : 'Requires Admin/Checker'}</span>
    </div>
  `;
}

function renderSinglePaymentForm() {
  const benOptions = state.beneficiaries.length
    ? state.beneficiaries.map(b => `<option value="${b.id}">${b.name} — ${b.bank} (${b.account})</option>`).join('')
    : `<option value="">-- No beneficiaries saved yet (Optional) --</option>`;

  return `
    <form onsubmit="submitSinglePayment(event)" class="max-w-2xl space-y-4">
      <h2 class="text-base font-bold text-gray-900">Single Payment Request (RTGS / EFT / Internal)</h2>
      ${renderUserLimitBannerHtml()}
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Debit Account *</label>
          <select id="sp-source" required class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded">
            ${accountOptionsHtml()}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Payment Channel *</label>
          <select id="sp-channel" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded">
            <option value="RTGS">RTGS (High Value / Same Day)</option>
            <option value="EFT">EFT (Electronic Funds Transfer)</option>
            <option value="Internal">Internal Account Transfer</option>
          </select>
        </div>
      </div>

      <div>
        <label class="block text-xs font-bold text-gray-700 mb-1">Beneficiary</label>
        <select id="sp-ben" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded">
          ${benOptions}
        </select>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Amount (KES) *</label>
          <input id="sp-amount" type="number" step="0.01" min="1" required placeholder="0.00" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Payment Reference / Narration *</label>
          <input id="sp-narration" type="text" required placeholder="e.g. Invoice #INV-1042" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
        </div>
      </div>

      <div class="pt-2 flex items-center gap-3">
        <button type="submit" class="px-5 py-2 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">
          Submit for Authorization
        </button>
        <button type="button" onclick="returnToMegaMenu()" class="px-4 py-2 text-xs font-bold bg-gray-100 hover:bg-gray-200 text-gray-700 cursor-pointer rounded">
          Cancel
        </button>
      </div>
    </form>
  `;
}

// Form Handlers
function submitSinglePayment(e) {
  e.preventDefault();
  const sourceAcc = document.getElementById('sp-source').value;
  const benId = document.getElementById('sp-ben').value;
  const channel = document.getElementById('sp-channel').value;
  const amount = parseFloat(document.getElementById('sp-amount').value);
  const narration = document.getElementById('sp-narration').value.trim();

  const check = validateAccountForDebit(sourceAcc, amount);
  if (!check.ok) {
    showToast(check.message, 'error');
    return;
  }

  const ben = state.beneficiaries.find(b => b.id === benId);
  const ref = generateRef('SP');
  const nowStr = getFormattedNow();
  const activeUser = getCurrentUserProfile();
  if (!state.authOtpCode) generateAuthorizationOtp();

  const tx = {
    ref,
    date: nowStr,
    type: 'Single Payment Request',
    channel,
    sourceAccount: sourceAcc,
    beneficiary: ben ? ben.name : 'Corporate Payee',
    beneficiaryAcc: ben ? ben.account : '',
    amount,
    currency: 'KES',
    narration,
    maker: (activeUser?.name || 'OPERATOR').toUpperCase(),
    makerEmail: activeUser?.email || '',
    status: 'Pending Authorization'
  };

  state.pendingApprovals.unshift(tx);
  state.transactions.unshift(tx);
  addNotification(`Single payment ${ref} (${formatCurrency(amount)}) queued for authorization by ${tx.maker}.`);
  saveState();
  syncCounters();
  showToast(`Payment ${ref} submitted for authorization.`, 'success');
  openWorkflow('Authorization Dashboard');
}

function renderMobilePaymentForm() {
  return `
    <form onsubmit="submitMobilePayment(event)" class="max-w-2xl space-y-4">
      <div class="flex items-center justify-between">
        <h2 class="text-base font-bold text-gray-900">Instant Mobile Payment</h2>
        <span class="text-[11px] font-bold px-2 py-0.5 bg-[#EBF3FF] text-[#0052CC] rounded">Instant Settlement</span>
      </div>
      ${renderUserLimitBannerHtml()}

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Debit Account *</label>
          <select id="mp-source" required class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded">
            ${accountOptionsHtml()}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Mobile Rail *</label>
          <select id="mp-channel" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded">
            <option value="M-Pesa B2C">M-Pesa Business to Consumer (B2C)</option>
            <option value="M-Pesa Paybill">M-Pesa Paybill</option>
            <option value="M-Pesa Buy Goods">M-Pesa Buy Goods Till</option>
            <option value="Airtel Money">Airtel Money Enterprise</option>
          </select>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Recipient / Business Name *</label>
          <input id="mp-recipient" type="text" required placeholder="Recipient Name or Business" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Phone Number / Paybill / Till *</label>
          <input id="mp-phone" type="text" required placeholder="e.g. 2547XXXXXXXX or 522522" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Amount (KES) *</label>
          <input id="mp-amount" type="number" step="0.01" min="1" required placeholder="0.00" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Account Reference / Narration *</label>
          <input id="mp-ref" type="text" required placeholder="e.g. Field Allowance / Ref" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
        </div>
      </div>

      <div class="pt-2 flex items-center gap-3">
        <button type="submit" class="px-5 py-2 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">
          Initiate Mobile Payment
        </button>
        <button type="button" onclick="returnToMegaMenu()" class="px-4 py-2 text-xs font-bold bg-gray-100 hover:bg-gray-200 text-gray-700 cursor-pointer rounded">
          Cancel
        </button>
      </div>
    </form>
  `;
}

function submitMobilePayment(e) {
  e.preventDefault();
  const sourceAccount = document.getElementById('mp-source').value;
  const channel = document.getElementById('mp-channel').value;
  const beneficiary = document.getElementById('mp-recipient').value.trim();
  const beneficiaryAcc = document.getElementById('mp-phone').value.trim();
  const amount = parseFloat(document.getElementById('mp-amount').value);
  const narration = document.getElementById('mp-ref').value.trim();

  const check = validateAccountForDebit(sourceAccount, amount);
  if (!check.ok) {
    showToast(check.message, 'error');
    return;
  }

  const ref = generateRef('MP');
  const nowStr = getFormattedNow();
  const activeUser = getCurrentUserProfile();
  if (!state.authOtpCode) generateAuthorizationOtp();
  const tx = {
    ref,
    date: nowStr,
    type: 'Mobile Payment',
    channel,
    sourceAccount,
    beneficiary,
    beneficiaryAcc,
    amount,
    currency: 'KES',
    narration,
    maker: (activeUser?.name || 'OPERATOR').toUpperCase(),
    makerEmail: activeUser?.email || '',
    status: 'Pending Authorization'
  };

  state.pendingApprovals.unshift(tx);
  state.transactions.unshift(tx);
  addNotification(`Mobile payment ${ref} (${channel}) for ${formatCurrency(amount)} queued.`);
  saveState();
  syncCounters();
  showToast(`Mobile payment ${ref} submitted for authorization.`, 'success');
  openWorkflow('Authorization Dashboard');
}

function renderOwnAccountTransferForm() {
  return `
    <form onsubmit="submitOwnTransfer(event)" class="max-w-2xl space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-base font-bold text-gray-900">Own Account Transfer & Multi-Currency FX</h2>
        <span class="text-[11px] font-bold px-2 py-0.5 rounded bg-[#EBF3FF] text-[#0052CC]">Auto FX Conversion Enabled</span>
      </div>
      ${renderUserLimitBannerHtml()}
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">From Account *</label>
          <select id="oat-from" required class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded">
            ${accountOptionsHtml()}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">To Account *</label>
          <select id="oat-to" required class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded">
            ${accountOptionsHtml()}
          </select>
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Debit Amount (Source Currency) *</label>
          <input id="oat-amount" type="number" step="0.01" min="1" required placeholder="0.00" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Remarks *</label>
          <input id="oat-remarks" type="text" required placeholder="e.g. Treasury FX Sweep" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
        </div>
      </div>
      <div class="p-3 bg-gray-50 border border-gray-200 rounded text-[11px] text-gray-600">
        <strong>Daily Treasury FX Rates (vs KES):</strong> 1 USD = ${getFxRateToKes('USD').toFixed(2)} KES • 1 EUR = ${getFxRateToKes('EUR').toFixed(2)} KES • 1 GBP = ${getFxRateToKes('GBP').toFixed(2)} KES
      </div>
      <button type="submit" class="px-5 py-2 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">
        Transfer Now
      </button>
    </form>
  `;
}

function submitOwnTransfer(e) {
  e.preventDefault();
  const fromNum = document.getElementById('oat-from').value;
  const toNum = document.getElementById('oat-to').value;
  const amount = parseFloat(document.getElementById('oat-amount').value);
  const narration = document.getElementById('oat-remarks').value.trim();

  if (!fromNum || !toNum) {
    showToast('Please add and select both source and destination accounts.', 'error');
    return;
  }
  if (fromNum === toNum) {
    showToast('Source and destination accounts must be different.', 'error');
    return;
  }
  const toAcc = state.accounts.find(a => a.number === toNum);
  if (!toAcc || (toAcc.status || 'Active') === 'Frozen') {
    showToast('Destination account is missing or frozen.', 'error');
    return;
  }
  const check = validateAccountForDebit(fromNum, amount);
  if (!check.ok) {
    showToast(check.message, 'error');
    return;
  }

  const fromCurr = (check.account.currency || 'KES').toUpperCase();
  const toCurr = (toAcc.currency || 'KES').toUpperCase();
  const creditedAmount = convertCurrencyAmount(amount, fromCurr, toCurr);
  const fxNote = fromCurr !== toCurr ? ` [Daily FX ${fromCurr}->${toCurr}: ${formatCurrency(creditedAmount, toCurr)}]` : '';

  const ref = generateRef('OAT');
  const nowStr = getFormattedNow();
  const activeUser = getCurrentUserProfile();

  postLedgerEntry({
    accountNumber: fromNum,
    entryType: 'DEBIT',
    amount,
    ref,
    narration: `Transfer to ${toAcc.alias} (${toNum}) — ${narration}${fxNote}`
  });
  postLedgerEntry({
    accountNumber: toNum,
    entryType: 'CREDIT',
    amount: creditedAmount,
    ref,
    narration: `Transfer from ${check.account.alias} (${fromNum}) — ${narration}${fxNote}`
  });

  state.transactions.unshift({
    ref,
    date: nowStr,
    type: 'Own Account Transfer',
    channel: fromCurr !== toCurr ? `FX Book (${fromCurr}→${toCurr})` : 'Internal Book',
    sourceAccount: fromNum,
    beneficiary: toAcc.alias,
    beneficiaryAcc: toNum,
    amount,
    currency: fromCurr,
    narration: `${narration}${fxNote}`,
    maker: (activeUser?.name || 'OPERATOR').toUpperCase(),
    makerEmail: activeUser?.email || '',
    status: 'Authorized & Settled'
  });

  addNotification(`Own account transfer ${ref} (${formatCurrency(amount, fromCurr)}) posted${fxNote}.`);
  saveState();
  syncCounters();
  showToast(`Transfer ${ref} completed${fxNote}.`, 'success');
  openWorkflow('Transaction Query');
}

function renderBulkPaymentForm() {
  const total = state.bulkRows.reduce((s, r) => s + Number(r.amount || 0), 0);
  const profile = getCurrentUserProfile();
  const canUpload = profile ? Boolean(profile.canUpload) : true;

  return `
    <div class="space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-base font-bold text-gray-900">Bulk Payment Request</h2>
          <p class="text-xs text-gray-500">Add beneficiary payment items manually or upload an Excel (.xlsx / .xls) or CSV file using our template.</p>
        </div>
        <div class="text-right">
          <div class="text-[11px] text-gray-500">Batch Total (${state.bulkRows.length} items)</div>
          <div class="text-base font-bold text-[#0052CC]">${formatCurrency(total)}</div>
        </div>
      </div>

      ${renderUserLimitBannerHtml()}

      <!-- Excel / CSV Template Download & Upload Strip -->
      ${canUpload ? `
        <div class="p-3.5 bg-[#EBF3FF]/60 border border-[#0052CC]/25 rounded flex flex-wrap items-center justify-between gap-3">
          <div class="space-y-0.5">
            <div class="text-xs font-bold text-[#0052CC]">Excel / CSV Bulk Upload & Template</div>
            <div class="text-[11px] text-gray-600">Columns: <code class="bg-white px-1 py-0.5 rounded border border-gray-200">Beneficiary Name, Account or Phone, Amount</code></div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" onclick="downloadBulkPaymentExcelTemplate()" class="px-3 py-1.5 text-xs font-bold bg-white hover:bg-gray-100 border border-[#0052CC]/30 text-[#0052CC] rounded cursor-pointer">
              ⬇ Download Excel Template (.xlsx)
            </button>
            <label class="px-3 py-1.5 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white rounded cursor-pointer inline-flex items-center gap-1.5">
              <span>⬆ Upload Excel / CSV</span>
              <input type="file" accept=".xlsx,.xls,.csv,.txt" onchange="handleBulkPaymentFileUpload(event)" class="hidden" />
            </label>
          </div>
        </div>
      ` : `
        <div class="p-3.5 bg-red-50 border border-red-200 rounded flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="text-xs font-bold text-[#D90036]">Excel / CSV File Upload Locked by Admin Policy</div>
            <div class="text-[11px] text-gray-700">Your user profile cannot upload Excel or CSV batch files. You may still enter items individually below within your transfer limit.</div>
          </div>
          <span class="text-[10px] font-bold px-2.5 py-1 rounded bg-[#D90036] text-white uppercase">Upload Blocked</span>
        </div>
      `}

      <div class="grid grid-cols-1 sm:grid-cols-4 gap-3 p-3.5 bg-gray-50 border border-gray-200 rounded">
        <input id="bp-row-name" type="text" placeholder="Beneficiary Name" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        <input id="bp-row-acc" type="text" placeholder="Account / Mobile #" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        <input id="bp-row-amt" type="number" step="0.01" min="1" placeholder="Amount (KES)" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        <button type="button" onclick="addBulkRow()" class="px-3 py-1.5 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">+ Add Item</button>
      </div>

      <div class="overflow-x-auto border border-gray-200 rounded">
        <table class="w-full text-left border-collapse text-xs">
          <thead class="bg-gray-100 text-gray-700 uppercase text-[11px]">
            <tr>
              <th class="py-2 px-3 border-b">#</th>
              <th class="py-2 px-3 border-b">Beneficiary</th>
              <th class="py-2 px-3 border-b">Account / Number</th>
              <th class="py-2 px-3 border-b text-right">Amount</th>
              <th class="py-2 px-3 border-b text-center">Remove</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200">
            ${state.bulkRows.length ? state.bulkRows.map((r, i) => `
              <tr>
                <td class="py-2 px-3">${i + 1}</td>
                <td class="py-2 px-3 font-semibold">${r.name}</td>
                <td class="py-2 px-3 font-mono">${r.account}</td>
                <td class="py-2 px-3 text-right font-bold">${formatCurrency(r.amount)}</td>
                <td class="py-2 px-3 text-center"><button onclick="removeBulkRow(${i})" class="text-[#D90036] font-bold cursor-pointer">×</button></td>
              </tr>
            `).join('') : `
              <tr><td colspan="5" class="py-5 text-center text-gray-400">No items in bulk batch yet.</td></tr>
            `}
          </tbody>
        </table>
      </div>

      <form onsubmit="submitBulkPayment(event)" class="flex flex-wrap items-end gap-4 pt-2">
        <div class="w-full sm:w-72">
          <label class="block text-xs font-bold text-gray-700 mb-1">Debit Account *</label>
          <select id="bp-source" required class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded">
            ${accountOptionsHtml()}
          </select>
        </div>
        <div class="w-full sm:w-64">
          <label class="block text-xs font-bold text-gray-700 mb-1">Batch Title *</label>
          <input id="bp-batch-name" type="text" required placeholder="e.g. Monthly Payroll / Batch" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
        </div>
        <button type="submit" class="px-5 py-2 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">
          Submit Bulk Batch
        </button>
      </form>
    </div>
  `;
}

function addBulkRow() {
  const name = document.getElementById('bp-row-name').value.trim();
  const account = document.getElementById('bp-row-acc').value.trim();
  const amount = parseFloat(document.getElementById('bp-row-amt').value);
  if (!name || !account || isNaN(amount) || amount <= 0) {
    showToast('Enter valid beneficiary name, account, and positive amount.', 'error');
    return;
  }
  state.bulkRows.push({ name, account, amount });
  saveState();
  openWorkflow('Bulk Payment Request');
}

function removeBulkRow(idx) {
  state.bulkRows.splice(idx, 1);
  saveState();
  openWorkflow('Bulk Payment Request');
}

function downloadBulkPaymentExcelTemplate() {
  const headers = ['Beneficiary Name', 'Account or Phone', 'Amount'];
  if (typeof XLSX !== 'undefined') {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([headers]);
    ws['!cols'] = [{ wch: 28 }, { wch: 22 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, ws, 'BulkPayments');
    XLSX.writeFile(wb, 'ACACI_PAY_Bulk_Payment_Template.xlsx');
    showToast('Excel template (ACACI_PAY_Bulk_Payment_Template.xlsx) downloaded.', 'success');
  } else {
    const csv = headers.join(',') + '\n';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ACACI_PAY_Bulk_Payment_Template.csv';
    a.click();
    URL.revokeObjectURL(url);
    showToast('CSV template downloaded.', 'success');
  }
}

function handleBulkPaymentFileUpload(e) {
  if (!getCurrentUserProfile()?.canUpload) {
    showToast('Upload blocked: Your user role is restricted from uploading Excel/CSV files.', 'error');
    e.target.value = '';
    return;
  }
  const file = e.target.files?.[0];
  if (!file) return;

  const appendParsedRows = (rows2d) => {
    let imported = 0;
    rows2d.forEach((cols, rowIdx) => {
      if (!Array.isArray(cols) || cols.length < 3) return;
      const name = String(cols[0] ?? '').trim();
      const account = String(cols[1] ?? '').trim();
      const rawAmt = String(cols[2] ?? '').replace(/,/g, '').trim();
      const amount = parseFloat(rawAmt);

      if (rowIdx === 0 && (name.toLowerCase().includes('beneficiary') || isNaN(amount))) {
        return;
      }
      if (name && account && !isNaN(amount) && amount > 0) {
        state.bulkRows.push({ name, account, amount });
        imported++;
      }
    });

    if (!imported) {
      showToast('No valid rows found. Ensure columns are: Beneficiary Name, Account or Phone, Amount.', 'error');
      return;
    }
    saveState();
    syncCounters();
    showToast(`Imported ${imported} bulk payment row(s) from ${file.name}.`, 'success');
    openWorkflow('Bulk Payment Request');
  };

  const isExcel = /\.(xlsx|xls)$/i.test(file.name);
  if (isExcel && typeof XLSX !== 'undefined') {
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const data = new Uint8Array(ev.target.result);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
        const rows2d = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
        appendParsedRows(rows2d);
      } catch (err) {
        showToast('Unable to parse Excel file. Please use the provided .xlsx template.', 'error');
      }
    };
    reader.readAsArrayBuffer(file);
  } else {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = String(ev.target?.result || '');
      const rows2d = text
        .split(/\r?\n/)
        .filter(line => line.trim())
        .map(line => line.split(',').map(cell => cell.trim()));
      appendParsedRows(rows2d);
    };
    reader.readAsText(file);
  }
  e.target.value = '';
}

function submitBulkPayment(e) {
  e.preventDefault();
  if (!state.bulkRows.length) {
    showToast('Add at least one payment item to the bulk batch.', 'error');
    return;
  }
  const sourceAccount = document.getElementById('bp-source').value;
  const batchName = document.getElementById('bp-batch-name').value.trim();
  const total = state.bulkRows.reduce((s, r) => s + Number(r.amount || 0), 0);

  const check = validateAccountForDebit(sourceAccount, total);
  if (!check.ok) {
    showToast(check.message, 'error');
    return;
  }

  const ref = generateRef('BLK');
  const nowStr = getFormattedNow();
  const activeUser = getCurrentUserProfile();
  if (!state.authOtpCode) generateAuthorizationOtp();
  const tx = {
    ref,
    date: nowStr,
    type: 'Bulk Payment Request',
    channel: 'Bulk EFT/Mobile',
    sourceAccount,
    beneficiary: `${batchName} (${state.bulkRows.length} items)`,
    beneficiaryAcc: 'BATCH',
    amount: total,
    currency: 'KES',
    narration: batchName,
    maker: (activeUser?.name || 'OPERATOR').toUpperCase(),
    makerEmail: activeUser?.email || '',
    status: 'Pending Authorization'
  };

  state.pendingApprovals.unshift(tx);
  state.transactions.unshift(tx);
  state.bulkRows = [];
  addNotification(`Bulk batch ${ref} (${formatCurrency(total)}) queued for authorization.`);
  saveState();
  syncCounters();
  showToast(`Bulk batch ${ref} submitted for authorization.`, 'success');
  openWorkflow('Authorization Dashboard');
}

function renderCancelPaymentView() {
  const cancellable = getVisiblePendingApprovals();
  return `
    <div class="space-y-4">
      <div>
        <h2 class="text-base font-bold text-gray-900">Cancel Payment Request</h2>
        <p class="text-xs text-gray-500">Recall unapproved payment requests currently awaiting authorization.</p>
      </div>
      <div class="overflow-x-auto border border-gray-200 rounded">
        <table class="w-full text-left border-collapse text-xs">
          <thead class="bg-gray-100 text-gray-700 uppercase text-[11px]">
            <tr>
              <th class="py-2.5 px-3 border-b">Ref #</th>
              <th class="py-2.5 px-3 border-b">Type</th>
              <th class="py-2.5 px-3 border-b">Beneficiary</th>
              <th class="py-2.5 px-3 border-b text-right">Amount</th>
              <th class="py-2.5 px-3 border-b text-center">Action</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200">
            ${cancellable.length ? cancellable.map((item) => `
              <tr>
                <td class="py-2.5 px-3 font-mono font-bold text-[#0052CC]">${item.ref}</td>
                <td class="py-2.5 px-3">${item.type}</td>
                <td class="py-2.5 px-3">${item.beneficiary}</td>
                <td class="py-2.5 px-3 text-right font-bold">${formatCurrency(item.amount, item.currency)}</td>
                <td class="py-2.5 px-3 text-center">
                  <button onclick="cancelPendingRequestByRef('${item.ref}')" class="px-3 py-1 text-[11px] font-bold bg-[#D90036] hover:bg-red-700 text-white cursor-pointer rounded">
                    Cancel Request
                  </button>
                </td>
              </tr>
            `).join('') : `
              <tr><td colspan="5" class="py-6 text-center text-gray-400">No pending requests eligible for cancellation.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function cancelPendingRequestByRef(ref) {
  const idx = state.pendingApprovals.findIndex(p => p.ref === ref);
  if (idx === -1) return;
  const item = state.pendingApprovals.splice(idx, 1)[0];
  if (item) {
    const tx = state.transactions.find(t => t.ref === item.ref);
    if (tx) tx.status = 'Cancelled by Maker';
    addNotification(`Payment request ${item.ref} cancelled.`);
    saveState();
    syncCounters();
    showToast(`Payment ${item.ref} cancelled.`, 'info');
    openWorkflow('Cancel Payment Request');
  }
}

function renderSendToBankView() {
  const readyTx = getVisibleTransactions().filter(t => t.status === 'Authorized & Settled' && !t.bankAck);
  return `
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-base font-bold text-gray-900">Send to Bank — Clearing Dispatch</h2>
          <p class="text-xs text-gray-500">Transmit authorized payment files to ACACI PAY clearing gateway.</p>
        </div>
        ${readyTx.length ? `<button onclick="dispatchAllToBank()" class="px-4 py-2 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">Transmit All (${readyTx.length}) to Bank</button>` : ''}
      </div>
      <div class="overflow-x-auto border border-gray-200 rounded">
        <table class="w-full text-left border-collapse text-xs">
          <thead class="bg-gray-100 text-gray-700 uppercase text-[11px]">
            <tr>
              <th class="py-2.5 px-3 border-b">Ref #</th>
              <th class="py-2.5 px-3 border-b">Channel</th>
              <th class="py-2.5 px-3 border-b">Beneficiary</th>
              <th class="py-2.5 px-3 border-b text-right">Amount</th>
              <th class="py-2.5 px-3 border-b">Clearing Status</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200">
            ${readyTx.length ? readyTx.map(t => `
              <tr>
                <td class="py-2.5 px-3 font-mono font-bold text-[#0052CC]">${t.ref}</td>
                <td class="py-2.5 px-3">${t.channel}</td>
                <td class="py-2.5 px-3">${t.beneficiary}</td>
                <td class="py-2.5 px-3 text-right font-bold">${formatCurrency(t.amount, t.currency)}</td>
                <td class="py-2.5 px-3"><span class="px-2 py-0.5 text-[10px] font-bold bg-[#EBF3FF] text-[#0052CC] rounded">Ready for Host Transmission</span></td>
              </tr>
            `).join('') : `
              <tr><td colspan="5" class="py-6 text-center text-gray-400">All authorized payments have already been transmitted to the bank.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function dispatchAllToBank() {
  let count = 0;
  const visibleRefs = new Set(getVisibleTransactions().map(t => t.ref));
  state.transactions.forEach(t => {
    if (visibleRefs.has(t.ref) && t.status === 'Authorized & Settled' && !t.bankAck) {
      t.bankAck = 'ACK-' + Math.floor(10000 + Math.random() * 90000);
      count++;
    }
  });
  addNotification(`${count} payment instruction(s) transmitted to ACACI PAY host.`);
  saveState();
  syncCounters();
  showToast(`${count} payment(s) transmitted and acknowledged by bank host.`, 'success');
  openWorkflow('Send to Bank');
}

function renderSIManagementView() {
  return `
    <div class="space-y-5">
      <div>
        <h2 class="text-base font-bold text-gray-900">Standing Instructions (SI) Management</h2>
        <p class="text-xs text-gray-500">Schedule recurring automated corporate payments.</p>
      </div>
      <form onsubmit="addStandingInstruction(event)" class="grid grid-cols-1 sm:grid-cols-5 gap-3 p-4 bg-gray-50 border border-gray-200 rounded">
        <select id="si-source" required class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded">
          ${accountOptionsHtml()}
        </select>
        <input id="si-ben" type="text" required placeholder="Beneficiary Name" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        <input id="si-amount" type="number" step="0.01" min="1" required placeholder="Amount (KES)" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        <select id="si-freq" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded">
          <option value="Monthly">Monthly</option>
          <option value="Weekly">Weekly</option>
          <option value="Quarterly">Quarterly</option>
        </select>
        <button type="submit" class="py-1.5 px-3 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">+ Create SI</button>
      </form>

      <div class="overflow-x-auto border border-gray-200 rounded">
        <table class="w-full text-left border-collapse text-xs">
          <thead class="bg-gray-100 text-gray-700 uppercase text-[11px]">
            <tr>
              <th class="py-2.5 px-3 border-b">SI ID</th>
              <th class="py-2.5 px-3 border-b">Source Account</th>
              <th class="py-2.5 px-3 border-b">Beneficiary</th>
              <th class="py-2.5 px-3 border-b">Frequency</th>
              <th class="py-2.5 px-3 border-b text-right">Amount</th>
              <th class="py-2.5 px-3 border-b text-center">Execute / Control</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200">
            ${state.standingInstructions.length ? state.standingInstructions.map((si, i) => `
              <tr>
                <td class="py-2.5 px-3 font-mono font-bold text-[#0052CC]">${si.id}</td>
                <td class="py-2.5 px-3 font-mono">${si.sourceAccount || 'N/A'}</td>
                <td class="py-2.5 px-3 font-semibold">${si.beneficiary}</td>
                <td class="py-2.5 px-3">${si.frequency}</td>
                <td class="py-2.5 px-3 text-right font-bold">${formatCurrency(si.amount)}</td>
                <td class="py-2.5 px-3 text-center whitespace-nowrap space-x-1.5">
                  <button onclick="executeStandingInstructionNow(${i})" class="px-2.5 py-1 text-[11px] font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white rounded cursor-pointer">Run Cycle Now</button>
                  <button onclick="deleteSI(${i})" class="px-2 py-1 text-[11px] font-bold text-[#D90036] hover:bg-red-50 rounded cursor-pointer">Cancel</button>
                </td>
              </tr>
            `).join('') : `
              <tr><td colspan="6" class="py-6 text-center text-gray-400">No standing instructions configured yet.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function addStandingInstruction(e) {
  e.preventDefault();
  const sourceAccount = document.getElementById('si-source').value;
  if (!sourceAccount) {
    showToast('Please open a corporate account first.', 'error');
    return;
  }
  const beneficiary = document.getElementById('si-ben').value.trim();
  const amount = parseFloat(document.getElementById('si-amount').value);
  const frequency = document.getElementById('si-freq').value;
  const id = 'SI-' + String(state.standingInstructions.length + 101);
  state.standingInstructions.push({ id, sourceAccount, beneficiary, amount, frequency, nextRun: getFormattedNow().slice(0, 10), status: 'Active' });
  addNotification(`Standing instruction ${id} created for ${beneficiary} (${formatCurrency(amount)}).`);
  saveState();
  syncCounters();
  showToast(`Standing Instruction ${id} created.`, 'success');
  openWorkflow('SI Management');
}

function executeStandingInstructionNow(idx) {
  const si = state.standingInstructions[idx];
  if (!si) return;
  const check = validateAccountForDebit(si.sourceAccount, si.amount);
  if (!check.ok) {
    showToast(check.message, 'error');
    return;
  }
  const ref = generateRef('SIR');
  const nowStr = getFormattedNow();
  const activeUser = getCurrentUserProfile();
  postLedgerEntry({
    accountNumber: si.sourceAccount,
    entryType: 'DEBIT',
    amount: si.amount,
    ref,
    narration: `Standing Instruction ${si.id} (${si.frequency}) — ${si.beneficiary}`
  });
  state.transactions.unshift({
    ref,
    date: nowStr,
    type: 'Standing Instruction Run',
    channel: si.frequency,
    sourceAccount: si.sourceAccount,
    beneficiary: si.beneficiary,
    beneficiaryAcc: si.id,
    amount: si.amount,
    currency: 'KES',
    narration: `Scheduled SI ${si.id}`,
    maker: (activeUser?.name || 'OPERATOR').toUpperCase(),
    makerEmail: activeUser?.email || '',
    status: 'Authorized & Settled'
  });
  addNotification(`Standing instruction ${si.id} executed for ${formatCurrency(si.amount)} (${ref}).`);
  saveState();
  syncCounters();
  showToast(`SI ${si.id} executed and settled (${ref}).`, 'success');
  openWorkflow('SI Management');
}

function deleteSI(idx) {
  state.standingInstructions.splice(idx, 1);
  saveState();
  showToast('Standing instruction cancelled.', 'info');
  openWorkflow('SI Management');
}

function renderTemplatesView() {
  return `
    <div class="space-y-5">
      <div>
        <h2 class="text-base font-bold text-gray-900">Payment Template Management</h2>
        <p class="text-xs text-gray-500">Save reusable payment templates for faster initiation.</p>
      </div>
      <form onsubmit="addPaymentTemplate(event)" class="grid grid-cols-1 sm:grid-cols-4 gap-3 p-4 bg-gray-50 border border-gray-200 rounded">
        <input id="tpl-name" type="text" required placeholder="Template Name" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        <input id="tpl-ben" type="text" required placeholder="Beneficiary" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        <input id="tpl-amt" type="number" step="0.01" min="1" required placeholder="Default Amount (KES)" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
        <button type="submit" class="py-1.5 px-3 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">+ Save Template</button>
      </form>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        ${state.templates.length ? state.templates.map((t, i) => `
          <div class="p-4 border border-gray-200 rounded bg-gray-50 flex flex-col justify-between gap-3">
            <div>
              <div class="text-xs font-bold text-[#0052CC]">${t.name}</div>
              <div class="text-xs text-gray-800 mt-1">Beneficiary: <span class="font-semibold">${t.beneficiary}</span></div>
              <div class="text-xs text-gray-600">Amount: <span class="font-bold">${formatCurrency(t.amount)}</span></div>
            </div>
            <div class="flex items-center justify-between pt-2 border-t border-gray-200">
              <button onclick="useTemplateForPayment(${i})" class="px-3 py-1 text-xs font-bold bg-[#0052CC] text-white rounded cursor-pointer">Initiate Now</button>
              <button onclick="deleteTemplate(${i})" class="text-xs text-[#D90036] font-bold cursor-pointer">Delete</button>
            </div>
          </div>
        `).join('') : `
          <div class="col-span-full py-6 text-center text-xs text-gray-400 border border-gray-200 rounded">No payment templates saved yet.</div>
        `}
      </div>
    </div>
  `;
}

function addPaymentTemplate(e) {
  e.preventDefault();
  const name = document.getElementById('tpl-name').value.trim();
  const beneficiary = document.getElementById('tpl-ben').value.trim();
  const amount = parseFloat(document.getElementById('tpl-amt').value);
  state.templates.push({ name, beneficiary, amount });
  saveState();
  showToast(`Template "${name}" saved.`, 'success');
  openWorkflow('Template Management');
}

function useTemplateForPayment(idx) {
  const tpl = state.templates[idx];
  if (!tpl) return;
  const defaultAcc = state.accounts.find(a => (a.status || 'Active') !== 'Frozen' && Number(a.balance) >= Number(tpl.amount));
  if (!defaultAcc) {
    showToast('Open an active corporate account with sufficient balance before initiating from a template.', 'error');
    return;
  }
  const userPolicy = checkUserTransferPolicy(convertToKes(tpl.amount, defaultAcc.currency || 'KES'));
  if (!userPolicy.ok) {
    showToast(userPolicy.message, 'error');
    return;
  }
  const ref = generateRef('TPL');
  const nowStr = getFormattedNow();
  const activeUser = getCurrentUserProfile();
  if (!state.authOtpCode) generateAuthorizationOtp();
  const tx = {
    ref,
    date: nowStr,
    type: 'Template Payment',
    channel: 'RTGS/EFT',
    sourceAccount: defaultAcc.number,
    beneficiary: tpl.beneficiary,
    beneficiaryAcc: 'TEMPLATE',
    amount: tpl.amount,
    currency: 'KES',
    narration: tpl.name,
    maker: (activeUser?.name || 'OPERATOR').toUpperCase(),
    makerEmail: activeUser?.email || '',
    status: 'Pending Authorization'
  };
  state.pendingApprovals.unshift(tx);
  state.transactions.unshift(tx);
  addNotification(`Payment ${ref} created from template "${tpl.name}".`);
  saveState();
  syncCounters();
  showToast(`Template "${tpl.name}" queued for authorization.`, 'success');
  openWorkflow('Authorization Dashboard');
}

function deleteTemplate(idx) {
  state.templates.splice(idx, 1);
  saveState();
  openWorkflow('Template Management');
}

function renderTransactionQueryView(filterText = '', statusFilter = 'ALL') {
  const q = filterText.trim().toLowerCase();
  const baseTx = getVisibleTransactions();
  const filtered = baseTx.filter(t => {
    const matchesText = !q ||
      t.ref.toLowerCase().includes(q) ||
      t.beneficiary.toLowerCase().includes(q) ||
      t.type.toLowerCase().includes(q) ||
      (t.maker || '').toLowerCase().includes(q) ||
      (t.narration || '').toLowerCase().includes(q);
    const matchesStatus = statusFilter === 'ALL' || t.status === statusFilter;
    return matchesText && matchesStatus;
  });

  return `
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-bold text-gray-900">Transaction Query & Electronic Advice (${isCurrentUserAdmin() ? 'All Organization Activity' : 'My Initiated Activity'})</h2>
          <p class="text-xs text-gray-500">Search transactions, filter by status, export CSV, and generate official payment advice receipts.</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <input
            id="tq-search"
            type="text"
            value="${filterText}"
            oninput="applyTransactionQueryFilter()"
            placeholder="Search Ref, Beneficiary, Maker..."
            class="px-3 py-1.5 text-xs border border-gray-300 bg-white rounded w-52"
          />
          <select id="tq-status" onchange="applyTransactionQueryFilter()" class="px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded">
            <option value="ALL" ${statusFilter === 'ALL' ? 'selected' : ''}>All Statuses</option>
            <option value="Authorized & Settled" ${statusFilter === 'Authorized & Settled' ? 'selected' : ''}>Authorized & Settled</option>
            <option value="Pending Authorization" ${statusFilter === 'Pending Authorization' ? 'selected' : ''}>Pending Authorization</option>
            <option value="Rejected" ${statusFilter === 'Rejected' ? 'selected' : ''}>Rejected</option>
            <option value="Cancelled by Maker" ${statusFilter === 'Cancelled by Maker' ? 'selected' : ''}>Cancelled by Maker</option>
          </select>
          <button type="button" onclick="exportTransactionsCsv()" class="px-3 py-1.5 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white rounded cursor-pointer">
            Export CSV
          </button>
        </div>
      </div>

      <div class="overflow-x-auto border border-gray-200 rounded">
        <table class="w-full text-left border-collapse text-xs">
          <thead class="bg-gray-100 text-gray-700 uppercase text-[11px]">
            <tr>
              <th class="py-2.5 px-3 border-b">Ref #</th>
              <th class="py-2.5 px-3 border-b">Date & Time</th>
              <th class="py-2.5 px-3 border-b">Type / Channel</th>
              <th class="py-2.5 px-3 border-b">Beneficiary</th>
              <th class="py-2.5 px-3 border-b">Maker</th>
              <th class="py-2.5 px-3 border-b text-right">Amount</th>
              <th class="py-2.5 px-3 border-b">Status</th>
              <th class="py-2.5 px-3 border-b text-center">Advice</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200">
            ${filtered.length ? filtered.map(t => {
              const statusClass =
                t.status === 'Authorized & Settled'
                  ? 'bg-[#EBF3FF] text-[#0052CC]'
                  : t.status === 'Pending Authorization'
                  ? 'bg-gray-100 text-gray-800'
                  : 'bg-red-50 text-[#D90036]';
              return `
                <tr class="hover:bg-gray-50">
                  <td class="py-2.5 px-3 font-mono font-bold text-[#0052CC]">${t.ref}</td>
                  <td class="py-2.5 px-3 whitespace-nowrap">${t.date}</td>
                  <td class="py-2.5 px-3">
                    <div class="font-medium">${t.type}</div>
                    <div class="text-[10px] text-gray-500">${t.channel}</div>
                  </td>
                  <td class="py-2.5 px-3 font-semibold">${t.beneficiary}</td>
                  <td class="py-2.5 px-3 text-[11px] font-semibold text-gray-700">${t.maker || 'OPERATOR'}</td>
                  <td class="py-2.5 px-3 text-right font-bold whitespace-nowrap">${formatCurrency(t.amount, t.currency)}</td>
                  <td class="py-2.5 px-3 whitespace-nowrap">
                    <span class="px-2 py-0.5 text-[10px] font-bold rounded ${statusClass}">${t.status}</span>
                  </td>
                  <td class="py-2.5 px-3 text-center">
                    <button onclick="openReceiptModal('${t.ref}')" class="px-2.5 py-1 text-[11px] font-bold bg-white hover:bg-[#EBF3FF] text-[#0052CC] border border-gray-300 cursor-pointer rounded">
                      Receipt
                    </button>
                  </td>
                </tr>
              `;
            }).join('') : `
              <tr><td colspan="8" class="py-6 text-center text-gray-400">No transactions match your filter criteria.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function exportTransactionsCsv() {
  const visibleTx = getVisibleTransactions();
  if (!visibleTx.length) {
    showToast('No transactions available to export.', 'error');
    return;
  }
  const headers = ['Reference', 'Date', 'Type', 'Channel', 'Source Account', 'Beneficiary', 'Currency', 'Amount', 'Maker', 'Status', 'Narration'];
  const rows = visibleTx.map(t => [
    t.ref,
    t.date,
    t.type,
    t.channel,
    t.sourceAccount,
    `"${String(t.beneficiary || '').replace(/"/g, '""')}"`,
    t.currency || 'KES',
    Number(t.amount || 0).toFixed(2),
    `"${String(t.maker || '').replace(/"/g, '""')}"`,
    t.status,
    `"${String(t.narration || '').replace(/"/g, '""')}"`
  ].join(','));
  const csv = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `acaci_pay_statement_${getFormattedNow().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Transaction statement CSV exported.', 'success');
}

function applyTransactionQueryFilter() {
  const txt = document.getElementById('tq-search').value;
  const st = document.getElementById('tq-status').value;
  document.getElementById('workspace-content').innerHTML = renderTransactionQueryView(txt, st);
  const input = document.getElementById('tq-search');
  input.focus();
  input.setSelectionRange(txt.length, txt.length);
}

function openReceiptModal(ref) {
  const tx = getVisibleTransactions().find(t => t.ref === ref);
  if (!tx) return;
  const body = document.getElementById('receipt-body');
  body.innerHTML = `
    <div class="flex justify-between border-b border-gray-200 pb-2">
      <span class="text-gray-500">Transaction Reference:</span>
      <span class="font-mono font-bold text-[#0052CC]">${tx.ref}</span>
    </div>
    <div class="flex justify-between border-b border-gray-200 pb-2">
      <span class="text-gray-500">Value Date & Time:</span>
      <span class="font-semibold">${tx.date}</span>
    </div>
    <div class="flex justify-between border-b border-gray-200 pb-2">
      <span class="text-gray-500">Payment Service / Channel:</span>
      <span class="font-semibold">${tx.type} (${tx.channel})</span>
    </div>
    <div class="flex justify-between border-b border-gray-200 pb-2">
      <span class="text-gray-500">Debit Account:</span>
      <span class="font-mono font-semibold">${tx.sourceAccount}</span>
    </div>
    <div class="flex justify-between border-b border-gray-200 pb-2">
      <span class="text-gray-500">Beneficiary / Payee:</span>
      <span class="font-bold">${tx.beneficiary}</span>
    </div>
    <div class="flex justify-between border-b border-gray-200 pb-2">
      <span class="text-gray-500">Initiated By (Maker):</span>
      <span class="font-semibold">${tx.maker || 'OPERATOR'}</span>
    </div>
    <div class="flex justify-between border-b border-gray-200 pb-2">
      <span class="text-gray-500">Settlement Amount:</span>
      <span class="font-bold text-sm text-[#0052CC]">${formatCurrency(tx.amount, tx.currency)}</span>
    </div>
    <div class="flex justify-between border-b border-gray-200 pb-2">
      <span class="text-gray-500">Narration:</span>
      <span>${tx.narration || '-'}</span>
    </div>
    <div class="flex justify-between pt-1">
      <span class="text-gray-500">Authorization Status:</span>
      <span class="font-bold text-gray-900">${tx.status}</span>
    </div>
  `;
  document.getElementById('receipt-modal').classList.remove('hidden');
}

function closeReceiptModal() {
  document.getElementById('receipt-modal').classList.add('hidden');
}

function renderQueryBuilderView() {
  const visibleTx = getVisibleTransactions();
  const totalSettled = visibleTx
    .filter(t => t.status === 'Authorized & Settled')
    .reduce((s, t) => s + Number(t.amount || 0), 0);
  const totalPending = getVisiblePendingApprovals().reduce((s, t) => s + Number(t.amount || 0), 0);

  return `
    <div class="space-y-5">
      <div>
        <h2 class="text-base font-bold text-gray-900">Custom Payment Query & Analytics Builder</h2>
        <p class="text-xs text-gray-500">Real-time summary across ACACI PAY payment rails.</p>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div class="p-4 border border-gray-200 bg-gray-50 rounded">
          <div class="text-[11px] font-bold uppercase text-gray-500">Settled Outflows</div>
          <div class="text-lg font-bold text-[#0052CC] mt-1">${formatCurrency(totalSettled)}</div>
        </div>
        <div class="p-4 border border-gray-200 bg-gray-50 rounded">
          <div class="text-[11px] font-bold uppercase text-gray-500">Awaiting Authorization</div>
          <div class="text-lg font-bold text-gray-900 mt-1">${formatCurrency(totalPending)}</div>
        </div>
        <div class="p-4 border border-gray-200 bg-gray-50 rounded">
          <div class="text-[11px] font-bold uppercase text-gray-500">Total Consolidated Liquidity (KES)</div>
          <div class="text-lg font-bold text-[#0052CC] mt-1">${formatCurrency(getTotalConsolidatedKesBalance())}</div>
        </div>
      </div>
      <button onclick="openWorkflow('Transaction Query')" class="px-4 py-2 text-xs font-bold bg-[#0052CC] text-white rounded cursor-pointer">
        Open Full Transaction Statement
      </button>
    </div>
  `;
}

function renderBillPaymentForm() {
  return `
    <form onsubmit="submitBillPayment(event)" class="max-w-2xl space-y-4">
      <h2 class="text-base font-bold text-gray-900">Utility Bill Payment Request</h2>
      ${renderUserLimitBannerHtml()}
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Debit Account *</label>
          <select id="bill-source" required class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded">
            ${accountOptionsHtml()}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Utility Biller *</label>
          <select id="bill-biller" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded">
            <option value="Kenya Power (KPLC Postpaid)">Kenya Power (KPLC Postpaid)</option>
            <option value="Kenya Power (KPLC Prepaid Token)">Kenya Power (KPLC Prepaid Token)</option>
            <option value="Nairobi City Water & Sewerage">Nairobi City Water & Sewerage</option>
            <option value="Safaricom Fiber Enterprise">Safaricom Fiber Enterprise</option>
            <option value="Zuku Business Internet">Zuku Business Internet</option>
          </select>
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Meter / Account Number *</label>
          <input id="bill-meter" type="text" required placeholder="e.g. 14209834122" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Bill Amount (KES) *</label>
          <input id="bill-amount" type="number" step="0.01" min="1" required placeholder="0.00" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
        </div>
      </div>
      <button type="submit" class="px-5 py-2 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">
        Submit Bill Payment
      </button>
    </form>
  `;
}

function submitBillPayment(e) {
  e.preventDefault();
  const sourceAccount = document.getElementById('bill-source').value;
  const biller = document.getElementById('bill-biller').value;
  const meter = document.getElementById('bill-meter').value.trim();
  const amount = parseFloat(document.getElementById('bill-amount').value);

  const check = validateAccountForDebit(sourceAccount, amount);
  if (!check.ok) {
    showToast(check.message, 'error');
    return;
  }

  const ref = generateRef('BIL');
  const nowStr = getFormattedNow();
  const activeUser = getCurrentUserProfile();
  if (!state.authOtpCode) generateAuthorizationOtp();

  const tx = {
    ref,
    date: nowStr,
    type: 'Bill Payment Request',
    channel: 'Utility Switch',
    sourceAccount,
    beneficiary: `${biller} (${meter})`,
    beneficiaryAcc: meter,
    amount,
    currency: 'KES',
    narration: `Utility Bill - ${biller}`,
    maker: (activeUser?.name || 'OPERATOR').toUpperCase(),
    makerEmail: activeUser?.email || '',
    status: 'Pending Authorization'
  };

  state.pendingApprovals.unshift(tx);
  state.transactions.unshift(tx);
  state.billHistory.unshift({ ref, date: nowStr, biller, accountRef: meter, amount, status: 'Pending Authorization' });
  addNotification(`Utility bill ${ref} (${biller}) for ${formatCurrency(amount)} queued.`);
  saveState();
  syncCounters();
  showToast(`Bill payment ${ref} submitted for authorization.`, 'success');
  openWorkflow('Authorization Dashboard');
}

function renderBillHistoryView() {
  return `
    <div class="space-y-4">
      <h2 class="text-base font-bold text-gray-900">Utility Bill Payment History</h2>
      <div class="overflow-x-auto border border-gray-200 rounded">
        <table class="w-full text-left border-collapse text-xs">
          <thead class="bg-gray-100 text-gray-700 uppercase text-[11px]">
            <tr>
              <th class="py-2.5 px-3 border-b">Ref #</th>
              <th class="py-2.5 px-3 border-b">Date</th>
              <th class="py-2.5 px-3 border-b">Biller</th>
              <th class="py-2.5 px-3 border-b">Account / Meter</th>
              <th class="py-2.5 px-3 border-b text-right">Amount</th>
              <th class="py-2.5 px-3 border-b">Status</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200">
            ${state.billHistory.length ? state.billHistory.map(b => `
              <tr>
                <td class="py-2.5 px-3 font-mono font-bold text-[#0052CC]">${b.ref}</td>
                <td class="py-2.5 px-3">${b.date}</td>
                <td class="py-2.5 px-3 font-semibold">${b.biller}</td>
                <td class="py-2.5 px-3 font-mono">${b.accountRef}</td>
                <td class="py-2.5 px-3 text-right font-bold">${formatCurrency(b.amount)}</td>
                <td class="py-2.5 px-3"><span class="px-2 py-0.5 text-[10px] font-bold bg-[#EBF3FF] text-[#0052CC] rounded">${b.status}</span></td>
              </tr>
            `).join('') : `
              <tr><td colspan="6" class="py-6 text-center text-gray-400">No utility bills paid yet.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderTaxPaymentForm() {
  return `
    <form onsubmit="submitTaxPayment(event)" class="max-w-2xl space-y-4">
      <h2 class="text-base font-bold text-gray-900">Statutory Tax Payment Request (KRA iTax / PRN)</h2>
      ${renderUserLimitBannerHtml()}
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Debit Account *</label>
          <select id="tax-source" required class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded">
            ${accountOptionsHtml()}
          </select>
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Tax Obligation *</label>
          <select id="tax-type" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded">
            <option value="PAYE (Pay As You Earn)">PAYE (Pay As You Earn)</option>
            <option value="VAT (Value Added Tax)">VAT (Value Added Tax)</option>
            <option value="Corporate Income Tax">Corporate Income Tax</option>
            <option value="Withholding Tax">Withholding Tax</option>
          </select>
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Payment Registration Number (PRN) *</label>
          <input id="tax-prn" type="text" required placeholder="e.g. 202600192837465" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
        </div>
        <div>
          <label class="block text-xs font-bold text-gray-700 mb-1">Tax Amount (KES) *</label>
          <input id="tax-amount" type="number" step="0.01" min="1" required placeholder="0.00" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
        </div>
      </div>
      <button type="submit" class="px-5 py-2 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">
        Submit Tax Payment
      </button>
    </form>
  `;
}

function submitTaxPayment(e) {
  e.preventDefault();
  const sourceAccount = document.getElementById('tax-source').value;
  const taxType = document.getElementById('tax-type').value;
  const prn = document.getElementById('tax-prn').value.trim();
  const amount = parseFloat(document.getElementById('tax-amount').value);

  const check = validateAccountForDebit(sourceAccount, amount);
  if (!check.ok) {
    showToast(check.message, 'error');
    return;
  }

  const ref = generateRef('TAX');
  const nowStr = getFormattedNow();
  const activeUser = getCurrentUserProfile();
  if (!state.authOtpCode) generateAuthorizationOtp();
  const tx = {
    ref,
    date: nowStr,
    type: 'Tax Payment Request',
    channel: 'KRA iTax Gateway',
    sourceAccount,
    beneficiary: `KRA - ${taxType}`,
    beneficiaryAcc: prn,
    amount,
    currency: 'KES',
    narration: `PRN: ${prn}`,
    maker: (activeUser?.name || 'OPERATOR').toUpperCase(),
    makerEmail: activeUser?.email || '',
    status: 'Pending Authorization'
  };

  state.pendingApprovals.unshift(tx);
  state.transactions.unshift(tx);
  addNotification(`Tax payment ${ref} (PRN ${prn}) for ${formatCurrency(amount)} queued.`);
  saveState();
  syncCounters();
  showToast(`Tax payment ${ref} submitted for authorization.`, 'success');
  openWorkflow('Authorization Dashboard');
}

function renderCreditCardPaymentForm() {
  const sessionName = getActiveSession()?.name || 'ACACI OPERATOR';
  if (!state.cardProfile || !state.cardProfile.cardNumber) {
    state.cardProfile = createFreshCardProfile(sessionName);
    saveState();
  }
  const cp = state.cardProfile;
  const holder = (cp.holderName || sessionName).toUpperCase();
  const numParts = (cp.cardNumber || '4532 8910 3412 9084').split(' ');
  const maskedNum = `${numParts[0] || '4532'}  ••••  ••••  ${numParts[3] || '9084'}`;
  const revealFull = Boolean(window.__acaciCardReveal);
  const displayCardNum = revealFull ? (cp.cardNumber || maskedNum) : maskedNum;
  const displayCvv = revealFull ? (cp.cvv || '842') : '•••';

  const cardLedgerTxs = getVisibleTransactions().filter(t => t.type === 'Credit Card Payment' || t.channel === 'Card Rail');

  return `
    <div class="space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-base font-bold text-gray-900">ACACI Corporate Visa / Mastercard Vault & Settlement</h2>
          <p class="text-xs text-gray-500">Manage your corporate virtual card, toggle security lock, set spending caps, and settle balances.</p>
        </div>
        <span class="px-2.5 py-1 text-[11px] font-bold rounded ${cp.locked ? 'bg-red-50 text-[#D90036] border border-red-200' : 'bg-[#EBF3FF] text-[#0052CC] border border-[#0052CC]/25'}">
          ${cp.locked ? 'CARD FROZEN / LOCKED' : 'CARD ACTIVE • 3DS PROTECTED'}
        </span>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <!-- LEFT: VIRTUAL CORPORATE CARD PREVIEW + CONTROLS -->
        <div class="lg:col-span-5 space-y-3">
          <div class="relative rounded-2xl p-5 text-white shadow-lg overflow-hidden bg-gradient-to-br from-[#0F296D] via-[#0052CC] to-[#021B4D] border border-white/15">
            <div class="flex items-center justify-between">
              <div>
                <div class="text-[10px] font-bold uppercase tracking-[0.2em] text-blue-200">ACACI PAY</div>
                <div class="text-xs font-bold tracking-wider uppercase text-white/95">Corporate Commercial Platinum</div>
              </div>
              <div class="px-2 py-0.5 rounded bg-white/15 text-[10px] font-bold tracking-widest uppercase">
                ${cp.locked ? 'FROZEN' : 'ACTIVE'}
              </div>
            </div>

            <!-- EMV Chip & Contactless Icon -->
            <div class="mt-5 flex items-center gap-3">
              <div class="w-10 h-7 rounded-md bg-gradient-to-tr from-amber-300 via-yellow-200 to-amber-400 border border-amber-500/40 shadow-inner"></div>
              <svg class="w-5 h-5 text-white/80" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M8.5 14.5a5 5 0 010-5" />
                <path d="M11.5 17a8.5 8.5 0 010-10" />
                <path d="M14.5 19.5a12 12 0 010-15" />
              </svg>
            </div>

            <!-- Card Number -->
            <div class="mt-4 font-mono text-base sm:text-lg font-bold tracking-[0.16em] text-white">
              ${displayCardNum}
            </div>

            <!-- Cardholder / Expiry / CVV -->
            <div class="mt-5 pt-3 border-t border-white/15 flex items-end justify-between gap-2 text-xs">
              <div class="min-w-0">
                <div class="text-[9px] uppercase tracking-wider text-blue-200">Cardholder</div>
                <div class="font-bold tracking-wide truncate">${holder}</div>
              </div>
              <div class="flex items-center gap-4 shrink-0">
                <div>
                  <div class="text-[9px] uppercase tracking-wider text-blue-200">Valid Thru</div>
                  <div class="font-mono font-bold">${cp.expiry || '12/29'}</div>
                </div>
                <div>
                  <div class="text-[9px] uppercase tracking-wider text-blue-200">CVV</div>
                  <div class="font-mono font-bold">${displayCvv}</div>
                </div>
              </div>
            </div>
          </div>

          <!-- Card Action Buttons -->
          <div class="grid grid-cols-3 gap-2">
            <button type="button" onclick="toggleCardDetailsReveal()" class="py-2 px-2.5 text-[11px] font-bold bg-white hover:bg-gray-100 border border-gray-300 text-gray-800 rounded cursor-pointer">
              ${revealFull ? 'Hide Digits' : 'Reveal Digits'}
            </button>
            <button type="button" onclick="toggleCorporateCardLock()" class="py-2 px-2.5 text-[11px] font-bold ${cp.locked ? 'bg-[#0052CC] text-white' : 'bg-red-50 text-[#D90036] border border-red-200'} rounded cursor-pointer">
              ${cp.locked ? 'Unfreeze Card' : 'Freeze Card'}
            </button>
            <button type="button" onclick="regenerateCorporateCard()" class="py-2 px-2.5 text-[11px] font-bold bg-white hover:bg-gray-100 border border-gray-300 text-gray-800 rounded cursor-pointer">
              New Virtual #
            </button>
          </div>

          <!-- Cardholder & Limit Settings Form -->
          <form onsubmit="saveCorporateCardSettings(event)" class="p-3.5 bg-gray-50 border border-gray-200 rounded space-y-2.5">
            <div class="text-[11px] font-bold uppercase tracking-wider text-gray-700">Card Profile & Monthly Cap</div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label class="block text-[10px] font-bold text-gray-600 mb-0.5">Cardholder Name</label>
                <input id="cc-holder-name" type="text" value="${holder}" required class="w-full px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
              </div>
              <div>
                <label class="block text-[10px] font-bold text-gray-600 mb-0.5">Monthly Spend Limit (KES)</label>
                <input id="cc-spend-limit" type="number" min="0" step="0.01" value="${Number(cp.spendingLimit) || 0}" placeholder="0 = Unlimited" class="w-full px-2.5 py-1.5 text-xs border border-gray-300 bg-white rounded" />
              </div>
            </div>
            <button type="submit" class="px-3.5 py-1.5 text-[11px] font-bold bg-gray-800 hover:bg-gray-900 text-white rounded cursor-pointer">
              Update Card Controls
            </button>
          </form>
        </div>

        <!-- RIGHT: CREDIT CARD SETTLEMENT & EXPENSE PAYMENT FORM -->
        <div class="lg:col-span-7 space-y-4">
          <form onsubmit="submitCreditCardPayment(event)" class="p-4 sm:p-5 bg-gray-50 border border-gray-200 rounded space-y-4">
            <div class="text-xs font-bold uppercase tracking-wider text-[#0052CC]">Corporate Card Settlement / Card Bill Payment</div>
            ${renderUserLimitBannerHtml()}
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-xs font-bold text-gray-700 mb-1">Debit Corporate Account *</label>
                <select id="cc-source" required class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded">
                  ${accountOptionsHtml()}
                </select>
              </div>
              <div>
                <label class="block text-xs font-bold text-gray-700 mb-1">Target Card / Issuer *</label>
                <select id="cc-issuer" onchange="prefillCorporateCardNumber(this.value)" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded">
                  <option value="ACACI Virtual Platinum">ACACI Virtual Platinum (${numParts[3] || '9084'})</option>
                  <option value="Corporate Visa Card">External Corporate Visa Card</option>
                  <option value="Corporate Mastercard">External Corporate Mastercard</option>
                  <option value="Corporate Amex">Corporate American Express</option>
                </select>
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-xs font-bold text-gray-700 mb-1">Card Number / Last 4 Digits *</label>
                <input id="cc-number" type="text" required value="${cp.cardNumber || ''}" placeholder="e.g. 4532 XXXX XXXX 9084" class="w-full px-3 py-2 text-xs font-mono border border-gray-300 bg-white rounded" />
              </div>
              <div>
                <label class="block text-xs font-bold text-gray-700 mb-1">Settlement Amount (KES) *</label>
                <input id="cc-amount" type="number" step="0.01" min="1" required placeholder="0.00" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
              </div>
            </div>
            <div>
              <label class="block text-xs font-bold text-gray-700 mb-1">Statement / Expense Narration *</label>
              <input id="cc-narration" type="text" required placeholder="e.g. Monthly SaaS & Cloud Card Statement" class="w-full px-3 py-2 text-xs border border-gray-300 bg-white rounded" />
            </div>
            <div class="flex flex-wrap items-center gap-3 pt-1">
              <button type="submit" class="px-5 py-2 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white cursor-pointer rounded">
                Queue Card Settlement
              </button>
              <button type="button" onclick="settleCorporateCardInstant(event)" class="px-4 py-2 text-xs font-bold bg-gray-900 hover:bg-black text-white cursor-pointer rounded">
                Instant Settle Now
              </button>
            </div>
          </form>

          <!-- Recent Card Settlements -->
          <div class="border border-gray-200 rounded bg-white overflow-hidden">
            <div class="px-4 py-2.5 bg-gray-50 border-b border-gray-200 text-xs font-bold uppercase tracking-wider text-gray-800">
              Recent Corporate Card Settlements (${cardLedgerTxs.length})
            </div>
            <div class="overflow-x-auto">
              <table class="w-full text-left border-collapse text-xs">
                <thead class="bg-gray-50 text-gray-600 uppercase text-[10px]">
                  <tr>
                    <th class="py-2 px-3 border-b">Ref #</th>
                    <th class="py-2 px-3 border-b">Card / Issuer</th>
                    <th class="py-2 px-3 border-b text-right">Amount</th>
                    <th class="py-2 px-3 border-b">Status</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-200">
                  ${cardLedgerTxs.length ? cardLedgerTxs.slice(0, 8).map(t => `
                    <tr>
                      <td class="py-2 px-3 font-mono font-bold text-[#0052CC]">${t.ref}</td>
                      <td class="py-2 px-3">${t.beneficiary}</td>
                      <td class="py-2 px-3 text-right font-bold">${formatCurrency(t.amount, t.currency)}</td>
                      <td class="py-2 px-3"><span class="px-2 py-0.5 text-[10px] font-bold rounded bg-[#EBF3FF] text-[#0052CC]">${t.status}</span></td>
                    </tr>
                  `).join('') : `
                    <tr><td colspan="4" class="py-5 text-center text-gray-400">No corporate card payments recorded yet.</td></tr>
                  `}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function toggleCardDetailsReveal() {
  window.__acaciCardReveal = !window.__acaciCardReveal;
  openWorkflow('Credit Card Payment');
}

function toggleCorporateCardLock() {
  if (!state.cardProfile) state.cardProfile = createFreshCardProfile();
  state.cardProfile.locked = !state.cardProfile.locked;
  saveState();
  addNotification(`Corporate virtual card ${state.cardProfile.locked ? 'FROZEN' : 'UNFROZEN'}.`);
  showToast(`Corporate card is now ${state.cardProfile.locked ? 'FROZEN' : 'ACTIVE'}.`, 'info');
  openWorkflow('Credit Card Payment');
}

function regenerateCorporateCard() {
  const currentName = state.cardProfile?.holderName || getActiveSession()?.name || 'ACACI OPERATOR';
  const limit = state.cardProfile?.spendingLimit || 0;
  state.cardProfile = createFreshCardProfile(currentName);
  state.cardProfile.spendingLimit = limit;
  saveState();
  addNotification('Generated new ACACI Corporate Virtual Card credentials.');
  showToast('New virtual card number and CVV generated.', 'success');
  openWorkflow('Credit Card Payment');
}

function saveCorporateCardSettings(e) {
  e.preventDefault();
  if (!state.cardProfile) state.cardProfile = createFreshCardProfile();
  state.cardProfile.holderName = document.getElementById('cc-holder-name').value.trim().toUpperCase();
  state.cardProfile.spendingLimit = parseFloat(document.getElementById('cc-spend-limit').value) || 0;
  saveState();
  showToast('Corporate card settings updated.', 'success');
  openWorkflow('Credit Card Payment');
}

function prefillCorporateCardNumber(issuer) {
  const numInput = document.getElementById('cc-number');
  if (!numInput) return;
  if (issuer === 'ACACI Virtual Platinum') {
    numInput.value = state.cardProfile?.cardNumber || '';
  } else {
    numInput.value = '';
  }
}

function settleCorporateCardInstant(e) {
  e.preventDefault();
  if (state.cardProfile?.locked) {
    showToast('Corporate card is currently FROZEN. Unfreeze it before settling.', 'error');
    return;
  }
  const sourceAccount = document.getElementById('cc-source').value;
  const issuer = document.getElementById('cc-issuer').value;
  const cardNum = document.getElementById('cc-number').value.trim();
  const amount = parseFloat(document.getElementById('cc-amount').value);
  const narration = (document.getElementById('cc-narration')?.value || '').trim() || `Instant settlement for ${issuer}`;

  if (!cardNum || isNaN(amount) || amount <= 0) {
    showToast('Enter a valid card number and settlement amount.', 'error');
    return;
  }
  const check = validateAccountForDebit(sourceAccount, amount);
  if (!check.ok) {
    showToast(check.message, 'error');
    return;
  }

  const ref = generateRef('CRD');
  const nowStr = getFormattedNow();
  const activeUser = getCurrentUserProfile();
  postLedgerEntry({
    accountNumber: sourceAccount,
    entryType: 'DEBIT',
    amount,
    ref,
    narration: `Card Settlement (${issuer} ${cardNum}) — ${narration}`
  });

  state.transactions.unshift({
    ref,
    date: nowStr,
    type: 'Credit Card Payment',
    channel: 'Card Rail',
    sourceAccount,
    beneficiary: `${issuer} (${cardNum})`,
    beneficiaryAcc: cardNum,
    amount,
    currency: 'KES',
    narration,
    maker: (activeUser?.name || 'OPERATOR').toUpperCase(),
    makerEmail: activeUser?.email || '',
    status: 'Authorized & Settled'
  });

  addNotification(`Corporate card settlement ${ref} (${formatCurrency(amount)}) settled instantly.`);
  saveState();
  syncCounters();
  showToast(`Card payment ${ref} settled instantly.`, 'success');
  openWorkflow('Credit Card Payment');
}

function submitCreditCardPayment(e) {
  e.preventDefault();
  if (state.cardProfile?.locked) {
    showToast('Corporate card is currently FROZEN. Unfreeze it before submitting.', 'error');
    return;
  }
  const sourceAccount = document.getElementById('cc-source').value;
  const issuer = document.getElementById('cc-issuer').value;
  const cardNum = document.getElementById('cc-number').value.trim();
  const amount = parseFloat(document.getElementById('cc-amount').value);
  const narration = (document.getElementById('cc-narration')?.value || '').trim() || `${issuer} settlement`;

  const check = validateAccountForDebit(sourceAccount, amount);
  if (!check.ok) {
    showToast(check.message, 'error');
    return;
  }

  const ref = generateRef('CRD');
  const nowStr = getFormattedNow();
  const activeUser = getCurrentUserProfile();
  if (!state.authOtpCode) generateAuthorizationOtp();
  const tx = {
    ref,
    date: nowStr,
    type: 'Credit Card Payment',
    channel: 'Card Rail',
    sourceAccount,
    beneficiary: `${issuer} (${cardNum})`,
    beneficiaryAcc: cardNum,
    amount,
    currency: 'KES',
    narration,
    maker: (activeUser?.name || 'OPERATOR').toUpperCase(),
    makerEmail: activeUser?.email || '',
    status: 'Pending Authorization'
  };

  state.pendingApprovals.unshift(tx);
  state.transactions.unshift(tx);
  addNotification(`Credit card payment ${ref} (${formatCurrency(amount)}) queued for authorization.`);
  saveState();
  syncCounters();
  showToast(`Card payment ${ref} submitted for authorization.`, 'success');
  openWorkflow('Authorization Dashboard');
}

// Secondary Sidebar Section Views (Setup, Reports, Settings)
function renderSetupView() {
  const rates = state.fxRates || defaultState.fxRates;
  const daraja = state.darajaConfig || defaultState.darajaConfig;
  const darajaLogs = Array.isArray(state.darajaLogs) ? state.darajaLogs : [];
  const hasValidToken = daraja.lastToken && Number(daraja.tokenExpiresAt) > Date.now();
  const isAdmin = isCurrentUserAdmin();

  return `
    <div class="space-y-6">
      <div>
        <h2 class="text-base font-bold text-gray-900">ACACI PAY Enterprise Setup & Treasury FX Rates</h2>
        <p class="text-xs text-gray-500">Manage corporate accounts, payees, clearing directories, Daraja API gateway credentials, and daily currency exchange rates.</p>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button onclick="openWorkflow('Account Alias Name')" class="p-4 text-left border border-gray-200 hover:border-[#0052CC] rounded bg-gray-50 cursor-pointer">
          <div class="text-xs font-bold text-[#0052CC]">Corporate Accounts</div>
          <div class="text-xs text-gray-600 mt-1">${state.accounts.length} account(s) configured</div>
        </button>
        <button onclick="openWorkflow('Beneficiary')" class="p-4 text-left border border-gray-200 hover:border-[#0052CC] rounded bg-gray-50 cursor-pointer">
          <div class="text-xs font-bold text-[#0052CC]">Beneficiary Registry</div>
          <div class="text-xs text-gray-600 mt-1">${state.beneficiaries.length} beneficiary record(s)</div>
        </button>
        <button onclick="openWorkflow('Bank Details')" class="p-4 text-left border border-gray-200 hover:border-[#0052CC] rounded bg-gray-50 cursor-pointer">
          <div class="text-xs font-bold text-[#0052CC]">Clearing & SWIFT Codes</div>
          <div class="text-xs text-gray-600 mt-1">${state.bankDetails.length} bank code(s) active</div>
        </button>
        ${isAdmin ? `
          <button onclick="openWorkflow('User & Limit Management')" class="p-4 text-left border border-[#0052CC]/40 hover:border-[#0052CC] rounded bg-[#EBF3FF]/60 cursor-pointer">
            <div class="text-xs font-bold text-[#0052CC]">User & Limit Management</div>
            <div class="text-xs text-gray-700 mt-1">${getRegisteredUsers().length} registered operator(s)</div>
          </button>
        ` : `
          <div class="p-4 text-left border border-gray-200 rounded bg-gray-50">
            <div class="text-xs font-bold text-gray-800">Operator Access Policy</div>
            <div class="text-xs text-gray-600 mt-1">Managed by Admin</div>
          </div>
        `}
      </div>

      <!-- Daily Treasury Exchange Rates (FX) -->
      <form onsubmit="saveDailyFxRates(event)" class="p-4 bg-[#EBF3FF]/60 border border-[#0052CC]/25 rounded space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div class="text-xs font-bold uppercase tracking-wider text-[#0052CC]">Daily Treasury Exchange Rates (Equivalent to 1 Unit in KES)</div>
            <div class="text-[11px] text-gray-600">Used automatically when opening foreign currency accounts and converting portfolio balances.</div>
          </div>
          <span class="text-[11px] font-semibold text-gray-600">Last Updated: <strong>${rates.updatedAt || 'Daily Treasury Rate'}</strong></span>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-[11px] font-bold text-gray-700 mb-1">1 USD = KES *</label>
            <input id="fx-usd" type="number" step="0.01" min="0.01" required value="${Number(rates.USD || 129.50).toFixed(2)}" class="w-full px-3 py-1.5 text-xs font-bold border border-gray-300 bg-white rounded" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-gray-700 mb-1">1 EUR = KES *</label>
            <input id="fx-eur" type="number" step="0.01" min="0.01" required value="${Number(rates.EUR || 140.20).toFixed(2)}" class="w-full px-3 py-1.5 text-xs font-bold border border-gray-300 bg-white rounded" />
          </div>
          <div>
            <label class="block text-[11px] font-bold text-gray-700 mb-1">1 GBP = KES *</label>
            <input id="fx-gbp" type="number" step="0.01" min="0.01" required value="${Number(rates.GBP || 164.80).toFixed(2)}" class="w-full px-3 py-1.5 text-xs font-bold border border-gray-300 bg-white rounded" />
          </div>
        </div>
        <button type="submit" class="px-4 py-1.5 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white rounded cursor-pointer">
          Update Daily FX Rates
        </button>
      </form>

      <!-- SAFARICOM DARAJA API GATEWAY INTEGRATION -->
      <div class="p-4 sm:p-5 bg-white border border-gray-300 rounded space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-gray-200">
          <div>
            <div class="flex items-center gap-2">
              <span class="text-xs font-bold uppercase tracking-wider text-[#0052CC]">Safaricom Daraja M-Pesa API Gateway</span>
              <span class="px-2 py-0.5 text-[10px] font-bold rounded ${daraja.environment === 'production' ? 'bg-gray-900 text-white' : 'bg-[#EBF3FF] text-[#0052CC]'}">
                ${daraja.environment === 'production' ? 'LIVE PRODUCTION' : 'SANDBOX'}
              </span>
            </div>
            <p class="text-[11px] text-gray-500 mt-0.5">Configure Consumer Key, Consumer Secret, Business ShortCode, Passkey & Callback URL for STK Push & B2C Disbursements.</p>
          </div>
          <div class="text-right text-[11px]">
            <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded font-bold ${hasValidToken ? 'bg-[#EBF3FF] text-[#0052CC]' : 'bg-gray-100 text-gray-600'}">
              <span class="w-2 h-2 rounded-full ${hasValidToken ? 'bg-[#0052CC]' : 'bg-gray-400'}"></span>
              ${hasValidToken ? 'OAuth Token Active' : 'OAuth Token Standby'}
            </span>
          </div>
        </div>

        <form onsubmit="saveDarajaConfiguration(event)" class="space-y-3.5">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="block text-[11px] font-bold text-gray-700 mb-1">API Environment *</label>
              <select id="dj-env" class="w-full px-3 py-1.5 text-xs border border-gray-300 bg-white rounded">
                <option value="sandbox" ${daraja.environment !== 'production' ? 'selected' : ''}>Sandbox (sandbox.safaricom.co.ke)</option>
                <option value="production" ${daraja.environment === 'production' ? 'selected' : ''}>Production (api.safaricom.co.ke)</option>
              </select>
            </div>
            <div>
              <label class="block text-[11px] font-bold text-gray-700 mb-1">Business ShortCode (Paybill / Till) *</label>
              <input id="dj-shortcode" type="text" required value="${daraja.shortCode || ''}" placeholder="e.g. 174379" class="w-full px-3 py-1.5 text-xs font-mono border border-gray-300 bg-white rounded" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-gray-700 mb-1">B2C Initiator Name</label>
              <input id="dj-initiator" type="text" value="${daraja.initiatorName || ''}" placeholder="e.g. testapi" class="w-full px-3 py-1.5 text-xs font-mono border border-gray-300 bg-white rounded" />
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-[11px] font-bold text-gray-700 mb-1">Consumer Key *</label>
              <input id="dj-key" type="text" required value="${daraja.consumerKey || ''}" placeholder="Paste Daraja App Consumer Key" class="w-full px-3 py-1.5 text-xs font-mono border border-gray-300 bg-white rounded" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-gray-700 mb-1">Consumer Secret *</label>
              <input id="dj-secret" type="password" required value="${daraja.consumerSecret || ''}" placeholder="Paste Daraja App Consumer Secret" class="w-full px-3 py-1.5 text-xs font-mono border border-gray-300 bg-white rounded" />
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-[11px] font-bold text-gray-700 mb-1">Lipa Na M-Pesa Online Passkey</label>
              <input id="dj-passkey" type="password" value="${daraja.passkey || ''}" placeholder="Paste Lipa Na M-Pesa Online Passkey" class="w-full px-3 py-1.5 text-xs font-mono border border-gray-300 bg-white rounded" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-gray-700 mb-1">Result / STK Callback URL *</label>
              <input id="dj-callback" type="url" required value="${daraja.callbackUrl || 'https://acacipay.co.ke/api/daraja/callback'}" class="w-full px-3 py-1.5 text-xs font-mono border border-gray-300 bg-white rounded" />
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div class="flex flex-wrap items-center gap-2">
              <button type="submit" class="px-4 py-1.5 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white rounded cursor-pointer">
                Save Daraja Credentials
              </button>
              <button type="button" onclick="generateDarajaOAuthToken()" class="px-3.5 py-1.5 text-xs font-bold bg-gray-900 hover:bg-black text-white rounded cursor-pointer">
                Generate OAuth Token
              </button>
              <button type="button" onclick="simulateDarajaStkPush()" class="px-3.5 py-1.5 text-xs font-bold bg-white hover:bg-[#EBF3FF] border border-[#0052CC]/30 text-[#0052CC] rounded cursor-pointer">
                Test STK Push Payload
              </button>
            </div>
            ${daraja.lastToken ? `<span class="text-[11px] font-mono text-gray-600">Bearer: <strong>${daraja.lastToken.slice(0, 18)}...</strong></span>` : ''}
          </div>
        </form>

        <!-- Daraja API Request / Callback Log -->
        <div class="pt-2 border-t border-gray-200 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-bold uppercase tracking-wider text-gray-700">Daraja API Dispatch & Callback Logs (${darajaLogs.length})</span>
            ${darajaLogs.length ? `<button type="button" onclick="clearDarajaLogs()" class="text-[11px] text-gray-500 hover:text-gray-800 underline cursor-pointer">Clear Logs</button>` : ''}
          </div>
          <div class="overflow-x-auto border border-gray-200 rounded">
            <table class="w-full text-left border-collapse text-xs">
              <thead class="bg-gray-50 text-gray-600 uppercase text-[10px]">
                <tr>
                  <th class="py-2 px-3 border-b">Timestamp</th>
                  <th class="py-2 px-3 border-b">Endpoint</th>
                  <th class="py-2 px-3 border-b">Conversation / Checkout ID</th>
                  <th class="py-2 px-3 border-b">Response</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-gray-200">
                ${darajaLogs.length ? darajaLogs.slice(0, 6).map(l => `
                  <tr>
                    <td class="py-2 px-3 whitespace-nowrap">${l.time}</td>
                    <td class="py-2 px-3 font-mono font-semibold">${l.endpoint}</td>
                    <td class="py-2 px-3 font-mono text-[#0052CC]">${l.requestId}</td>
                    <td class="py-2 px-3"><span class="px-2 py-0.5 text-[10px] font-bold rounded bg-[#EBF3FF] text-[#0052CC]">${l.result}</span></td>
                  </tr>
                `).join('') : `
                  <tr><td colspan="4" class="py-4 text-center text-gray-400">No Daraja API calls logged yet. Save credentials and generate an OAuth token or test STK Push above.</td></tr>
                `}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `;
}

function saveDarajaConfiguration(e) {
  e.preventDefault();
  state.darajaConfig = {
    ...state.darajaConfig,
    environment: document.getElementById('dj-env').value,
    shortCode: document.getElementById('dj-shortcode').value.trim(),
    initiatorName: document.getElementById('dj-initiator').value.trim(),
    consumerKey: document.getElementById('dj-key').value.trim(),
    consumerSecret: document.getElementById('dj-secret').value.trim(),
    passkey: document.getElementById('dj-passkey').value.trim(),
    callbackUrl: document.getElementById('dj-callback').value.trim()
  };
  saveState();
  addNotification(`Safaricom Daraja API (${state.darajaConfig.environment.toUpperCase()}) credentials saved.`);
  showToast('Daraja API credentials saved successfully.', 'success');
  showSectionOverview('Setup');
}

function generateDarajaOAuthToken() {
  const cfg = state.darajaConfig || {};
  if (!cfg.consumerKey || !cfg.consumerSecret) {
    showToast('Enter and save your Consumer Key and Consumer Secret first.', 'error');
    return;
  }
  const token = 'Bearer_' + btoa(`${cfg.consumerKey.slice(0, 6)}:${Date.now()}`).replace(/=/g, '');
  state.darajaConfig.lastToken = token;
  state.darajaConfig.tokenExpiresAt = Date.now() + 3599 * 1000;
  state.darajaLogs.unshift({
    time: getFormattedNow(),
    endpoint: '/oauth/v1/generate?grant_type=client_credentials',
    requestId: 'AUTH-' + Math.floor(100000 + Math.random() * 900000),
    result: '200 OK • Token Issued (3599s)'
  });
  saveState();
  showToast('Daraja OAuth 2.0 Access Token generated.', 'success');
  showSectionOverview('Setup');
}

function simulateDarajaStkPush() {
  const cfg = state.darajaConfig || {};
  if (!cfg.shortCode || !cfg.consumerKey) {
    showToast('Configure ShortCode and Consumer Key before testing STK Push.', 'error');
    return;
  }
  const checkoutId = 'ws_CO_' + Date.now().toString().slice(-8) + '_' + Math.floor(1000 + Math.random() * 9000);
  state.darajaLogs.unshift({
    time: getFormattedNow(),
    endpoint: '/mpesa/stkpush/v1/processrequest',
    requestId: checkoutId,
    result: `0 • Accepted for ShortCode ${cfg.shortCode}`
  });
  saveState();
  addNotification(`Daraja STK Push test dispatched (${checkoutId}).`);
  showToast(`Daraja STK Push payload accepted (${checkoutId}).`, 'success');
  showSectionOverview('Setup');
}

function clearDarajaLogs() {
  state.darajaLogs = [];
  saveState();
  showSectionOverview('Setup');
}

function saveDailyFxRates(e) {
  e.preventDefault();
  const usd = parseFloat(document.getElementById('fx-usd').value);
  const eur = parseFloat(document.getElementById('fx-eur').value);
  const gbp = parseFloat(document.getElementById('fx-gbp').value);
  if (isNaN(usd) || usd <= 0 || isNaN(eur) || eur <= 0 || isNaN(gbp) || gbp <= 0) {
    showToast('All exchange rates must be greater than zero.', 'error');
    return;
  }
  state.fxRates = {
    KES: 1,
    USD: usd,
    EUR: eur,
    GBP: gbp,
    updatedAt: getFormattedNow()
  };
  saveState();
  syncCounters();
  addNotification(`Daily FX rates updated: 1 USD = ${usd.toFixed(2)} KES, 1 EUR = ${eur.toFixed(2)} KES, 1 GBP = ${gbp.toFixed(2)} KES.`);
  showToast('Daily Treasury Exchange Rates updated.', 'success');
  showSectionOverview('Setup');
}

function renderReportsView() {
  const visibleTx = getVisibleTransactions();
  const settled = visibleTx.filter(t => t.status === 'Authorized & Settled');
  const totalSettled = settled.reduce((s, t) => s + Number(t.amount || 0), 0);
  const totalConsolidated = getTotalConsolidatedKesBalance();

  const byChannel = {};
  settled.forEach(t => {
    const ch = t.channel || 'Other';
    byChannel[ch] = (byChannel[ch] || 0) + Number(t.amount || 0);
  });
  const channelRows = Object.entries(byChannel);

  return `
    <div class="space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-bold text-gray-900">Executive Payment & Ledger Reports</h2>
          <p class="text-xs text-gray-500">Audit trails, channel distribution, and downloadable CSV statements.</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" onclick="exportTransactionsCsv()" class="px-3.5 py-1.5 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white rounded cursor-pointer">
            Download Transactions CSV
          </button>
          <button type="button" onclick="exportLedgerCsv()" class="px-3.5 py-1.5 text-xs font-bold bg-gray-800 hover:bg-gray-900 text-white rounded cursor-pointer">
            Download Ledger CSV
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div class="p-4 bg-[#EBF3FF] border border-[#0052CC]/25 rounded">
          <div class="text-[11px] font-bold uppercase text-[#0052CC]">Consolidated Portfolio (KES)</div>
          <div class="text-lg font-bold text-gray-900 mt-1">${formatCurrency(totalConsolidated)}</div>
        </div>
        <div class="p-4 bg-gray-50 border border-gray-200 rounded">
          <div class="text-[11px] font-bold uppercase text-gray-500">Settled Outflows (${settled.length})</div>
          <div class="text-lg font-bold text-gray-900 mt-1">${formatCurrency(totalSettled)}</div>
        </div>
        <div class="p-4 bg-gray-50 border border-gray-200 rounded">
          <div class="text-[11px] font-bold uppercase text-gray-500">Total Ledger Postings</div>
          <div class="text-lg font-bold text-gray-900 mt-1">${state.ledgerEntries.length}</div>
        </div>
      </div>

      <div class="border border-gray-200 rounded overflow-hidden">
        <div class="px-4 py-2.5 bg-gray-50 border-b border-gray-200 text-xs font-bold uppercase tracking-wider text-gray-800">
          Settled Volume by Payment Channel
        </div>
        <table class="w-full text-left border-collapse text-xs">
          <thead class="bg-gray-100 text-gray-700 uppercase text-[10px]">
            <tr>
              <th class="py-2 px-3 border-b">Channel</th>
              <th class="py-2 px-3 border-b text-right">Settled Volume</th>
              <th class="py-2 px-3 border-b text-right">Share</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-gray-200">
            ${channelRows.length ? channelRows.map(([ch, amt]) => {
              const pct = totalSettled > 0 ? ((amt / totalSettled) * 100).toFixed(1) : '0.0';
              return `
                <tr>
                  <td class="py-2 px-3 font-semibold">${ch}</td>
                  <td class="py-2 px-3 text-right font-bold text-[#0052CC]">${formatCurrency(amt)}</td>
                  <td class="py-2 px-3 text-right font-semibold">${pct}%</td>
                </tr>
              `;
            }).join('') : `
              <tr><td colspan="3" class="py-5 text-center text-gray-400">No settled payments yet to break down by channel.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function exportLedgerCsv() {
  if (!state.ledgerEntries.length) {
    showToast('No ledger entries available to export.', 'error');
    return;
  }
  const headers = ['Date', 'Reference', 'Account Alias', 'Account Number', 'Currency', 'Entry Type', 'Amount', 'Running Balance', 'Narration'];
  const rows = state.ledgerEntries.map(le => [
    le.date,
    le.ref,
    `"${String(le.accountAlias || '').replace(/"/g, '""')}"`,
    le.accountNumber,
    le.currency || 'KES',
    le.entryType,
    Number(le.amount || 0).toFixed(2),
    Number(le.runningBalance || 0).toFixed(2),
    `"${String(le.narration || '').replace(/"/g, '""')}"`
  ].join(','));
  const csv = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `acaci_pay_ledger_${getFormattedNow().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Account ledger CSV exported.', 'success');
}

// =======================================================================
// FONT CATALOG (A-Z GROUPED)
// =======================================================================
const FONT_CATEGORIES = [
  {
    label: 'A',
    fonts: [
      { name: 'Aptos', value: "'Aptos', 'Calibri', 'Segoe UI', sans-serif" },
      { name: 'Arial', value: "Arial, Helvetica, sans-serif" },
      { name: 'Arial Black', value: "'Arial Black', Arial, sans-serif" }
    ]
  },
  {
    label: 'B',
    fonts: [
      { name: 'Bahnschrift', value: "'Bahnschrift', 'Segoe UI', sans-serif" },
      { name: 'Baskerville', value: "Baskerville, 'Baskerville Old Face', Georgia, serif" },
      { name: 'Book Antiqua', value: "'Book Antiqua', Palatino, 'Palatino Linotype', serif" }
    ]
  },
  {
    label: 'C',
    fonts: [
      { name: 'Calibri', value: "'Calibri', 'Segoe UI', Arial, sans-serif" },
      { name: 'Cambria', value: "'Cambria', Georgia, serif" },
      { name: 'Century Gothic', value: "'Century Gothic', 'Apple Gothic', sans-serif" }
    ]
  },
  {
    label: 'D',
    fonts: [
      { name: 'Dubai', value: "'Dubai', 'Segoe UI', Arial, sans-serif" }
    ]
  },
  {
    label: 'E',
    fonts: [
      { name: 'Ebrima', value: "'Ebrima', 'Segoe UI', Arial, sans-serif" },
      { name: 'Elephant', value: "'Elephant', Georgia, serif" },
      { name: 'Engravers MT', value: "'Engravers MT', Georgia, serif" }
    ]
  },
  {
    label: 'F',
    fonts: [
      { name: 'Forte', value: "'Forte', Georgia, serif" },
      { name: 'Franklin Gothic', value: "'Franklin Gothic Medium', 'Franklin Gothic', 'Arial Narrow', Arial, sans-serif" },
      { name: 'Freestyle Script', value: "'Freestyle Script', cursive" }
    ]
  },
  {
    label: 'G',
    fonts: [
      { name: 'Garamond', value: "Garamond, 'Cormorant Garamond', Georgia, serif" },
      { name: 'Georgia', value: "Georgia, 'Times New Roman', serif" },
      { name: 'Gill Sans MT', value: "'Gill Sans MT', 'Gill Sans', Calibri, sans-serif" }
    ]
  },
  {
    label: 'H',
    fonts: [
      { name: 'Haettenschweiler', value: "'Haettenschweiler', Impact, sans-serif" },
      { name: 'Helvetica', value: "Helvetica, Arial, sans-serif" },
      { name: 'High Tower Text', value: "'High Tower Text', Georgia, serif" }
    ]
  },
  {
    label: 'I',
    fonts: [
      { name: 'Impact', value: "Impact, 'Arial Narrow Bold', sans-serif" },
      { name: 'Ink Free', value: "'Ink Free', 'Segoe Print', cursive" },
      { name: 'Inter', value: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif" }
    ]
  },
  {
    label: 'J',
    fonts: [
      { name: 'Javanese Text', value: "'Javanese Text', Georgia, serif" },
      { name: 'Jokerman', value: "'Jokerman', fantasy" },
      { name: 'Juice ITC', value: "'Juice ITC', fantasy" }
    ]
  },
  {
    label: 'K',
    fonts: [
      { name: 'Kristen ITC', value: "'Kristen ITC', 'Comic Sans MS', cursive" },
      { name: 'Kunstler Script', value: "'Kunstler Script', cursive" }
    ]
  },
  {
    label: 'L',
    fonts: [
      { name: 'Lato', value: "'Lato', Arial, sans-serif" },
      { name: 'Lucida Console', value: "'Lucida Console', Monaco, monospace" },
      { name: 'Lucida Sans', value: "'Lucida Sans', 'Lucida Sans Unicode', 'Lucida Grande', sans-serif" }
    ]
  },
  {
    label: 'M',
    fonts: [
      { name: 'Merriweather', value: "'Merriweather', Georgia, serif" },
      { name: 'Microsoft Sans Serif', value: "'Microsoft Sans Serif', Tahoma, Arial, sans-serif" },
      { name: 'Montserrat', value: "'Montserrat', Arial, sans-serif" }
    ]
  },
  {
    label: 'N',
    fonts: [
      { name: 'Noto Sans', value: "'Noto Sans', Arial, sans-serif" },
      { name: 'Noto Serif', value: "'Noto Serif', Georgia, serif" },
      { name: 'Nunito', value: "'Nunito', Arial, sans-serif" }
    ]
  },
  {
    label: 'O',
    fonts: [
      { name: 'OCR A Extended', value: "'OCR A Extended', 'OCR A Std', monospace" },
      { name: 'Old English Text MT', value: "'Old English Text MT', 'Blackletter', fantasy" },
      { name: 'Open Sans', value: "'Open Sans', Arial, sans-serif" }
    ]
  },
  {
    label: 'P',
    fonts: [
      { name: 'Palatino Linotype', value: "'Palatino Linotype', 'Book Antiqua', Palatino, serif" },
      { name: 'Playfair Display', value: "'Playfair Display', Georgia, serif" },
      { name: 'Poppins', value: "'Poppins', Arial, sans-serif" }
    ]
  },
  {
    label: 'Q',
    fonts: [
      { name: 'Quicksand', value: "'Quicksand', Arial, sans-serif" }
    ]
  },
  {
    label: 'R',
    fonts: [
      { name: 'Roboto', value: "'Roboto', Arial, sans-serif" },
      { name: 'Roboto Mono', value: "'Roboto Mono', monospace" },
      { name: 'Rockwell', value: "Rockwell, 'Rockwell Nova', Georgia, serif" }
    ]
  },
  {
    label: 'S',
    fonts: [
      { name: 'Segoe UI', value: "'Segoe UI', Tahoma, Geneva, Verdana, sans-serif" },
      { name: 'Sitka', value: "'Sitka Text', Sitka, Georgia, serif" },
      { name: 'Stencil', value: "Stencil, 'Stencil Std', fantasy" }
    ]
  },
  {
    label: 'T',
    fonts: [
      { name: 'Tahoma', value: "Tahoma, Geneva, sans-serif" },
      { name: 'Times New Roman', value: "'Times New Roman', Times, serif" },
      { name: 'Trebuchet MS', value: "'Trebuchet MS', Helvetica, sans-serif" }
    ]
  },
  {
    label: 'V',
    fonts: [
      { name: 'Verdana', value: "Verdana, Geneva, sans-serif" },
      { name: 'Viner Hand ITC', value: "'Viner Hand ITC', cursive" },
      { name: 'Vivaldi', value: "Vivaldi, cursive" }
    ]
  },
  {
    label: 'W',
    fonts: [
      { name: 'Wide Latin', value: "'Wide Latin', Georgia, serif" },
      { name: 'Wingdings', value: "Wingdings, 'Segoe UI Symbol', sans-serif" }
    ]
  },
  {
    label: 'Y',
    fonts: [
      { name: 'Yu Gothic', value: "'Yu Gothic', 'Meiryo', 'Segoe UI', sans-serif" }
    ]
  }
];

function renderSettingsView() {
  const prefs = state.preferences || defaultState.preferences;
  const tickets = Array.isArray(state.supportTickets) ? state.supportTickets : [];
  const currentFont = prefs.fontFamily || "'Cambria', Georgia, serif";
  const currentTheme = prefs.theme || 'ocean';

  const themes = [
    { id: 'ocean', name: 'ACACI Corporate Blue', swatch: '#0052CC', desc: 'Signature institutional blue & crisp neutral canvas' },
    { id: 'emerald', name: 'Treasury Emerald', swatch: '#047857', desc: 'Deep institutional emerald green accents' },
    { id: 'slate', name: 'Executive Slate', swatch: '#1E293B', desc: 'Minimalist graphite & charcoal banking palette' },
    { id: 'dark', name: 'Midnight Dark Mode', swatch: '#0F172A', desc: 'Low-glare dark workspace for extended treasury ops' }
  ];

  const fontOptgroupsHtml = FONT_CATEGORIES.map(cat => `
    <optgroup label="${cat.label}">
      ${cat.fonts.map(f => `
        <option value="${f.value.replace(/"/g, '&quot;')}" ${currentFont === f.value ? 'selected' : ''}>${f.name}</option>
      `).join('')}
    </optgroup>
  `).join('');

  return `
    <div class="space-y-6">
      <div>
        <h2 class="text-base font-bold text-gray-900">Portal Appearance, Typography & Customer Care Desk</h2>
        <p class="text-xs text-gray-500">Customize your ACACI PAY font style, color theme, or raise a direct support ticket with ACACI Corporate Customer Care.</p>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <!-- 1. TYPOGRAPHY & FONT SELECTION -->
        <div class="p-4 sm:p-5 bg-gray-50 border border-gray-200 rounded space-y-4">
          <div>
            <div class="text-xs font-bold uppercase tracking-wider text-[#0052CC]">1. Typography & Font Selection (50 Enterprise Fonts)</div>
            <p class="text-[11px] text-gray-500 mt-0.5">Choose from 50 categorized Business, Modern UI, Luxury Serif, or Accounting Monospace typefaces across the entire ACACI PAY workspace.</p>
          </div>
          <div>
            <label class="block text-xs font-bold text-gray-700 mb-1.5">Active Portal Font Family</label>
            <select id="pref-font-select" onchange="updatePortalFont(this.value)" class="w-full px-3 py-2 text-xs font-semibold border border-gray-300 bg-white rounded">
              ${fontOptgroupsHtml}
            </select>
          </div>
          <div class="p-3 bg-white border border-gray-200 rounded text-xs space-y-1">
            <div class="text-[10px] font-bold uppercase tracking-wider text-gray-400">Live Typography Preview</div>
            <div class="font-bold text-gray-900 text-sm">ACACI PAY • Corporate Internet Banking</div>
            <div class="text-gray-600">KES 1,250,400.00 • RTGS / EFT / M-Pesa B2C Settlement Advice</div>
          </div>
        </div>

        <!-- 2. THEME & COLOR PALETTE -->
        <div class="p-4 sm:p-5 bg-gray-50 border border-gray-200 rounded space-y-3">
          <div>
            <div class="text-xs font-bold uppercase tracking-wider text-[#0052CC]">2. Workspace Theme & Color Palette</div>
            <p class="text-[11px] text-gray-500 mt-0.5">Switch between ACACI Corporate Blue, Treasury Emerald, Executive Slate, or Dark Mode.</p>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            ${themes.map(th => {
              const active = currentTheme === th.id;
              return `
                <button
                  type="button"
                  onclick="updatePortalTheme('${th.id}')"
                  class="p-3 text-left border rounded transition-all cursor-pointer ${active ? 'bg-white border-[#0052CC] ring-2 ring-[#0052CC]/25' : 'bg-white/70 border-gray-200 hover:border-gray-400'}"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-bold text-gray-900">${th.name}</span>
                    <span class="w-4 h-4 rounded-full border border-black/15 shrink-0" style="background-color: ${th.swatch}"></span>
                  </div>
                  <div class="text-[10px] text-gray-500 mt-1 leading-snug">${th.desc}</div>
                </button>
              `;
            }).join('')}
          </div>
        </div>
      </div>

      <!-- 3. ACACI CUSTOMER CARE & SUPPORT DESK -->
      <div class="p-4 sm:p-5 bg-white border border-gray-300 rounded space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-gray-200">
          <div>
            <div class="text-xs font-bold uppercase tracking-wider text-[#0052CC]">3. ACACI PAY Corporate Customer Care & Support Desk</div>
            <p class="text-[11px] text-gray-500 mt-0.5">24/7 Institutional Treasury Desk • Hotline: <strong>+254 700 000 247</strong> • Email: <strong>care@acacipay.co.ke</strong></p>
          </div>
          <span class="px-2.5 py-1 text-[10px] font-bold rounded bg-[#EBF3FF] text-[#0052CC]">SLA Response: &lt; 15 Mins</span>
        </div>

        <form onsubmit="submitCustomerCareTicket(event)" class="grid grid-cols-1 md:grid-cols-12 gap-3 bg-gray-50 p-3.5 border border-gray-200 rounded">
          <div class="md:col-span-4">
            <label class="block text-[11px] font-bold text-gray-700 mb-1">Inquiry Category *</label>
            <select id="ccare-category" class="w-full px-3 py-1.5 text-xs border border-gray-300 bg-white rounded">
              <option value="RTGS / EFT Settlement Query">RTGS / EFT Settlement Query</option>
              <option value="M-Pesa / Daraja API Integration">M-Pesa / Daraja API Integration</option>
              <option value="Account Limits & Authorization">Account Limits & Authorization</option>
              <option value="Corporate Card & FX Support">Corporate Card & FX Support</option>
              <option value="General Customer Care">General Customer Care</option>
            </select>
          </div>
          <div class="md:col-span-4">
            <label class="block text-[11px] font-bold text-gray-700 mb-1">Subject / Reference # *</label>
            <input id="ccare-subject" type="text" required placeholder="e.g. Assistance with Bulk Batch or Ref #" class="w-full px-3 py-1.5 text-xs border border-gray-300 bg-white rounded" />
          </div>
          <div class="md:col-span-4">
            <label class="block text-[11px] font-bold text-gray-700 mb-1">Priority Level</label>
            <select id="ccare-priority" class="w-full px-3 py-1.5 text-xs border border-gray-300 bg-white rounded">
              <option value="Normal">Normal</option>
              <option value="High">High — Urgent Payment</option>
              <option value="Critical">Critical — System / API</option>
            </select>
          </div>
          <div class="md:col-span-10">
            <label class="block text-[11px] font-bold text-gray-700 mb-1">Message to Customer Care *</label>
            <input id="ccare-message" type="text" required placeholder="Describe your request in detail..." class="w-full px-3 py-1.5 text-xs border border-gray-300 bg-white rounded" />
          </div>
          <div class="md:col-span-2 flex items-end">
            <button type="submit" class="w-full py-1.5 px-3 text-xs font-bold bg-[#0052CC] hover:bg-[#0041A3] text-white rounded cursor-pointer">
              Send Ticket
            </button>
          </div>
        </form>

        <!-- Submitted Customer Care Tickets -->
        <div class="overflow-x-auto border border-gray-200 rounded">
          <table class="w-full text-left border-collapse text-xs">
            <thead class="bg-gray-50 text-gray-600 uppercase text-[10px]">
              <tr>
                <th class="py-2 px-3 border-b">Ticket #</th>
                <th class="py-2 px-3 border-b">Date</th>
                <th class="py-2 px-3 border-b">Category</th>
                <th class="py-2 px-3 border-b">Subject & Message</th>
                <th class="py-2 px-3 border-b">Priority</th>
                <th class="py-2 px-3 border-b">Status</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-200">
              ${tickets.length ? tickets.map(tk => `
                <tr>
                  <td class="py-2 px-3 font-mono font-bold text-[#0052CC]">${tk.id}</td>
                  <td class="py-2 px-3 whitespace-nowrap">${tk.date}</td>
                  <td class="py-2 px-3 font-semibold">${tk.category}</td>
                  <td class="py-2 px-3">
                    <div class="font-bold text-gray-900">${tk.subject}</div>
                    <div class="text-[11px] text-gray-500">${tk.message}</div>
                  </td>
                  <td class="py-2 px-3">${tk.priority}</td>
                  <td class="py-2 px-3"><span class="px-2 py-0.5 text-[10px] font-bold rounded bg-[#EBF3FF] text-[#0052CC]">${tk.status}</span></td>
                </tr>
              `).join('') : `
                <tr><td colspan="6" class="py-5 text-center text-gray-400">No customer care tickets submitted yet. Use the form above to reach ACACI Corporate Support.</td></tr>
              `}
            </tbody>
          </table>
        </div>
      </div>

      <!-- 4. DATA RESET -->
      <div class="p-4 border border-red-200 bg-red-50/50 rounded flex flex-wrap items-center justify-between gap-3">
        <div>
          <div class="text-xs font-bold text-[#D90036]">Reset All ACACI PAY Live Data</div>
          <div class="text-[11px] text-gray-600">Clears all accounts, transactions, approvals, and ledgers back to a clean zero state.</div>
        </div>
        <button onclick="resetAllPortalData()" class="px-4 py-1.5 text-xs font-bold bg-[#D90036] hover:bg-red-700 text-white rounded cursor-pointer">
          Reset Workspace Data
        </button>
      </div>
    </div>
  `;
}

function applyUserPreferences() {
  const prefs = state.preferences || defaultState.preferences;
  const font = prefs.fontFamily || "'Cambria', Georgia, serif";
  const theme = prefs.theme || 'ocean';
  document.documentElement.style.setProperty('--acaci-font', font);
  document.documentElement.setAttribute('data-theme', theme);
}

function updatePortalFont(fontFamily) {
  if (!state.preferences) state.preferences = { ...defaultState.preferences };
  state.preferences.fontFamily = fontFamily;
  applyUserPreferences();
  saveState();
  showToast('Portal font updated.', 'success');
}

function updatePortalTheme(themeId) {
  if (!state.preferences) state.preferences = { ...defaultState.preferences };
  state.preferences.theme = themeId;
  applyUserPreferences();
  saveState();
  showToast(`Workspace theme changed to ${themeId.toUpperCase()}.`, 'success');
  showSectionOverview('Settings');
}

function submitCustomerCareTicket(e) {
  e.preventDefault();
  const category = document.getElementById('ccare-category').value;
  const subject = document.getElementById('ccare-subject').value.trim();
  const priority = document.getElementById('ccare-priority').value;
  const message = document.getElementById('ccare-message').value.trim();

  const ticketId = 'SUP-' + String(1000 + state.supportTickets.length + 1);
  state.supportTickets.unshift({
    id: ticketId,
    date: getFormattedNow(),
    category,
    subject,
    priority,
    message,
    status: 'Open • Assigned to Desk'
  });
  saveState();
  addNotification(`Customer Care ticket ${ticketId} (${category}) logged with ACACI Support.`);
  showToast(`Support ticket ${ticketId} submitted to ACACI Customer Care.`, 'success');
  showSectionOverview('Settings');
}

function resetAllPortalData() {
  localStorage.removeItem(STORAGE_KEY);
  state = {
    ...defaultState,
    corporateUsers: getRegisteredUsers(),
    accounts: [],
    beneficiaries: [],
    pendingApprovals: [],
    transactions: [],
    standingInstructions: [],
    templates: [],
    billHistory: [],
    bankDetails: [],
    bulkRows: [],
    notifications: [],
    ledgerEntries: [],
    darajaLogs: [],
    supportTickets: [],
    cardProfile: createFreshCardProfile(getActiveSession()?.name || 'ACACI OPERATOR')
  };
  saveState();
  syncCounters();
  showToast('All ACACI PAY portal data cleared to zero.', 'info');
  returnToMegaMenu();
}

// =======================================================================
// AUTHENTICATION HANDLERS & SESSION LIFECYCLE
// =======================================================================
function enterPortalWithUser(user) {
  const normalized = normalizeUserRecord(user);
  const displayName = (normalized.name || normalized.email.split('@')[0] || 'OPERATOR').toUpperCase();
  document.getElementById('header-user-name').textContent = displayName;
  document.getElementById('dropdown-user-fullname').textContent = displayName;
  document.getElementById('dropdown-user-email').textContent = normalized.email;

  document.getElementById('auth-gate').classList.add('hidden');
  document.getElementById('portal-shell').classList.remove('hidden');

  if (window.acaciCloud && typeof window.acaciCloud.connectForSession === 'function') {
    window.acaciCloud.connectForSession(normalized.email);
  }

  syncRoleUI();
  syncCounters();
  returnToMegaMenu();
}

function handleSignInSubmit(e) {
  e.preventDefault();
  const email = document.getElementById('login-email').value.trim().toLowerCase();
  const password = document.getElementById('login-password').value;
  const remember = document.getElementById('login-remember').checked;

  const users = getRegisteredUsers();
  if (!users.length) {
    showAuthFeedback('signin', 'No corporate account found yet. Click "Sign up" below to create your Admin account.');
    return;
  }

  const matched = users.find(u => u.email.toLowerCase() === email && u.password === password);
  if (!matched) {
    showAuthFeedback('signin', 'Invalid work email or password. Please try again or reset your password.');
    return;
  }

  if ((matched.status || 'Active') === 'Suspended') {
    showAuthFeedback('signin', 'Your operator account has been suspended by the Administrator.');
    return;
  }

  setActiveSession(matched, remember);
  enterPortalWithUser(matched);
  showToast(`Welcome back, ${matched.name} (${matched.role}).`, 'success');
}

function handleSignUpSubmit(e) {
  e.preventDefault();
  const name = document.getElementById('signup-name').value.trim();
  const email = document.getElementById('signup-email').value.trim().toLowerCase();
  const password = document.getElementById('signup-password').value;
  const passkeyEnabled = document.getElementById('signup-passkey').checked;

  const users = getRegisteredUsers();
  if (users.some(u => u.email.toLowerCase() === email)) {
    showAuthFeedback('signup', 'An account with this work email already exists. Please sign in instead.');
    return;
  }

  // First registered user becomes the primary Administrator; subsequent self-signups default to Admin if list was empty
  const isFirstUser = users.length === 0;
  const newUser = normalizeUserRecord({
    name,
    email,
    password,
    passkeyEnabled,
    role: isFirstUser ? 'Admin' : 'User',
    status: 'Active',
    maxTransferLimit: isFirstUser ? 0 : 50000,
    dailyTransferLimit: isFirstUser ? 0 : 150000,
    canUpload: isFirstUser,
    canApprove: isFirstUser,
    createdAt: getFormattedNow()
  }, users.length);

  users.push(newUser);
  saveRegisteredUsers(users);
  setActiveSession(newUser, true);
  enterPortalWithUser(newUser);
  showToast(`ACACI PAY ${newUser.role} account created for ${name}.`, 'success');
}

function handlePasskeySignIn() {
  const users = getRegisteredUsers();
  const emailInput = document.getElementById('login-email').value.trim().toLowerCase();

  if (!users.length) {
    showAuthFeedback('signin', 'No passkey enrolled yet. Click "Sign up" to create your Admin account with a device passkey.');
    return;
  }

  const candidate = emailInput
    ? users.find(u => u.email.toLowerCase() === emailInput && u.passkeyEnabled)
    : users.find(u => u.passkeyEnabled) || users[0];

  if (!candidate) {
    showAuthFeedback('signin', 'No passkey is enabled for that email address. Sign in with password or register a passkey.');
    return;
  }

  if ((candidate.status || 'Active') === 'Suspended') {
    showAuthFeedback('signin', 'Your operator account has been suspended by the Administrator.');
    return;
  }

  setActiveSession(candidate, true);
  enterPortalWithUser(candidate);
  showToast(`Authenticated via Passkey (${candidate.email} • ${candidate.role}).`, 'success');
}

function handleForgotPasswordSubmit(e) {
  e.preventDefault();
  const email = document.getElementById('forgot-email').value.trim().toLowerCase();
  const newPassword = document.getElementById('forgot-new-password').value;

  const users = getRegisteredUsers();
  const idx = users.findIndex(u => u.email.toLowerCase() === email);
  if (idx === -1) {
    showAuthFeedback('forgot', 'No registered account matches that work email.');
    return;
  }

  users[idx].password = newPassword;
  saveRegisteredUsers(users);
  switchAuthView('signin');
  document.getElementById('login-email').value = email;
  showAuthFeedback('signin', 'Password updated successfully. Sign in with your new password.', false);
}

function logoutUser() {
  clearActiveSession();
  closeAllDropdowns();
  document.getElementById('portal-shell').classList.add('hidden');
  document.getElementById('auth-gate').classList.remove('hidden');
  switchAuthView('signin');
  const pwInput = document.getElementById('login-password');
  if (pwInput) pwInput.value = '';
  showToast('Signed out of ACACI PAY.', 'info');
}

// =======================================================================
// GLOBAL LISTENERS & BOOTSTRAP
// =======================================================================
window.getActiveSession = getActiveSession;

document.addEventListener('click', (e) => {
  if (!e.target.closest('#btn-quick-links') && !e.target.closest('#quick-links-menu') &&
      !e.target.closest('#btn-accessibility') && !e.target.closest('#accessibility-menu') &&
      !e.target.closest('#btn-notifications') && !e.target.closest('#notifications-menu') &&
      !e.target.closest('#btn-user-profile') && !e.target.closest('#user-profile-menu')) {
    closeAllDropdowns();
  }
  if (!e.target.closest('#btn-search') && !e.target.closest('#search-popover')) {
    document.getElementById('search-popover')?.classList.add('hidden');
  }
});

window.addEventListener('DOMContentLoaded', () => {
  applyUserPreferences();
  const existingSession = getActiveSession();
  if (existingSession && existingSession.email) {
    const profile = getCurrentUserProfile() || existingSession;
    enterPortalWithUser(profile);
  } else {
    document.getElementById('auth-gate').classList.remove('hidden');
    document.getElementById('portal-shell').classList.add('hidden');
  }
});


// =======================================================================
// LIVE CLOUD DATABASE SYNC ENGINE (FIRESTORE + MULTI-TAB SYNC)
// (loaded last, after the portal code above has defined its globals)
// =======================================================================
(async () => {
  const { initializeApp } = await import("https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js");
  const { getAuth, signInAnonymously, signInWithCustomToken } = await import("https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js");
  const { getFirestore, doc, setDoc, onSnapshot } = await import("https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js");

  const cloudBridge = {
    db: null,
    uid: null,
    appId: typeof __app_id !== 'undefined' ? __app_id : 'acaci-pay-live',
    isApplyingRemote: false,
    unsubscribe: null,

    setStatus(label, connected) {
      const lbl = document.getElementById('cloud-sync-label');
      const dot = document.getElementById('cloud-sync-dot');
      if (lbl) lbl.textContent = label;
      if (dot) {
        dot.className = connected
          ? 'w-2 h-2 rounded-full bg-[#0052CC]'
          : 'w-2 h-2 rounded-full bg-gray-400';
      }
    },

    getOrgDocRef() {
      return doc(this.db, 'artifacts', this.appId, 'public', 'data', 'acaci_pay_org_vault', 'live_state');
    },

    async connectForSession(email) {
      if (typeof __firebase_config === 'undefined' || !__firebase_config) {
        this.setStatus('Local Live Mode', false);
        return;
      }
      try {
        if (!this.db) {
          const firebaseConfig = JSON.parse(__firebase_config);
          const app = initializeApp(firebaseConfig);
          const auth = getAuth(app);
          this.db = getFirestore(app);

          if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
            await signInWithCustomToken(auth, __initial_auth_token);
          } else {
            await signInAnonymously(auth);
          }
          this.uid = auth.currentUser?.uid || 'anonymous';
        }

        if (!email) {
          this.setStatus('Cloud Ready', true);
          return;
        }

        if (this.unsubscribe) {
          this.unsubscribe();
          this.unsubscribe = null;
        }

        const ref = this.getOrgDocRef();
        this.setStatus('Cloud Synced', true);

        this.unsubscribe = onSnapshot(
          ref,
          (snap) => {
            if (!snap.exists()) {
              if (window.hasMeaningfulLiveData?.()) {
                this.pushState(window.getLiveStateSnapshot?.());
              }
              return;
            }
            const remoteData = snap.data()?.payload;
            if (!remoteData) return;
            const serializedRemote = JSON.stringify(remoteData);
            const serializedLocal = JSON.stringify(window.getLiveStateSnapshot?.() || {});
            if (serializedRemote !== serializedLocal) {
              this.isApplyingRemote = true;
              window.applyRemoteLiveState?.(remoteData);
              this.isApplyingRemote = false;
            }
            this.setStatus('Cloud Synced', true);
          },
          () => {
            this.setStatus('Local Live Mode', false);
          }
        );
      } catch (err) {
        this.setStatus('Local Live Mode', false);
      }
    },

    async pushState(snapshot) {
      if (!this.db || this.isApplyingRemote || !snapshot) return;
      const email = window.getActiveSession?.()?.email;
      if (!email) return;
      try {
        await setDoc(
          this.getOrgDocRef(),
          {
            payload: JSON.parse(JSON.stringify(snapshot)),
            updatedAt: new Date().toISOString()
          },
          { merge: true }
        );
        this.setStatus('Cloud Synced', true);
      } catch (err) {
        this.setStatus('Local Live Mode', false);
      }
    }
  };

  window.acaciCloud = cloudBridge;
  const startCloud = () => {
    const sess = window.getActiveSession?.();
    cloudBridge.connectForSession(sess?.email || '');
  };
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', startCloud);
  } else {
    startCloud();
  }
})().catch(err => console.warn('Cloud sync unavailable:', err));
