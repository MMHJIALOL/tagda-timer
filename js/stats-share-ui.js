import { el } from './util.js';
import { t } from './i18n.js';
import { onAuthChange, currentUser } from './sync-auth.js';
import { statsShareRequest } from './stats-share-client.js';
import { confirmToast } from './toast.js';

export function buildStatsShareRow() {
  const wrap = el('div', { class: 'row' });
  const label = el('div', { class: 'lbl' }, el('span', { text: 'Share statistics API' }),
    el('span', { class: 'sub', text: 'Read-only access to recent synced results. Off by default.' }));
  const details = el('div', { class: 'hint-note' });
  const status = el('p', { text: 'Sign in with Google to manage sharing.' });
  const secret = el('textarea', { readonly: true, rows: 3, 'aria-label': 'One-time statistics access token' });
  secret.hidden = true;
  const manage = el('button', { class: 'ghost-btn', text: 'Manage sharing', disabled: true });
  const enable = el('button', { class: 'ghost-btn', text: 'Enable or rotate token', disabled: true });
  const revoke = el('button', { class: 'ghost-btn danger', text: 'Revoke sharing', disabled: true });
  details.hidden = true;
  details.append(status, enable, revoke, secret);
  wrap.append(label, manage);
  const row = el('div', {}, wrap, details);
  let user = null, generation = 0, disposed = false, busy = false, enabled = false, stale = false;
  function clearSecret() { secret.value = ''; secret.hidden = true; }
  /* An out-of-date share is shown whether or not the owner opens the details:
   * the public link is paused until a refresh succeeds, and they should not
   * have to discover that from their dashboard. */
  function render() {
    if (!user) { status.textContent = t('Sign in with Google to manage sharing.'); return; }
    if (stale) {
      status.textContent = t('Your share has expired or could not be refreshed. Keep Tagda open and signed in to resume access with the same key.');
      details.hidden = false;
      return;
    }
    status.textContent = enabled
      ? t('Sharing is enabled. Keep the token private; revoke it at any time.')
      : t('Sharing is off.');
  }
  function buttons() {
    manage.disabled = !user || busy;
    enable.disabled = !user || busy;
    revoke.disabled = !user || busy || !enabled;
  }
  function still(g, u) { return !disposed && generation === g && currentUser()?.uid === u?.uid; }
  async function action(method) {
    if (!user || busy) return;
    const g = generation, u = user;
    if (method === 'POST' && !await confirmToast(t('Anyone with the token can read your latest 2000 synced solve results and dates. Notes, scrambles and account data are excluded. Continue?'), t('Enable sharing'))) return;
    if (method === 'DELETE' && !await confirmToast(t('Revoke the current statistics access token?'), t('Revoke'))) return;
    if (!still(g, u) || busy) return;
    busy = true; clearSecret(); buttons();
    try {
      const result = await statsShareRequest(u, '/share', method);
      if (!still(g, u)) return;
      enabled = result.enabled === true;
      stale = result.stale === true;
      if (method === 'POST' && typeof result.token === 'string') {
        status.textContent = t('Copy this token now. It will not be shown again. Any previous token is revoked.');
        secret.value = result.token; secret.hidden = false;
      } else render();
    } catch {
      if (still(g, u)) { status.textContent = t('Could not confirm sharing status. Check your connection and try again.'); }
    } finally { if (still(g, u)) { busy = false; buttons(); } }
  }
  manage.onclick = () => { details.hidden = false; void action('GET'); };
  enable.onclick = () => { void action('POST'); };
  revoke.onclick = () => { void action('DELETE'); };
  const onStale = (event) => {
    if (disposed || !user) return;
    stale = event?.detail?.stale === true;
    if (!busy) render();
  };
  globalThis.addEventListener?.('stats-share:stale', onStale);
  const pending = onAuthChange(next => {
    generation++; user = next; busy = false; enabled = false; stale = false; clearSecret(); details.hidden = true;
    render(); buttons();
    if (user) void action('GET');   // say straight away when the share is out of date
  }).catch(() => null);
  return { row, dispose() {
    disposed = true; generation++; clearSecret();
    globalThis.removeEventListener?.('stats-share:stale', onStale);
    pending.then(unsub => unsub?.());
  } };
}
