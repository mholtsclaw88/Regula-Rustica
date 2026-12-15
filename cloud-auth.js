import {
  INVITATION_ROLES,
  buildInvitationLink,
  invitationStatus,
  invitationTokenFromUrl
} from './cloud-invitations.mjs';
import { premiumCloudEntitled } from './sync/premium-access.mjs';

const status = document.querySelector('#cloudStatus');
const authForm = document.querySelector('#cloudAuthForm');
const signedIn = document.querySelector('#cloudSignedIn');
const membership = document.querySelector('#cloudMembership');
const onboarding = document.querySelector('#cloudOnboarding');
const passwordForm = document.querySelector('#cloudPasswordForm');
const memberManagement = document.querySelector('#cloudMemberManagement');
const invitationForm = document.querySelector('#cloudInvitationForm');
const invitationList = document.querySelector('#cloudInvitationList');
const invitationResult = document.querySelector('#cloudInvitationResult');
const premiumStatus = document.querySelector('#premiumStatus');
const premiumRedeemForm = document.querySelector('#premiumRedeemForm');
const premiumRedeemResult = document.querySelector('#premiumRedeemResult');
let invitationToken = invitationTokenFromUrl(location.href);

document.querySelector('#cloudInvitationToken').value = invitationToken;

const showStatus = (message, isError = false) => {
  status.textContent = message;
  status.classList.toggle('error', isError);
  window.dispatchEvent(new CustomEvent('regula-rustica:cloud-status'));
};

const config = window.REGULA_RUSTICA_CLOUD || {};

if (!config.url || !config.publishableKey) {
  document.querySelector('#cloudAccountIntroduction').textContent = 'Cloud sign-in is unavailable in this copy of Regula Rustica. The person who manages this app must configure its cloud connection.';
  document.querySelector('#cloudUnconfiguredGuidance').classList.remove('hidden');
  showStatus('Cloud access is not configured. Local records and backups remain fully available.');
} else {
  initializeCloud().catch(error => showStatus(error.message || 'Cloud access could not start.', true));
}

async function initializeCloud() {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.112.1/+esm');
  const client = createClient(config.url, config.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });

  let invitationAccess = null;
  let accountRefresh = 0;
  let busy = false;
  let invitationCreateInProgress = false;
  let invitationReview = null;
  let invitationReviewVersion = 0;
  let invitationJoinBusy = false;
  let invitationJoinSession = null;
  let invitationJoinReady = false;
  let invitationJoinMember = false;
  let invitationJoinHomesteadId = null;
  let signOutInProgress = false;
  let signOutDecision = null;
  let signOutAttempt = null;
  const signOutDialog = document.querySelector('#cloudSignOutWarning');
  const invitationTokenInput = document.querySelector('#cloudInvitationToken');
  const reviewStatus = document.querySelector('#cloudInvitationReviewStatus');

  function renderInvitationReviewControls() {
    const unavailable = busy || invitationJoinBusy || !invitationJoinReady || !invitationJoinSession?.user || invitationJoinMember;
    document.querySelector('#cloudReviewInvitation').disabled = unavailable || !invitationTokenInput.value.trim();
    document.querySelector('#cloudAcceptInvitation').disabled = unavailable || !invitationReview || invitationReview.token !== invitationTokenInput.value.trim();
    document.querySelector('#cloudCancelInvitationReview').disabled = busy || invitationJoinBusy;
  }

  function resetInvitationReview(message = '') {
    invitationReview = null;
    invitationReviewVersion++;
    document.querySelector('#cloudInvitationPreview').classList.add('hidden');
    for (const id of ['cloudInvitationHomestead', 'cloudInvitationProposedRole', 'cloudInvitationProposedRoleDetail']) document.getElementById(id).textContent = '';
    reviewStatus.textContent = message;
    renderInvitationReviewControls();
  }

  function snapshotInvitationSession(session) {
    return session ? { access_token: session.access_token, user: session.user ? { id: session.user.id, email: session.user.email } : null } : null;
  }

  function sameInvitationSession(left, right) {
    return Boolean(left?.user?.id && left.user.id === right?.user?.id
      && left.user.email === right.user.email && left.access_token === right.access_token);
  }

  function invitationReviewCurrent(review, session) {
    return review.version === invitationReviewVersion && review.token === invitationTokenInput.value.trim()
      && invitationJoinReady && !invitationJoinMember
      && sameInvitationSession(review.session, invitationJoinSession) && sameInvitationSession(review.session, session);
  }

  function invitationAllowed() {
    return Boolean(invitationAccess?.canManage && !invitationAccess.error
      && premiumCloudEntitled(invitationAccess.premium));
  }

  function renderInvitationPrerequisite() {
    const allowed = invitationAllowed();
    invitationForm.classList.toggle('hidden', !allowed);
    invitationForm.querySelectorAll('input, select, button').forEach(control => { control.disabled = busy || invitationCreateInProgress || !allowed; });
    const notice = document.querySelector('#cloudInvitationPrerequisite');
    notice.classList.toggle('hidden', allowed);
    notice.textContent = !invitationAccess ? 'Checking invitation access…'
      : invitationAccess.managementError ? 'Invitation access could not be checked. Invitations are unavailable until it can be verified. Local work remains available.'
      : !invitationAccess.canManage ? 'Only a Homestead Steward can create invitations.'
      : invitationAccess.error ? 'Premium status could not be checked. Invitations are unavailable until it can be verified. Local work remains available.'
      : `${invitationAccess.premium?.ends_at && Date.parse(invitationAccess.premium.ends_at) <= Date.now() ? 'Premium has expired. ' : ''}Premium is required to invite someone to this shared Homestead. Local work and existing member management remain available.`;
    document.querySelector('#cloudInvitationPlan').classList.toggle('hidden', allowed || !invitationAccess?.canManage);
    if (!allowed) clearInvitationResult();
  }

  const setBusy = value => {
    busy = value;
    document.querySelectorAll('.cloud-card button, .cloud-card input, .cloud-card select, .premium-card button, .premium-card input')
      .forEach(element => { element.disabled = value; });
    renderInvitationPrerequisite();
    renderInvitationReviewControls();
  };

  const formatDate = value => new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'short'
  }).format(new Date(value));

  const clearInvitationResult = () => {
    invitationResult.classList.add('hidden');
    document.querySelector('#cloudInvitationLink').value = '';
  };

  function renderPremium(entitlement, hasMembership, canManageHomestead, error = null) {
    premiumRedeemForm?.classList.toggle('hidden', !hasMembership || !canManageHomestead);
    if (!premiumStatus) return;
    premiumStatus.classList.toggle('error', Boolean(error));
    if (error) {
      premiumStatus.textContent = 'Premium status is temporarily unavailable. Cloud Sync is paused; local work remains safe on this device.';
      return;
    }
    if (!hasMembership) {
      premiumStatus.textContent = 'Sign in and join a cloud Homestead to check Premium.';
      return;
    }
    if (premiumCloudEntitled(entitlement)) {
      premiumStatus.textContent = entitlement.ends_at
        ? `Premium is active through ${formatDate(entitlement.ends_at)} for this Homestead. Cloud Sync is included.`
        : 'Premium is active for this Homestead. Cloud Sync is included.';
      return;
    }
    premiumStatus.textContent = canManageHomestead
      ? 'This Homestead is using the standard local plan. Redeem a Premium gift below to enable Cloud Sync and Cyril.'
      : 'This Homestead is using the standard local plan. A Steward can enable Premium Cloud Sync.';
  }

  async function loadPremiumEntitlement(hasMembership) {
    if (!hasMembership) return { entitlement: null, error: null };
    try {
      const result = await client.rpc('current_premium_entitlement');
      return { entitlement: result.data?.[0] || null, error: result.error || null };
    } catch (error) {
      return { entitlement: null, error };
    }
  }

  function renderInvitations(invitations = []) {
    invitationList.replaceChildren();
    if (!invitations.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'No invitations yet.';
      invitationList.append(empty);
      return;
    }
    for (const invitation of invitations) {
      const item = document.createElement('div');
      item.className = 'invitation-item';
      const main = document.createElement('div');
      main.className = 'invitation-item-main';
      const email = document.createElement('div');
      email.className = 'invitation-email';
      email.textContent = invitation.email;
      const details = document.createElement('div');
      details.className = 'meta';
      const state = invitationStatus(invitation);
      details.textContent = `${invitation.role[0].toUpperCase()}${invitation.role.slice(1)} · ${state} · Expires ${formatDate(invitation.expires_at)}`;
      main.append(email, details);
      item.append(main);
      if (state === 'pending') {
        const revoke = document.createElement('button');
        revoke.className = 'btn secondary';
        revoke.type = 'button';
        revoke.textContent = 'Revoke';
        revoke.addEventListener('click', () => {
          if (!window.confirm(`Revoke the invitation for ${invitation.email}?`)) return;
          run(async () => {
            const result = await client.rpc('revoke_invitation', { invitation_id: invitation.invitation_id });
            if (!result.error) await refreshInvitations();
            return result;
          }, 'Invitation revoked.');
        });
        item.append(revoke);
      }
      invitationList.append(item);
    }
  }

  async function refreshInvitations(expected = { refresh: accountRefresh, session: invitationJoinSession, homesteadId: invitationJoinHomesteadId }) {
    const result = await client.rpc('list_invitations');
    if (expected.refresh !== accountRefresh || !invitationJoinReady
      || !sameInvitationSession(expected.session, invitationJoinSession)
      || expected.homesteadId !== invitationJoinHomesteadId) return false;
    if (result.error) throw result.error;
    renderInvitations(result.data);
    return true;
  }

  async function refreshAccount(session, event = '') {
    const refresh = ++accountRefresh;
    session = session ? { ...session, user: session.user ? { ...session.user } : null } : null;
    try {
      invitationJoinSession = snapshotInvitationSession(session);
      invitationJoinReady = false;
      invitationJoinHomesteadId = null;
      resetInvitationReview();
      invitationAccess = null;
      invitationList.replaceChildren();
      clearInvitationResult();
      renderInvitationPrerequisite();
      const user = session?.user;
      authForm.classList.toggle('hidden', Boolean(user));
      signedIn.classList.toggle('hidden', !user);
      passwordForm.classList.toggle('hidden', event !== 'PASSWORD_RECOVERY');
      if (event === 'PASSWORD_RECOVERY' || invitationToken) {
        const cloudPanel = document.querySelector('#settingCloud');
        if (cloudPanel?.classList.contains('hidden')) cloudPanel.dataset.pendingAccountCloud = 'true';
        else document.querySelector('[data-account-cloud-open="accountCloudAccountDetails"]')?.click();
      }

      if (!user) {
        invitationJoinMember = false;
        invitationJoinReady = true;
        renderInvitationReviewControls();
        clearInvitationResult();
        membership.classList.add('hidden');
        onboarding.classList.add('hidden');
        memberManagement.classList.add('hidden');
        renderPremium(null, false, false);
        showStatus(invitationToken
          ? 'Private invitation detected. Sign in or create an account to review and accept it.'
          : 'Cloud access is ready. Sign in or create an account.');
        window.REGULA_RUSTICA_CLOUD_CONTEXT = { client, session: null, homesteadId: null, role: null, canManageHomestead: false, homesteadIdentity: null, premium: null };
        window.dispatchEvent(new CustomEvent('regula-rustica:cloud-context', { detail: window.REGULA_RUSTICA_CLOUD_CONTEXT }));
        return;
      }

      document.querySelector('#cloudUserEmail').textContent = user.email || 'Signed in';
      const [
        { data: homesteadId, error: homesteadError },
        { data: role, error: roleError },
        { data: canManageMembers, error: capabilityError },
        { data: canManageHomestead, error: homesteadCapabilityError }
      ] = await Promise.all([
        client.rpc('current_homestead_id'),
        client.rpc('current_member_role'),
        client.rpc('has_capability', { capability: 'manage_members' }),
        client.rpc('has_capability', { capability: 'manage_homestead' })
      ]);
      if (homesteadError || roleError || capabilityError || homesteadCapabilityError) throw homesteadError || roleError || capabilityError || homesteadCapabilityError;

      const hasMembership = Boolean(homesteadId);
      let homesteadIdentity = null;
      if (hasMembership) {
        const result = await client.from('homesteads').select('name,motto,location,logo_storage_path,logo_crop').eq('id', homesteadId).single();
        if (result.error) throw result.error;
        homesteadIdentity = result.data;
      }
      const premiumResult = await loadPremiumEntitlement(hasMembership);
      if (refresh !== accountRefresh) return;
      const mayManageMembers = hasMembership && Boolean(canManageMembers);
      invitationJoinMember = hasMembership;
      invitationJoinHomesteadId = homesteadId;
      invitationJoinReady = true;
      renderInvitationReviewControls();
      invitationAccess = { homesteadId, userId: user.id, canManage: mayManageMembers && role === 'steward', premium: premiumResult.entitlement, error: premiumResult.error };
      renderInvitationPrerequisite();
      membership.classList.toggle('hidden', !hasMembership);
      onboarding.classList.toggle('hidden', hasMembership);
      memberManagement.classList.toggle('hidden', !mayManageMembers);
      if (!mayManageMembers) clearInvitationResult();
      document.querySelector('#cloudRole').textContent = role || '';
      renderPremium(premiumResult.entitlement, hasMembership, Boolean(canManageHomestead), premiumResult.error);
      showStatus(hasMembership
        ? premiumCloudEntitled(premiumResult.entitlement)
          ? 'Account connected. Premium Cloud Sync is available below.'
          : 'Account connected. Cloud Sync is paused until this Homestead has Premium; local work remains available.'
        : invitationToken
          ? 'Invitation ready. Review it below and accept when you are ready.'
          : 'Account ready. Choose how this account joins a Homestead.');
      if (mayManageMembers && !await refreshInvitations()) return;
      if (refresh !== accountRefresh) return;
      window.REGULA_RUSTICA_CLOUD_CONTEXT = {
        client,
        session,
        homesteadId,
        role,
        canManageHomestead: Boolean(canManageHomestead),
        homesteadIdentity,
        premium: premiumResult.entitlement
      };
      window.dispatchEvent(new CustomEvent('regula-rustica:cloud-context', { detail: window.REGULA_RUSTICA_CLOUD_CONTEXT }));
    } catch (error) {
      if (refresh !== accountRefresh) return;
      throw error;
    }
  }

  async function run(action, successMessage) {
    setBusy(true);
    try {
      const result = await action();
      if (result?.error) throw result.error;
      if (successMessage) showStatus(successMessage);
      return result;
    } catch (error) {
      showStatus(error.message || 'The request could not be completed.', true);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function signIn(email, password) {
    const result = await client.auth.signInWithPassword({ email, password });
    if (result.error) throw result.error;
    return result.data;
  }

  async function signUp(displayName, email, password) {
    const result = await client.auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName }, emailRedirectTo: location.href }
    });
    if (result.error) throw result.error;
    return result.data;
  }

  async function createHomestead(name) {
    const result = await client.rpc('create_homestead', { homestead_name: name });
    if (result.error) throw result.error;
    const session = (await client.auth.getSession()).data.session;
    await refreshAccount(session);
    return window.REGULA_RUSTICA_CLOUD_CONTEXT;
  }

  async function createInvitation(email, role) {
    if (invitationCreateInProgress) throw new Error('An invitation is already being created. Wait for it to finish.');
    invitationCreateInProgress = true;
    renderInvitationPrerequisite();
    try {
      return await createVerifiedInvitation(email, role);
    } finally {
      invitationCreateInProgress = false;
      renderInvitationPrerequisite();
    }
  }

  async function createVerifiedInvitation(email, role) {
    if (!invitationAllowed()) throw new Error(document.querySelector('#cloudInvitationPrerequisite').textContent);
    const access = invitationAccess;
    const refresh = accountRefresh;
    // Recheck before creating: the plan or role may have changed since the form opened.
    let verified;
    try {
      verified = await Promise.all([
        client.auth.getSession(), client.rpc('current_homestead_id'), client.rpc('current_member_role'),
        client.rpc('has_capability', { capability: 'manage_members' }), loadPremiumEntitlement(true)
      ]);
    } catch (error) {
      if (refresh === accountRefresh && invitationAccess === access) {
        invitationAccess = { ...access, canManage: false, managementError: error, error };
        renderInvitationPrerequisite();
      }
      throw error;
    }
    const [{ data: { session }, error: sessionError }, homestead, currentRole, capability, premium] = verified;
    if (refresh !== accountRefresh || invitationAccess !== access) throw new Error('Account access changed. Review invitation access and try again.');
    const managementError = sessionError || homestead.error || currentRole.error || capability.error;
    const error = managementError || premium.error;
    invitationAccess = { homesteadId: homestead.data, userId: session?.user?.id,
      canManage: !managementError && currentRole.data === 'steward' && Boolean(capability.data) && homestead.data === access.homesteadId && session?.user?.id === access.userId,
      premium: premium.entitlement, managementError, error };
    renderInvitationPrerequisite();
    if (!invitationAllowed()) throw new Error(document.querySelector('#cloudInvitationPrerequisite').textContent);
    const verifiedAccess = invitationAccess;
    const result = await client.rpc('create_invitation', {
      invitation_email: email,
      invitation_role: role
    });
    if (result.error) throw result.error;
    if (refresh !== accountRefresh || invitationAccess !== verifiedAccess || !invitationAllowed()) throw new Error('Account access changed. Review invitations for the original Homestead before creating another.');
    const invitation = result.data?.[0];
    if (!invitation?.raw_token) throw new Error('The private invitation could not be created.');
    await refreshInvitations();
    if (refresh !== accountRefresh || invitationAccess !== verifiedAccess || !invitationAllowed()) throw new Error('Account access changed. Review invitations for the original Homestead before creating another.');
    return { invitation, link: buildInvitationLink(invitation.raw_token, location.href) };
  }

  window.RegulaRusticaCloudAuth = Object.freeze({ signIn, signUp, createHomestead, createInvitation });
  window.dispatchEvent(new CustomEvent('regula-rustica:cloud-auth-ready'));

  authForm.addEventListener('submit', event => {
    event.preventDefault();
    run(() => signIn(document.querySelector('#cloudEmail').value.trim(), document.querySelector('#cloudPassword').value));
  });

  document.querySelector('#cloudSignUp').addEventListener('click', () => run(async () => {
    const data = await signUp(
      document.querySelector('#cloudDisplayName').value.trim(),
      document.querySelector('#cloudEmail').value.trim(),
      document.querySelector('#cloudPassword').value
    );
    if (!data.session) showStatus('Check your email to confirm the account, then sign in.');
    return data;
  }));

  document.querySelector('#cloudResetRequest').addEventListener('click', () => run(() =>
    client.auth.resetPasswordForEmail(document.querySelector('#cloudEmail').value.trim(), {
      redirectTo: `${location.origin}${location.pathname}`
    }), 'If that account exists, a password-reset email has been sent.'));

  function settleSignOut(confirmed, reason = 'user') {
    if (!signOutDecision) return;
    const resolve = signOutDecision;
    signOutDecision = null;
    if (signOutDialog.open) signOutDialog.close();
    resolve({ confirmed, reason });
  }
  document.querySelector('#cloudSignOutCancel').addEventListener('click', () => settleSignOut(false));
  document.querySelector('#cloudSignOutConfirm').addEventListener('click', () => {
    if (signOutDialog.open) settleSignOut(true);
  });
  signOutDialog.addEventListener('cancel', event => { event.preventDefault(); settleSignOut(false); });
  signOutDialog.addEventListener('close', () => { if (!signOutDialog.open) settleSignOut(false); });

  function pendingSignOutWork(homesteadId) {
    try { return window.RegulaRusticaSync?.getPendingWork?.(homesteadId) || { hasPending: true, unknown: true }; }
    catch { return { hasPending: true, unknown: true }; }
  }
  function confirmSignOut(snapshot) {
    const list = document.querySelector('#cloudSignOutPendingList');
    list.replaceChildren();
    const items = [
      snapshot.queued && `${snapshot.queued} change${snapshot.queued === 1 ? '' : 's'} waiting to sync${snapshot.blocked ? ` (${snapshot.blocked} need attention)` : ''}`,
      snapshot.conflicts && `${snapshot.conflicts} conflict${snapshot.conflicts === 1 ? '' : 's'} waiting for review`,
      snapshot.attachments && `${snapshot.attachments} file${snapshot.attachments === 1 ? '' : 's'} not yet shared`,
      snapshot.identity && 'Saved local Homestead identity not yet confirmed shared',
      snapshot.localEntries && `${snapshot.localEntries} local entr${snapshot.localEntries === 1 ? 'y' : 'ies'} not yet shared`,
      snapshot.otherHomestead && 'Other Homestead work also remains on this device',
      snapshot.unknown && 'The current sharing state could not be checked'
    ].filter(Boolean);
    for (const text of items) { const item = document.createElement('li'); item.textContent = text; list.append(item); }
    document.querySelector('#cloudSignOutWarningText').textContent = snapshot.otherHomestead
      ? 'Your saved work stays on this device. Sign back into the Homestead that owns these changes to continue syncing. Signing out does not clear this device.'
      : 'Your saved work stays on this device. Sync stops until you sign back in to the same Homestead. Signing out does not clear this device.';
    document.querySelector('#cloudSignOutUnsaved').classList.toggle('hidden', !snapshot.uncommitted);
    const decision = new Promise(resolve => { signOutDecision = resolve; });
    signOutDialog.showModal();
    document.querySelector('#cloudSignOutCancel').focus();
    return decision;
  }
  const currentSignOutContext = target => target.refresh === accountRefresh
    && sameInvitationSession(target.session, window.REGULA_RUSTICA_CLOUD_CONTEXT?.session)
    && target.homesteadId === window.REGULA_RUSTICA_CLOUD_CONTEXT?.homesteadId;

  async function freshSignOutSession(target) {
    const result = await client.auth.getSession();
    if (result.error) throw result.error;
    if (!currentSignOutContext(target) || !sameInvitationSession(target.session, result.data.session)) {
      throw new Error('Account access changed. Review the current account before signing out.');
    }
    return result.data.session;
  }

  document.querySelector('#cloudSignOut').addEventListener('click', async () => {
    if (signOutInProgress || busy) return;
    const context = window.REGULA_RUSTICA_CLOUD_CONTEXT;
    if (!context?.session) return;
    const target = { session: snapshotInvitationSession(context.session), homesteadId: context.homesteadId, refresh: accountRefresh };
    signOutInProgress = true;
    document.querySelector('#cloudSignOut').disabled = true;
    let canceled = false;
    try {
      await freshSignOutSession(target);
      let acceptedSnapshot = null;
      const snapshot = pendingSignOutWork(target.homesteadId);
      if (snapshot.hasPending) {
        const decision = await confirmSignOut(snapshot);
        if (!decision.confirmed) { canceled = decision.reason === 'user'; return; }
        acceptedSnapshot = JSON.stringify(snapshot);
      }
      await freshSignOutSession(target);
      setBusy(true);
      // Read-only preparation precedes the final Cancel boundary. Cleanup only
      // starts once the user has committed to signing out with known pending work.
      async function reminderPhase(action) {
        let phaseCurrent = true;
        let timer;
        const isCurrent = async () => {
          if (!phaseCurrent || !currentSignOutContext(target)) return false;
          const session = await client.auth.getSession();
          return phaseCurrent && !session.error && currentSignOutContext(target) && sameInvitationSession(target.session, session.data.session);
        };
        try {
          return await Promise.race([
            action(isCurrent),
            new Promise(resolve => { timer = setTimeout(resolve, 5000); })
          ]);
        } catch (error) { console.warn('Reminder cleanup could not finish before sign-out.', error); }
        finally { phaseCurrent = false; clearTimeout(timer); }
      }
      const commitReminders = await reminderPhase(isCurrent => window.RegulaRusticaChorePushPrepare?.({ isCurrent }));
      await freshSignOutSession(target);
      let latest = pendingSignOutWork(target.homesteadId);
      while (latest.hasPending && JSON.stringify(latest) !== acceptedSnapshot) {
        setBusy(false);
        const decision = await confirmSignOut(latest);
        if (!decision.confirmed) { canceled = decision.reason === 'user'; return; }
        acceptedSnapshot = JSON.stringify(latest);
        await freshSignOutSession(target);
        setBusy(true);
        latest = pendingSignOutWork(target.homesteadId);
      }
      // Intent is now committed: work arriving during cleanup remains on this
      // device, and no new cancellable warning follows irreversible side effects.
      await reminderPhase(isCurrent => commitReminders?.({ isCurrent }));
      await freshSignOutSession(target);
      signOutAttempt = { target, signedOut: false, superseded: false };
      let result;
      // The pinned SDK revokes before removing local session state; even a
      // returned or thrown error can follow removal. Always inspect afterwards.
      try { result = await client.auth.signOut({ scope: 'local' }); }
      catch (error) { result = { error }; }
      const after = await client.auth.getSession();
      if (signOutAttempt.superseded) return;
      if (after.error) throw new Error('Sign-out status could not be checked. Review your account before trying again.');
      if (after.data.session) {
        if (sameInvitationSession(target.session, after.data.session) && currentSignOutContext(target)) {
          throw result.error || new Error('Sign-out could not be confirmed. Try again.');
        }
        return;
      }
      const current = window.REGULA_RUSTICA_CLOUD_CONTEXT;
      if (current?.session && !sameInvitationSession(current.session, target.session)) return;
      const completion = accountRefresh + 1;
      await refreshAccount(null, 'SIGNED_OUT');
      if (completion === accountRefresh && !window.REGULA_RUSTICA_CLOUD_CONTEXT?.session) {
        showStatus(result.error
          ? 'Signed out on this device. Saved work remains here. The server could not confirm sign-out; reconnect to review your account.'
          : 'Signed out on this device. Your saved work remains here.', Boolean(result.error));
      }
    } catch (error) {
      if (signOutAttempt?.signedOut && !signOutAttempt.superseded
        && (!window.REGULA_RUSTICA_CLOUD_CONTEXT?.session || sameInvitationSession(target.session, window.REGULA_RUSTICA_CLOUD_CONTEXT.session))) {
        const completion = accountRefresh + 1;
        await refreshAccount(null, 'SIGNED_OUT');
        if (completion === accountRefresh && !window.REGULA_RUSTICA_CLOUD_CONTEXT?.session) {
          showStatus('Signed out on this device. Saved work remains here. Account status could not be checked; reconnect to review your account.', true);
        }
      } else if (currentSignOutContext(target)) showStatus(`Could not sign out. ${error.message || 'Try again.'}`, true);
    } finally {
      signOutInProgress = false;
      signOutAttempt = null;
      setBusy(false);
      if (canceled && currentSignOutContext(target)) {
        showStatus('Sign-out canceled. You are still signed in.');
        document.querySelector('#cloudSignOut').focus();
      }
    }
  });

  document.querySelector('#cloudCreateHomestead').addEventListener('click', () => run(async () => {
    return createHomestead(document.querySelector('#cloudHomesteadName').value.trim());
  }, 'Homestead created.'));

  invitationTokenInput.addEventListener('input', () => resetInvitationReview(invitationReview ? 'Invitation changed. Review it again before accepting.' : ''));
  document.querySelector('#cloudCancelInvitationReview').addEventListener('click', () => {
    if (invitationJoinBusy || busy) return;
    resetInvitationReview('Invitation not accepted. You can edit the token or review it again.');
    invitationTokenInput.focus();
  });
  document.querySelector('#cloudReviewInvitation').addEventListener('click', async () => {
    if (invitationJoinBusy || busy || !invitationJoinReady || invitationJoinMember || !invitationJoinSession?.user) return;
    resetInvitationReview();
    const review = { token: invitationTokenInput.value.trim(), session: snapshotInvitationSession(invitationJoinSession), version: invitationReviewVersion };
    if (!review.token) { reviewStatus.textContent = 'Enter the private invitation token first.'; return; }
    invitationJoinBusy = true;
    setBusy(true);
    reviewStatus.textContent = 'Reviewing invitation…';
    try {
      const before = await client.auth.getSession();
      if (before.error) throw before.error;
      if (!invitationReviewCurrent(review, before.data.session)) {
        if (review.version === invitationReviewVersion) resetInvitationReview('Account access changed. Review the invitation again.');
        return;
      }
      const result = await client.rpc('preview_invitation', { invitation_token: review.token });
      const after = await client.auth.getSession();
      if (after.error) throw after.error;
      if (!invitationReviewCurrent(review, after.data.session)) {
        if (review.version === invitationReviewVersion) resetInvitationReview('Account access changed. Review the invitation again.');
        return;
      }
      if (result.error) throw result.error;
      const preview = result.data?.[0];
      const messages = {
        unavailable: 'Invitation is unavailable. Check the link and make sure you are signed in with the invited email.',
        expired: 'This invitation has expired. Ask a Steward for a new link.',
        revoked: 'This invitation was revoked. Ask a Steward for a new link.',
        used: 'This invitation has already been used. Ask a Steward if you need access.',
        already_member: 'This account already belongs to a Homestead. No invitation was accepted.'
      };
      if (preview?.status !== 'ready') {
        resetInvitationReview(messages[preview?.status] || messages.unavailable);
        return;
      }
      if (!Object.hasOwn(INVITATION_ROLES, preview.role) || !preview.homestead_name?.trim()) throw new Error('Invalid preview');
      invitationReview = review;
      document.querySelector('#cloudInvitationHomestead').textContent = preview.homestead_name;
      document.querySelector('#cloudInvitationProposedRole').textContent = preview.role[0].toUpperCase() + preview.role.slice(1);
      document.querySelector('#cloudInvitationProposedRoleDetail').textContent = INVITATION_ROLES[preview.role];
      document.querySelector('#cloudInvitationPreview').classList.remove('hidden');
      reviewStatus.textContent = 'Review the Homestead and role before accepting. Nothing has been joined yet.';
    } catch {
      if (review.version === invitationReviewVersion) resetInvitationReview('Invitation could not be reviewed. Check your connection and choose Review invitation to try again.');
    } finally {
      invitationJoinBusy = false;
      setBusy(false);
    }
  });

  document.querySelector('#cloudAcceptInvitation').addEventListener('click', async () => {
    if (invitationJoinBusy || busy) return;
    const review = invitationReview;
    if (!review || !invitationReviewCurrent(review, invitationJoinSession)) {
      resetInvitationReview('Review this invitation before accepting it.');
      return;
    }
    invitationJoinBusy = true;
    setBusy(true);
    try {
      const before = await client.auth.getSession();
      if (before.error) throw before.error;
      if (!invitationReviewCurrent(review, before.data.session)) {
        resetInvitationReview('Account access changed. Review the invitation again.');
        return;
      }
      const result = await client.rpc('accept_invitation', { invitation_token: review.token });
      const after = await client.auth.getSession();
      if (after.error) {
        if (review.version === invitationReviewVersion) resetInvitationReview('Account status could not be checked after this request. Reconnect and check your account before trying again.');
        return;
      }
      if (!invitationReviewCurrent(review, after.data.session)) {
        if (review.version === invitationReviewVersion) resetInvitationReview('Account access changed. Check your account before trying again.');
        return;
      }
      if (result.error) {
        resetInvitationReview('Invitation could not be accepted. It may have expired or changed. Review it again, or ask a Steward for a new link.');
        return;
      }
      const cleanUrl = new URL(location.href);
      cleanUrl.searchParams.delete('invitation');
      history.replaceState(null, '', cleanUrl);
      invitationToken = '';
      invitationTokenInput.value = '';
      resetInvitationReview();
      const completionRefresh = accountRefresh + 1;
      try {
        await refreshAccount(after.data.session);
      } catch {
        if (accountRefresh === completionRefresh && sameInvitationSession(after.data.session, invitationJoinSession)) {
          showStatus('The join request finished, but account details could not be refreshed. Reconnect to check your membership.', true);
        }
        return;
      }
      if (accountRefresh === completionRefresh && invitationJoinReady && invitationJoinMember
        && sameInvitationSession(after.data.session, invitationJoinSession)
        && window.REGULA_RUSTICA_CLOUD_CONTEXT?.homesteadId === result.data) showStatus('Invitation accepted.');
    } catch {
      if (review.version === invitationReviewVersion) resetInvitationReview('Invitation result could not be confirmed. Check your account and review it again before trying to join.');
    } finally {
      invitationJoinBusy = false;
      setBusy(false);
    }
  });

  const roleSelect = document.querySelector('#cloudInvitationRole');
  const updateRoleDescription = () => {
    document.querySelector('#cloudRoleDescription').textContent = INVITATION_ROLES[roleSelect.value];
  };
  roleSelect.addEventListener('change', updateRoleDescription);
  updateRoleDescription();

  invitationForm.addEventListener('submit', event => {
    event.preventDefault();
    if (invitationCreateInProgress) return;
    run(async () => {
      clearInvitationResult();
      const result = await createInvitation(document.querySelector('#cloudInvitationEmail').value.trim(), roleSelect.value);
      document.querySelector('#cloudInvitationLink').value = result.link;
      invitationResult.classList.remove('hidden');
      document.querySelector('#cloudInvitationEmail').value = '';
      return result;
    }, 'Private invitation created. Copy the link below.');
  });

  premiumRedeemForm?.addEventListener('submit', event => {
    event.preventDefault();
    setBusy(true);
    premiumRedeemResult.textContent = '';
    (async () => {
      try {
        const giftCode = document.querySelector('#premiumGiftCode').value.trim();
        const result = await client.rpc('redeem_premium_gift', { gift_code: giftCode });
        if (result.error) throw result.error;
        document.querySelector('#premiumGiftCode').value = '';
        premiumRedeemResult.textContent = 'Premium gift redeemed for this Homestead.';
        const session = (await client.auth.getSession()).data.session;
        await refreshAccount(session);
      } catch (error) {
        premiumRedeemResult.textContent = error.message || 'The Premium gift could not be redeemed.';
      } finally {
        setBusy(false);
      }
    })();
  });

  document.querySelector('#cloudCopyInvitation').addEventListener('click', () => run(async () => {
    const link = document.querySelector('#cloudInvitationLink');
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(link.value);
    else {
      link.select();
      if (!document.execCommand('copy')) throw new Error('Copy is unavailable. Select and copy the link manually.');
    }
  }, 'Invitation link copied.'));

  passwordForm.addEventListener('submit', event => {
    event.preventDefault();
    run(() => client.auth.updateUser({ password: document.querySelector('#cloudNewPassword').value }), 'Password updated.');
  });

  client.auth.onAuthStateChange((event, session) => {
    if (signOutAttempt) {
      if (session && (signOutAttempt.signedOut || !sameInvitationSession(signOutAttempt.target.session, session))) signOutAttempt.superseded = true;
      if (event === 'SIGNED_OUT' && !session) signOutAttempt.signedOut = true;
    }
    settleSignOut(false, 'account-changed');
    const eventRefresh = ++accountRefresh;
    invitationJoinReady = false;
    invitationAccess = null;
    invitationList.replaceChildren();
    clearInvitationResult();
    renderInvitationPrerequisite();
    resetInvitationReview();
    window.setTimeout(() => {
      if (eventRefresh !== accountRefresh) return;
      const pending = refreshAccount(session, event);
      const startedRefresh = accountRefresh;
      pending.catch(error => { if (startedRefresh === accountRefresh) showStatus(error.message, true); });
    }, 0);
  });

  window.addEventListener('online', async () => {
    const before = accountRefresh;
    const { data: { session }, error } = await client.auth.getSession();
    if (before !== accountRefresh) return;
    if (error) { showStatus(error.message || 'Cloud access could not reconnect.', true); return; }
    const pending = refreshAccount(session);
    const startedRefresh = accountRefresh;
    pending.catch(error => { if (startedRefresh === accountRefresh) showStatus(error.message || 'Cloud access could not reconnect.', true); });
  });

  const initialRefresh = accountRefresh;
  const { data: { session }, error } = await client.auth.getSession();
  if (initialRefresh !== accountRefresh) return;
  if (error) throw error;
  await refreshAccount(session);
}
