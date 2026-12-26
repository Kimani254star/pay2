/* Money lives on the server: every action is sent to a database function, then the screen reloads the server's figures. */
(function () {
  const bank = window.acaciBank, sb = bank.sb;
  const say = (r) => { if (r.error) showToast(r.error.message, 'error'); return !r.error; };
  const call = async (fn, args) => say(await sb.rpc(fn, args));
  let last = '';
  async function load() {
    if (!bank.org()) return;
    const [a, t, o] = await Promise.all([sb.from('pay_accounts').select('*'), sb.from('pay_txns').select('*').order('created_at', { ascending: false }),
      sb.from('pay_orgs').select('data').single()]);
    if (a.error || t.error || o.error) return;
    if (!a.data.length && getCurrentUserProfile()?.role === 'Admin' && state.accounts.length) { /* first run: move balances up */
      for (const x of state.accounts) await call('pay_account', { p_info: x, p_opening: Number(x.balance) || 0 });
      return load();
    }
    const txns = t.data.map((x) => ({ ...x.info, status: x.status }));
    state.accounts = a.data.map((x) => ({ ...x.info, balance: Number(x.balance), status: x.frozen ? 'Frozen' : 'Active' }));
    state.pendingApprovals = txns.filter((x) => x.status === 'Pending Authorization');
    state.transactions = txns.concat((o.data.data.transactions || []).filter((x) => x.status !== 'Pending Authorization'));
    state.ledgerEntries = t.data.filter((x) => x.status === 'Authorized & Settled').flatMap((x) => [[x.source, 'DEBIT'], [x.dest, 'CREDIT']]
      .filter((l) => l[0]).map(([n, type]) => ({ id: x.ref + type, ref: x.ref, date: x.info.date, accountNumber: n, entryType: type, amount: Number(x.amount), narration: x.info.type })));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    const now = JSON.stringify([a.data, t.data]);
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName);
    if (now !== last && !typing) { last = now; syncCounters(); if (state.activeWorkflow) openWorkflow(state.activeWorkflow); }
  }
  /* any form that creates a payment or account: run it, then send what it created to the server */
  ['submitSinglePayment', 'submitMobilePayment', 'submitOwnTransfer', 'submitBulkPayment', 'submitBillPayment', 'submitTaxPayment',
    'submitCreditCardPayment', 'executeStandingInstructionNow', 'useTemplateForPayment', ...Object.keys(window).filter((k) => /TopUp|topUp|Wallet(Account)?$|FromTemplate|executeTemplate|CorporateAccount$|addAccount|openAccount/.test(k))]
    .forEach((name) => {
      const run = window[name];
      if (typeof run !== 'function' || /^(render|delete)/.test(name)) return;
      window[name] = async function (...args) {
        const refs = new Set(state.transactions.map((x) => x.ref)), nums = new Set(state.accounts.map((x) => x.number));
        run.apply(this, args);
        const opened = state.accounts.filter((x) => !nums.has(x.number));
        for (const x of opened) await call('pay_account', { p_info: x, p_opening: Number(x.balance) || 0 });
        if (!opened.length) for (const x of state.transactions.filter((y) => !refs.has(y.ref))) {
          if (await call('pay_submit', { p_info: x })) showToast(x.ref + ' is waiting for a second person to approve.', 'info');
        }
        last = ''; await load();
      };
    });
  const decide = async (refs, ok) => { for (const p_ref of refs) await call('pay_decide', { p_ref, p_approve: ok }); last = ''; await load(); };
  window.decideApprovalByRef = (ref, action) => decide([ref], action === 'approve');
  window.batchApproveAllPending = () => decide(state.pendingApprovals.map((x) => x.ref), true);
  window.batchRejectAllPending = () => decide(state.pendingApprovals.map((x) => x.ref), false);
  window.toggleAccountFreeze = async (i) => { const x = state.accounts[i]; await call('pay_freeze', { p_number: x.number, p_frozen: x.status !== 'Frozen' }); last = ''; await load(); };
  window.deleteCorporateAccount = () => showToast('Bank accounts cannot be deleted. Freeze the account instead.', 'error');
  ['adminAddCorporateUser', 'adminSaveUserLimits', 'adminToggleUserPermission', 'adminToggleUserSuspend'].forEach((name) => {
    const run = window[name];
    window[name] = async function (...args) {
      await run.apply(this, args);
      for (const u of getRegisteredUsers()) await call('pay_rights', { p_email: u.email, p_max: u.maxTransferLimit, p_daily: u.dailyTransferLimit, p_approve: u.canApprove, p_suspended: u.status === 'Suspended' });
    };
  });
  setInterval(load, 4000);
})();
