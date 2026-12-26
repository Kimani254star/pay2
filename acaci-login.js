/* Same sign-in as Inventory: company name, email and password from Books. */
(function () {
  const sb = window.acaciBank.sb;
  const mail = document.getElementById('login-email');
  const field = document.createElement('div');
  field.innerHTML = '<label class="block text-xs font-bold text-gray-700 mb-1">Company name</label><input id="login-company" required class="w-full px-3 py-2 text-sm border border-gray-300 rounded">';
  const form = mail.closest('form');
  form.prepend(field);
  const input = document.getElementById('login-company');
  input.value = localStorage.getItem('acaci_pay_company') || '';
  window.handleSignInSubmit = async function (e) {
    e.preventDefault();
    const email = mail.value.trim().toLowerCase(), password = document.getElementById('login-password').value, name = input.value.trim();
    try {
      let r = await sb.auth.signInWithPassword({ email, password });
      if (r.error) r = await sb.auth.signUp({ email, password });
      if (r.error || !r.data.session) throw new Error('Could not sign in. If you changed your Books password, or use a different one in Mail, use Forgot password to make them match.');
      window.acaciCompany = { name, password };
      await window.acaciOpen(r.data.user, document.getElementById('login-remember').checked);
      localStorage.setItem('acaci_pay_company', name);
    } catch (err) { await sb.auth.signOut({ scope: 'local' }); showAuthFeedback('signin', err.message); }
  };
  const inBooks = 'Companies and users are created in Acacia Books / Inventory. Sign in here with the same details.';
  /* opening a new company account, like at a bank: register it, then Support approves it */
  const who = document.getElementById('signup-name');
  document.querySelector('label[for="signup-name"]').textContent = 'Your full name';
  const box = document.createElement('div');
  box.innerHTML = '<label class="block text-xs font-bold text-gray-700 mb-1">Company name</label><input id="signup-company" required class="w-full px-3 py-2 text-sm border border-gray-300 rounded">';
  const EXTRA = [['phone', 'Phone number'], ['reg', 'Business registration number'], ['kra', 'KRA PIN'], ['address', 'Business address']];
  box.innerHTML += EXTRA.map(([k, t]) => '<label class="block text-xs font-bold text-gray-700 mb-1 mt-2">' + t + '</label><input id="signup-' + k + '" required class="w-full px-3 py-2 text-sm border border-gray-300 rounded">').join('');
  who.closest('form').prepend(box);
  const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
  window.handleSignUpSubmit = async (e) => {
    e.preventDefault();
    const company = document.getElementById('signup-company').value.trim(), name = who.value.trim();
    const email = document.getElementById('signup-email').value.trim().toLowerCase(), password = document.getElementById('signup-password').value;
    if (!company || !name || password.length < 6) return showAuthFeedback('signup', 'Enter your company name, full name and a password of at least 6 characters.');
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    const hash = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + password)));
    const r = await sb.rpc('acx_register_company', { p_company: company, p_name: name, p_email: email, p_hash: hash, p_salt: salt, p_app: 'Pay', p_plan: '', p_billing: 'monthly' });
    if (r.error) return showAuthFeedback('signup', r.error.message);
    const g = (k) => document.getElementById('signup-' + k).value.trim();
    const d = await sb.rpc('pay_save_application', { p_company: r.data, p_email: email, p_phone: g('phone'), p_reg: g('reg'), p_kra: g('kra'), p_address: g('address') });
    if (d.error) showToast('Account created, but the extra details were not saved: ' + d.error.message, 'error');
    localStorage.setItem('acaci_pay_company', company);
    input.value = company;
    mail.value = email;
    switchAuthView('signin');
    showAuthFeedback('signin', 'Account for ' + company + ' created. Sign in once Acacia Support has approved it.', false);
  };
  window.adminAddCorporateUser = (e) => { e.preventDefault(); showToast(inBooks, 'info'); };
})();
