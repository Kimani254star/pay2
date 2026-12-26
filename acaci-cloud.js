/* ACACI PAY cloud sync through Supabase (same project as the other Acacia apps). Load after script.js. */
(function () {
  'use strict';
  const URL_ = 'https://xglsampckermarjpczdf.supabase.co';
  const KEY_ = 'sb_publishable_x-dPR7pzhvJgag9soW0I8w_yfKTmi6A';
  /* Card details, Daraja secrets, OTPs and screen preferences are deliberately NOT uploaded. */
  const SHARED = ['corporateUsers', 'beneficiaries', 'standingInstructions',
    'templates', 'billHistory', 'bankDetails', 'notifications', 'supportTickets', 'fxRates'];
  const ORG = 'acaci_pay_org', BASE = 'acaci_pay_base';
  /* read the reset link before Supabase clears it from the address bar */
  const LINK = new URLSearchParams(location.hash.slice(1));
  let recovering = LINK.get('type') === 'recovery';
  const make = (o) => window.supabase && window.supabase.createClient(URL_, KEY_, { auth: o });
  const sb = make({ storageKey: 'acaci-pay-auth', persistSession: true, autoRefreshToken: true });
  let org = null, busy = false, timer = null;

  const copy = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
  /* stable text form: the database returns object keys in a different order */
  const txt = (v) => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x)
    ? Object.keys(x).sort().reduce((o, n) => (o[n] = x[n], o), {}) : x);
  const local = () => {
    const snap = copy(getLiveStateSnapshot()), out = {};
    SHARED.forEach((k) => { out[k] = snap[k]; });
    (out.corporateUsers || []).forEach((u) => { delete u.password; });
    return out;
  };
  const base = () => { try { const b = JSON.parse(localStorage.getItem(BASE)); return b && b.org === org ? b.data : {}; } catch (e) { return {}; } };
  const remember = (data) => localStorage.setItem(BASE, JSON.stringify({ org, data }));

  function status(label, ok) {
    const l = document.getElementById('cloud-sync-label'), d = document.getElementById('cloud-sync-dot');
    if (l) l.textContent = label;
    if (d) d.className = 'w-2 h-2 rounded-full ' + (ok ? 'bg-[#0052CC]' : 'bg-gray-400');
  }

  /* three-way merge, so two people saving at once do not wipe each other's new records */
  function merge(was, mine, theirs) {
    if (Array.isArray(mine) || Array.isArray(theirs)) {
      const index = (a) => new Map((a || []).map((x) => [String((x && (x.id || x.ref || x.reference || x.email)) || txt(x)), x]));
      const b = index(was), m = index(mine), t = index(theirs), out = [];
      t.forEach((v, k) => { if (!m.has(k) && !b.has(k)) out.push(v); });
      m.forEach((v, k) => {
        const changed = b.has(k) ? txt(v) !== txt(b.get(k)) : !t.has(k);
        if (t.has(k)) out.push(changed ? v : t.get(k)); else if (changed) out.push(v);
      });
      return out;
    }
    return was !== undefined && txt(mine) !== txt(was) ? mine : theirs;
  }

  async function sync() {
    if (!org || busy) return;
    busy = true;
    try {
      const got = await sb.from('pay_orgs').select('data,rev').eq('id', org).single();
      if (got.error) throw got.error;
      const remote = got.data.data || {}, was = base(), mine = local(), next = copy(remote);
      SHARED.forEach((k) => {
        const v = remote[k] === undefined ? mine[k] : merge(was[k], mine[k], remote[k]);
        next[k] = v;
      });
      if (txt(next) !== txt(remote)) {
        const put = await sb.from('pay_orgs').update({ data: next, rev: got.data.rev + 1, updated_at: new Date().toISOString() })
          .eq('id', org).eq('rev', got.data.rev).select('rev');
        if (put.error) throw put.error;
        if (!put.data.length) { schedule(); return; } /* someone saved first: merge again */
      }
      const view = {};
      SHARED.forEach((k) => { view[k] = next[k]; });
      if (txt(view) !== txt(mine)) {
        /* do not redraw a form while the person is typing in it */
        const a = document.activeElement;
        if (a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && !document.getElementById('portal-shell').classList.contains('hidden')) return;
        applyRemoteLiveState(copy(view));
        localStorage.setItem(AUTH_USERS_KEY, JSON.stringify(next.corporateUsers || []));
      }
      remember(next);
      status('Cloud Synced', true);
    } catch (e) {
      console.warn('sync failed', e);
      status(/pay_orgs|schema cache/.test(e.message || '') ? 'Run supabase_acacipay.sql' : 'Offline - saved on this device', false);
    } finally { busy = false; }
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(sync, 700); }
  window.acaciOpen = open;
  window.acaciBank = { sb, org: () => org };
  window.acaciCloud = { pushState: schedule, connectForSession: () => {} };

  /* after Supabase accepts the password: find the company, load its data, open the portal */
  async function open(user, keep) {
    await window.acaciMFA();
    window.acaciTouch();
    const c = window.acaciCompany;
    let j = c ? await sb.rpc('pay_join_company', { p_password: c.password, p_company: c.name }) : await sb.rpc('pay_join');
    /* after a reset the Books password can differ: let people already linked to a company in with their new password */
    if (c && j.error && /Wrong company/.test(j.error.message)) {
      const linked = await sb.rpc('pay_join');
      if (!linked.error && linked.data.length) j = linked;
      else j = { error: { message: 'Company name or password does not match Books. On first sign-in, use your Books password (Forgot password can set this login to the same one).' } };
    }
    window.acaciCompany = null;
    if (!j.error && !j.data.length) throw new Error('Sign in with your company name, email and password.');
    if (j.error) throw new Error(/pay_join|acx_login/.test(j.error.message) ? 'Database not set up yet: run pay_login.sql in Supabase.' : j.error.message);
    const row = j.data[0], before = localStorage.getItem(ORG);
    if (before && before !== row.org) {
      /* another company used this browser: never carry its records across */
      state = { ...copy(defaultState), preferences: state.preferences, cardProfile: createFreshCardProfile() };
      localStorage.removeItem(AUTH_USERS_KEY);
      localStorage.removeItem(BASE);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
    org = row.org;
    localStorage.setItem(ORG, org);
    const email = user.email.toLowerCase();
    const session = { name: (user.user_metadata && user.user_metadata.name) || email.split('@')[0], email, role: row.admin ? 'Admin' : 'User' };
    setActiveSession(session, keep);
    /* first Admin sign-in after the update: give the operators saved in this browser a real login in this company */
    if (row.admin) {
      for (const u of getRegisteredUsers().filter((x) => x.password && x.email !== email)) {
        const other = make({ storageKey: 'acaci-pay-invite', persistSession: false, autoRefreshToken: false });
        await other.auth.signUp({ email: u.email, password: u.password, options: { data: { name: u.name } } });
        const added = await sb.rpc('pay_add_member', { p_email: u.email, p_admin: u.role === 'Admin' });
        if (added.error) console.warn('could not add ' + u.email, added.error.message);
      }
    }
    await sync();
    const users = getRegisteredUsers();
    if (!users.some((u) => u.email === email)) { users.push(normalizeUserRecord(session, 1)); saveRegisteredUsers(users); }
    const me = getRegisteredUsers().find((u) => u.email === email);
    if (me.status === 'Suspended') { await window.logoutUser(); throw new Error('Your operator account has been suspended by the Administrator.'); }
    setActiveSession(me, keep);
    enterPortalWithUser(me);
    schedule();
  }

  const val = (id) => document.getElementById(id).value;
  window.handleSignInSubmit = async function (e) {
    e.preventDefault();
    const email = val('login-email').trim().toLowerCase(), password = val('login-password');
    if (!sb) return showAuthFeedback('signin', 'Could not load Supabase. Check your internet connection.');
    try {
      let r = await sb.auth.signInWithPassword({ email, password });
      if (r.error) {
        /* accounts created before cloud sync lived only in this browser: move them across on first sign-in */
        const old = getRegisteredUsers().find((u) => u.email === email && u.password && u.password === password);
        if (old && old.role !== 'Admin') return showAuthFeedback('signin', 'Ask your Admin to sign in once first. That moves your account to the cloud.');
        if (old) r = await sb.auth.signUp({ email, password, options: { data: { name: old.name } } });
        if (r.error || !r.data.session) return showAuthFeedback('signin', (r.error && r.error.message) || 'Please confirm your email first.');
      }
      await open(r.data.user, document.getElementById('login-remember').checked);
    } catch (err) { showAuthFeedback('signin', err.message); }
  };
  window.handleSignUpSubmit = async function (e) {
    e.preventDefault();
    const email = val('signup-email').trim().toLowerCase(), password = val('signup-password'), name = val('signup-name').trim();
    if (!sb) return showAuthFeedback('signup', 'Could not load Supabase. Check your internet connection.');
    try {
      const r = await sb.auth.signUp({ email, password, options: { data: { name } } });
      if (r.error) return showAuthFeedback('signup', r.error.message);
      if (!r.data.session) return showAuthFeedback('signup', 'Check your email to confirm the account, then sign in.', false);
      await open(r.data.user, true);
    } catch (err) { showAuthFeedback('signup', err.message); }
  };
  /* the old passkey button let anyone in without any check */
  window.handlePasskeySignIn = () => showAuthFeedback('signin', 'Passkey sign-in is not available yet. Use your email and password.');
  const el = (id) => document.getElementById(id);
  window.handleForgotPasswordSubmit = async function (e) {
    e.preventDefault();
    if (!sb) return showAuthFeedback('forgot', 'Could not load Supabase. Check your internet connection.');
    if (recovering) {
      try { await window.acaciMFA({ enrol: false }); } catch (err) { return showAuthFeedback('forgot', err.message); }
      const u = await sb.auth.updateUser({ password: val('forgot-new-password') });
      if (u.error) return showAuthFeedback('forgot', u.error.message);
      recovering = false;
      await sb.auth.signOut({ scope: 'local' });
      resetForm(false);
      switchAuthView('signin');
      return showAuthFeedback('signin', 'Password updated. Sign in with your new password.', false);
    }
    const r = await sb.auth.resetPasswordForEmail(val('forgot-email').trim().toLowerCase(), { redirectTo: location.origin + location.pathname });
    showAuthFeedback('forgot', r.error ? r.error.message : 'If that email has signed in to ACACI PAY before, a reset link is on its way. Check spam too.', !!r.error);
  };
  /* the same screen asks for the email first, then (from the emailed link) for the new password */
  function resetForm(choosing) {
    el('forgot-email-box').classList.toggle('hidden', choosing);
    el('forgot-password-box').classList.toggle('hidden', !choosing);
    el('forgot-email').required = !choosing;
    el('forgot-new-password').required = choosing;
    el('forgot-submit').textContent = choosing ? 'Save new password' : 'Send reset link';
  }

  const showGate = window.logoutUser;
  window.logoutUser = async function () {
    await sync();
    org = null;
    showGate();
    if (sb) await sb.auth.signOut({ scope: 'local' });
  };

  /* user management: create the real login and company membership, not only a row in this browser */
  const addLocal = window.adminAddCorporateUser;
  window.adminAddCorporateUser = async function (e) {
    e.preventDefault();
    const email = val('new-usr-email').trim().toLowerCase(), password = val('new-usr-pass'), name = val('new-usr-name').trim();
    const role = val('new-usr-role');
    const other = make({ storageKey: 'acaci-pay-invite', persistSession: false, autoRefreshToken: false });
    const made = await other.auth.signUp({ email, password, options: { data: { name } } });
    if (made.error && !/already/i.test(made.error.message)) return showToast(made.error.message, 'error');
    const r = await sb.rpc('pay_add_member', { p_email: email, p_admin: role === 'Admin' });
    if (r.error) return showToast(r.error.message, 'error');
    addLocal(e);
    if (made.error) showToast('That email already had a login, so its existing password still applies.', 'info');
  };
  const delLocal = window.adminDeleteUser;
  window.adminDeleteUser = async function (i) {
    const u = getRegisteredUsers()[i];
    if (!u) return;
    if (u.email === getActiveSession().email) return showToast('You cannot remove yourself.', 'error');
    const r = await sb.rpc('pay_remove_member', { p_email: u.email });
    if (r.error) return showToast(r.error.message, 'error');
    delLocal(i);
  };
  const fieldLocal = window.adminUpdateUserField;
  window.adminUpdateUserField = async function (i, field, value) {
    const u = getRegisteredUsers()[i];
    if (u && field === 'role') {
      const r = await sb.rpc('pay_add_member', { p_email: u.email, p_admin: value === 'Admin' });
      if (r.error) return showToast(r.error.message, 'error');
    }
    fieldLocal(i, field, value);
  };

  window.addEventListener('DOMContentLoaded', async () => {
    if (recovering || LINK.get('error_description')) {
      clearActiveSession();
      showGate();
      switchAuthView('forgot');
      resetForm(recovering);
      if (!recovering) showAuthFeedback('forgot', LINK.get('error_description') + '. Request a new link below.');
      return;
    }
    const s = sb && (await sb.auth.getSession()).data.session;
    if (!s) { if (getActiveSession()) { clearActiveSession(); showGate(); } return; }
    if (window.acaciIdle()) { await sb.auth.signOut({ scope: 'local' }); clearActiveSession(); showGate(); return; }
    try { await open(s.user, !!localStorage.getItem(AUTH_SESSION_KEY)); }
    catch (err) { status('Offline - saved on this device', false); showAuthFeedback('signin', err.message); }
  });
  setInterval(sync, 5000);
})();
