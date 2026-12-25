import { LocalMetadata, emit } from './db.js';
import { applyPatch, DEVICE, formFactor, portable, PROFILE, SHARED, scopeOf, valuesOf } from './settings-schema.js';

const received = new WeakSet();
export const accountSettingsWrite = value => received.has(value);
export const signedInSettings = () => !!active;
let active = null;

function deviceProfile() {
  const detected = formFactor(navigator, screen, globalThis.matchMedia?.('(pointer: coarse)').matches);
  try {
    const key = 'tagda:settingsProfile';
    const saved = localStorage.getItem(key);
    if (saved === 'mobile' || saved === 'desktop') return saved;
    localStorage.setItem(key, detected);
  } catch { /* One classification per page if browser storage is disabled. */ }
  return detected;
}

function presetDevices(presets) {
  return Object.fromEntries(Object.entries(presets || {}).map(([id, preset]) =>
    [id, Object.fromEntries(DEVICE.filter(k => Object.hasOwn(preset?.settings || {}, k))
      .map(k => [k, preset.settings[k]]))]));
}

function initialState(session, owner, current) {
  const local = !owner || owner === session.uid ? current : {};
  return {
    docs: {}, pending: {}, conflicts: {},
    // Preserve the pre-upgrade local view for recovery. Never send another
    // account's preferences when signing into an empty account on this browser.
    original: local, presetDevices: presetDevices(local.settingsPresets),
    fallback: { shared: portable(local, 'shared', session.defaults),
      [session.device]: portable(local, session.device, session.defaults, session.device === 'mobile') },
  };
}

function effective(session, state, current) {
  const { defaults, device } = session;
  const result = { ...current };
  for (const key of [...SHARED, ...PROFILE]) result[key] = structuredClone(defaults[key]);
  for (const scope of ['shared', device]) {
    const doc = state.docs[scope];
    // A fully migrated scope is independent of the local legacy snapshot.
    if (!doc?.initialized) Object.assign(result, state.fallback[scope]);
    Object.assign(result, valuesOf(doc, scope, defaults));
  }
  for (const [key, edit] of Object.entries(state.pending)) result[key] = edit.value;
  result.settingsPresets = Object.fromEntries(Object.entries(result.settingsPresets).map(([id, preset]) =>
    [id, { ...preset, settings: { ...preset.settings, ...state.presetDevices?.[id] } }]));
  const bld = result.bld;
  result.bld = { ...defaults.bld, ...bld, orientation: { ...defaults.bld.orientation, ...bld.orientation },
    letters: { ...defaults.bld.letters, ...bld.letters } };
  return result;
}

async function update(session, change, { publish = true, local = false } = {}) {
  const result = await LocalMetadata.updateSettings(session.key, (stored, owner, current) => {
    if (session !== active && !local) return;
    const state = stored || initialState(session, owner, current);
    const devicePatch = change(state, current);
    if (session !== active) return { state }; // a queued local edit still belongs to its original owner
    const value = publish ? { ...effective(session, state, current), ...devicePatch } : null;
    return { state, owner: session.uid, value };
  });
  if (!result || session !== active) return;
  session.state = result.state;
  if (result.value && !local) {
    received.add(result.value);
    emit('kv', { key: 'settings', value: result.value });
  }
  session.notify();
  return result.value;
}

export function useSettingsAccount(uid, defaults, notify = () => {}) {
  if (active) clearTimeout(active.timer);
  active = null;
  if (!uid) return null;
  const device = deviceProfile();
  const session = { uid, device, key: '_settingsV2:' + uid + ':' + device,
    defaults: { ...defaults, avatar: '', pinnedSessions: [] }, notify, saving: new Map(),
    ready: false, running: null, error: null, delay: 220 };
  active = session;
  session.loaded = update(session, () => {}, { publish: false });
  return session;
}

// Called synchronously from the edit site, before a listener or a debounce
// can replace any values. Only transport is debounced for signed-in users.
export async function saveAccountSettings(settings, keys) {
  const session = active;
  const { defaults, device } = session;
  const patch = {}, hardware = {};
  const localPresets = keys.includes('settingsPresets') ? presetDevices(settings.settingsPresets) : null;
  for (const key of keys) {
    const scope = scopeOf(key, device);
    if (!scope) {
      if (Object.hasOwn(settings, key)) hardware[key] = structuredClone(settings[key]);
      continue;
    }
    const value = portable({ [key]: settings[key] }, scope, defaults)[key];
    if (value === undefined) continue;
    const id = crypto.randomUUID();
    const previous = session.saving.get(key) || session.state?.pending[key];
    patch[key] = { scope, id, value: structuredClone(value), at: Date.now(),
      parents: previous ? [...previous.parents, previous.id] : [],
      base: previous?.base ?? session.state?.docs[scope]?.fields?.[key]?.rev ?? 0 };
    session.saving.set(key, patch[key]);
  }
  const edits = Object.entries(patch);
  if (edits.length) session.notify();
  try {
    const saved = await update(session, state => {
      if (localPresets) state.presetDevices = localPresets;
      for (const [key, edit] of edits) {
        const previous = state.pending[key];
        // Keep the in-flight predecessor acceptable even if its acknowledgement
        // arrives after a newer slider edit is already durable.
        if (previous && !edit.parents.includes(previous.id)) edit.parents.push(previous.id);
        state.pending[key] = edit;
      }
      return hardware;
    }, { local: true });
    if (edits.length) schedule(session);
    return saved;
  } catch (e) {
    session.error = 'storage';
    throw e;
  } finally {
    for (const [key, edit] of edits) if (session.saving.get(key) === edit) session.saving.delete(key);
    session.notify();
  }
}

export function protectAccountEdits(incoming) {
  for (const [key, edit] of active?.saving || []) incoming[key] = edit.value;
  return incoming;
}

function accept(state, scope, doc) {
  if (doc?.version === 2 && Number.isSafeInteger(doc.revision) &&
      doc.revision > (state.docs[scope]?.revision || 0)) state.docs[scope] = doc;
}

export async function hydrateSettings(session, sdk, paused) {
  await session.loaded;
  if (session !== active) return;
  const node = path => sdk.ref(sdk.db, 'users/' + session.uid + '/' + path);
  const [legacy, snapshot] = await Promise.all([sdk.get(node('settings')), sdk.get(node('settingsV2'))]);
  if (session !== active) return;
  const scopes = ['shared', session.device];
  await update(session, state => {
    for (const scope of scopes) {
      accept(state, scope, snapshot.val()?.[scope]);
      if (!state.docs[scope]?.initialized) {
        const seed = portable(legacy.val(), scope, session.defaults, scope === 'mobile');
        // Migrate known legacy fields once, only on an edit in that scope.
        // For a new account carry over customized guest preferences. Do not
        // manufacture a cloud record containing every shipped default.
        const local = Object.fromEntries(Object.entries(state.fallback[scope]).filter(([key, value]) =>
          JSON.stringify(value) !== JSON.stringify(session.defaults[key])));
        state.fallback[scope] = { ...local, ...seed };
      }
    }
  });
  if (session !== active) return;
  Object.assign(session, { sdk, node, paused, ready: true });
  const unsubscribe = sdk.onValue(node('settingsV2'), snap => {
    if (session !== active) return;
    const docs = snap.val();
    if (!scopes.some(scope => docs?.[scope]?.revision > (session.state.docs[scope]?.revision || 0))) return;
    update(session, state => {
      for (const scope of scopes) accept(state, scope, docs?.[scope]);
    }).catch(() => { session.error = 'storage'; session.notify(); });
  }, () => { session.error = 'permission'; session.notify(); });
  schedule(session);
  return unsubscribe;
}

function schedule(session) {
  if (session !== active || !session.ready || !Object.keys(session.state.pending).length) return;
  clearTimeout(session.timer);
  session.timer = setTimeout(flushSettings, session.delay);
}

async function upload(session) {
  const { sdk, node, device, uid } = session;
  for (const scope of ['shared', device]) {
    if (session !== active || !navigator.onLine || session.paused()) return;
    const { pending, fallback } = await LocalMetadata.get(session.key);
    const edits = Object.fromEntries(Object.entries(pending).filter(([key, edit]) =>
      edit.scope === scope && scopeOf(key, device) === scope));
    if (!Object.keys(edits).length) continue;
    const target = node('settingsV2/' + scope);
    const current = (await sdk.get(target)).val();
    const authorized = () => session === active && sdk.auth.currentUser?.uid === uid;
    if (!authorized()) return;
    // RTDB may call the updater with null before it has a local cache. The
    // server compares the hash and retries with the authoritative document.
    const result = await sdk.runTransaction(target, doc => {
      if (!authorized()) return;
      return applyPatch(doc ?? current, edits, fallback[scope]);
    }, { applyLocally: false });
    if (!authorized()) return;
    const doc = result.snapshot.val() ?? current;
    if (!doc || doc.revision < (session.state.docs[scope]?.revision ?? 0)) {
      throw new Error('Missing or delayed settings acknowledgement');
    }
    let conflict = false;
    await update(session, state => {
      accept(state, scope, doc);
      for (const [key, edit] of Object.entries(edits)) {
        if (state.pending[key]?.id !== edit.id) continue;
        if (doc.fields?.[key]?.op !== edit.id) {
          state.conflicts[edit.id] = { key, ...edit };
          conflict = true;
        }
        delete state.pending[key];
      }
    });
    if (conflict) dispatchEvent(new Event('tt-settings-conflict'));
  }
  // A sibling tab can acknowledge our durable operation. Refresh even when
  // nothing was left to send so its receipt cannot leave a phantom retry.
  if (session === active && Object.keys(session.state.pending).length) await update(session, () => {});
}

export function flushSettings() {
  const session = active;
  if (!session?.ready || !navigator.onLine || session.paused()) return;
  if (session.running) return session.running;
  if (!Object.keys(session.state.pending).length) return;
  clearTimeout(session.timer);
  session.error = null;
  session.running = upload(session).then(() => { session.delay = 220; }, e => {
    session.error = /permission|auth|token|credential/i.test(e?.code || '') ? 'permission' : 'upload';
    session.delay = Math.min(60000, Math.max(2000, session.delay * 2));
  }).finally(() => {
    session.running = null;
    session.notify();
    if (session.error !== 'permission') schedule(session);
  });
  session.notify();
  return session.running;
}

export function settingsEntries() {
  if (!active) return [];
  return Object.entries({ ...active.state?.pending, ...Object.fromEntries(active.saving) })
    .map(([key, e]) => ({ path: 'users/' + active.uid + '/settingsV2/' + e.scope + '/' + key, op: 'patch', at: e.at }));
}

export function includeSettings(status) {
  const pending = settingsEntries().length;
  if (!active || (!pending && !active.error)) return status;
  const error = active.error || status.error;
  const state = error ? (error === 'upload' ? 'retrying' : 'error') : !navigator.onLine ? 'pending-offline'
    : active.paused?.() ? 'paused' : 'syncing';
  return { ...status, pending: status.pending + pending, inFlight: !!active.running || status.inFlight,
    state, error, needsAttention: true };
}
