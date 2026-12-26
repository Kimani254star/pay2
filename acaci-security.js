/* ACACI PAY security: authenticator-app code at sign-in, auto-lock when idle, audit log viewer. */
(function () {
  'use strict';
  const sb = window.acaciBank.sb;
  const IDLE = 10 * 60 * 1000, SEEN = 'acaci_pay_seen';
  const node = (tag, css, text) => { const n = document.createElement(tag); n.style.cssText = css || ''; if (text) n.textContent = text; return n; };
  const BTN = 'padding:10px 14px;border-radius:8px;border:0;font-weight:700;cursor:pointer;';
  function dialog(title) {
    const back = node('div', 'position:fixed;inset:0;z-index:2147483000;background:rgba(10,15,30,.75);display:flex;align-items:center;justify-content:center;padding:16px');
    const box = node('div', 'background:#fff;color:#141824;border-radius:12px;padding:20px;width:100%;max-width:420px;max-height:90vh;overflow:auto;font-size:13px');
    box.append(node('h2', 'font-size:18px;font-weight:700;margin:0 0 8px', title));
    back.append(box); document.body.append(back);
    return { box, close: () => back.remove() };
  }

  /* resolves once this session has passed the second step. enrol:false = only ask people who already set it up */
  window.acaciMFA = async function (opts) {
    const level = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (level.error) throw level.error;
    if (level.data.currentLevel === 'aal2') return;
    const list = await sb.auth.mfa.listFactors();
    if (list.error) throw list.error;
    let factor = list.data.totp[0], setup = null;
    if (!factor) {
      if (opts && opts.enrol === false) return;
      for (const f of list.data.all.filter((x) => x.status !== 'verified')) await sb.auth.mfa.unenroll({ factorId: f.id });
      const made = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'ACACI PAY ' + Date.now() });
      if (made.error) throw made.error;
      factor = made.data; setup = made.data.totp;
    }
    await new Promise((done, fail) => {
      const d = dialog(setup ? 'Set up your login code' : 'Enter your login code');
      if (setup) {
        d.box.append(node('p', '', 'Scan this with Google Authenticator or Microsoft Authenticator, then type the 6-digit code it shows.'));
        const img = node('img', 'display:block;width:200px;height:200px;margin:10px auto'); img.src = setup.qr_code; img.alt = 'QR code';
        d.box.append(img, node('p', 'word-break:break-all;color:#555', 'Or enter this key by hand: ' + setup.secret));
      } else d.box.append(node('p', '', 'Open your authenticator app and type the 6-digit code for ACACI PAY.'));
      const form = node('form'), code = node('input', 'width:100%;box-sizing:border-box;padding:10px;margin:10px 0;border:1px solid #ccd;border-radius:8px;font-size:20px;letter-spacing:4px;text-align:center');
      const err = node('p', 'color:#D90036;font-weight:600');
      code.id = 'mfa-code'; code.inputMode = 'numeric'; code.autocomplete = 'one-time-code'; code.maxLength = 6; code.required = true;
      const ok = node('button', BTN + 'background:#0052CC;color:#fff;width:100%', 'Verify'); ok.type = 'submit';
      const no = node('button', BTN + 'background:#eef;color:#141824;width:100%;margin-top:8px', 'Cancel'); no.type = 'button';
      no.onclick = () => { d.close(); fail(new Error('Sign-in cancelled: the login code is required.')); };
      form.onsubmit = async (e) => {
        e.preventDefault(); ok.disabled = true;
        const r = await sb.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.value.trim() });
        ok.disabled = false;
        if (r.error) { err.textContent = 'Wrong or expired code. Try the newest one.'; code.value = ''; return; }
        d.close(); done();
      };
      form.append(code, err, ok, no); d.box.append(form); code.focus();
    });
  };

  /* auto-lock: shared between tabs, and checked again when a closed browser is reopened */
  const touch = () => localStorage.setItem(SEEN, String(Date.now()));
  window.acaciIdle = () => Date.now() - Number(localStorage.getItem(SEEN) || 0) > IDLE;
  window.acaciTouch = touch;
  let last = 0;
  ['pointerdown', 'keydown', 'scroll', 'touchstart', 'mousemove'].forEach((n) => window.addEventListener(n, () => {
    if (window.acaciBank.org() && !window.acaciIdle() && Date.now() - last > 5000) { last = Date.now(); touch(); }
  }, true));

  const log = node('button', BTN + 'position:fixed;left:12px;bottom:12px;z-index:2147480000;background:#141824;color:#fff;display:none', 'Audit log');
  log.id = 'audit-button';
  log.onclick = async () => {
    const r = await sb.from('pay_audit').select('at,actor_email,action,record').order('id', { ascending: false }).limit(200);
    if (r.error) return showToast(r.error.message, 'error');
    const d = dialog('Audit log (latest 200)');
    r.data.forEach((x) => {
      const v = x.record || {};
      d.box.append(node('div', 'border-top:1px solid #eee;padding:6px 0',
        new Date(x.at).toLocaleString('en-KE') + ' · ' + (x.actor_email || 'system') + ' · ' + x.action + ' · ' +
        [v.ref || v.number || v.member_email, v.amount, v.status].filter(Boolean).join(' · ')));
    });
    if (!r.data.length) d.box.append(node('p', '', 'Nothing recorded yet.'));
    const x = node('button', BTN + 'background:#eef;color:#141824;margin-top:10px', 'Close'); x.onclick = d.close; d.box.append(x);
  };
  document.body.append(log);

  setInterval(async () => {
    const on = !!window.acaciBank.org();
    log.style.display = on && getCurrentUserProfile()?.role === 'Admin' ? 'block' : 'none';
    if (on && window.acaciIdle()) {
      await window.logoutUser();
      showAuthFeedback('signin', 'Signed out after 10 minutes without activity.', false);
    }
  }, 2000);
})();
