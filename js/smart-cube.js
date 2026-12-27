import { t } from './i18n.js';
import { SmartStream, SOLVED, SCHEMA, MAX_MOVES, MAX_RAW, MAX_BYTES, scrambleState, timeline, validateCapture, smartCubeInfo } from './smart-cube-core.js';
import { SmartPreview, faceletsTransformation } from './smart-cube-preview.js';
import { ScrambleGuide, highlightScramble } from './smart-cube-scramble.js';
import { KV, Solves, SmartCaptures, hasUnsavedLocalChange } from './db.js';
import { normalizeQuaternion, orientationTimeline, MAX_ORIENTATION_SAMPLES, ORIENTATION_INTERVAL_MS } from './smart-cube-gyro.js';

const JOURNAL = 'smartCube.active';
const text = (node, value) => { node.textContent = t(value); };
const button = (label, fn) => { const b = document.createElement('button'); b.type = 'button'; text(b, label); b.onclick = fn; return b; };
export class SmartCubeController {
  constructor({ host, timer, context, save, notice, switchInput, scrambleHost = null, preferences = () => ({}), openSettings = () => {} }) {
    Object.assign(this, { host, timer, context, save, notice, scrambleHost, preferences, switchInput });
    this.epoch = 0; this.connectionState = navigator.bluetooth && isSecureContext ? 'disconnected' : 'unsupported'; this.attemptState = 'idle';
    this.allowed = false; this.active = null; this.connection = null; this.protocol = null; this.journalLock = Promise.resolve();
    host.classList.add('smart-live');
    const header=document.createElement('div');header.className='smart-live-header';
    this.status=document.createElement('span');this.status.role='status';this.status.className='smart-connection';this.status.setAttribute('aria-live','polite');
    this.connectButton=button('Connect GAN',()=>this.connection?this.disconnect():this.connect());this.connectButton.className='smart-live-connect';
    this.settingsButton=button('Cube settings',openSettings);
    this.settingsButton.className='smart-device-settings';
    this.settingsButton.title=t('Cube settings');this.settingsButton.setAttribute('aria-label',t('Cube settings'));
    this.settingsButton.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z"/><circle cx="12" cy="12" r="3"/></svg>';
    this.moyuButton=button('Connect MoYu V11 AI',()=>this.connect('moyu'));this.moyuButton.className='smart-live-connect';
    header.append(this.status,this.connectButton,this.moyuButton,this.settingsButton);
    const previewHost=document.createElement('div');previewHost.className='smart-live-cube';this.preview=new SmartPreview(previewHost);
    this.message=document.createElement('p');this.message.className='smart-live-message';
    this.progress=document.createElement('div');this.progress.className='smart-scramble-progress';this.progress.innerHTML='<span></span>';
    this.armButton=button('Start inspection',()=>this.inspect());this.armButton.className='smart-arm';
    this.cancelButton=button('Interrupt attempt',()=>this.interrupt('Interrupted by user'));this.cancelButton.className='smart-interrupt';
    this.guidanceBox = document.createElement('div');
    this.guidanceBox.className = 'smart-guide-correction';
    this.guidanceBox.hidden = true;
    this.guidanceBox.setAttribute('role', 'status');
    this.guidanceTitle = document.createElement('span');
    this.guidanceTitle.className = 'smart-guide-title';
    this.guidanceMove = document.createElement('strong');
    this.guidanceMove.className = 'smart-guide-turn';
    this.guidanceTail = document.createElement('span');
    this.guidanceTail.className = 'smart-guide-tail';
    this.guidanceBox.append(this.guidanceTitle, this.guidanceMove, this.guidanceTail);
    const footer=document.createElement('div');footer.className='smart-live-footer';footer.append(this.guidanceBox,this.message,this.progress,this.armButton,this.cancelButton);
    this.recovery=document.createElement('div');this.recovery.className='smart-recovery';
    host.append(header,previewHost,footer,this.recovery);
    this.checkpointTimer = setInterval(() => { this.stream?.flushPending(); if (this.active?.moves.length) this.checkpoint(); this.sync(); }, 500);
    this.onPageHide = () => { if (this.active?.moves.length) this.emergency(); };
    window.addEventListener('pagehide', this.onPageHide);
    this.onVisibility = () => { if (!document.hidden) { if (this.active) void this.requestState(); this.render(); } };
    this.onFreeze = () => this.interrupt('Browser suspended during attempt');
    document.addEventListener('freeze',this.onFreeze);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.onTimerCancel = () => { if (this.active) { this.interrupt('Timer reset during attempt'); this.match(false); this.render(); } };
    this.timer.addEventListener('cancel',this.onTimerCancel);
    this.configurePreview();
    this.preview.set(null);
    void this.restore(); this.render();
  }
  configurePreview() {
    const settings = this.preferences();
    this.preview.hints(settings.smartCubeHints !== false);
    this.preview.gyro(settings.smartCubeGyro !== false);
    this.preview.net(!!settings.smartCubeNet || matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  async calibrate() {
    if (!this.connection || this.connection.canReset === false || !window.confirm(t('Physically solve the cube first. Confirm that all six faces are solved before resetting its internal state.'))) return;
    this.interrupt('Cube calibration');
    this.lastCapture = null;
    this.stream.reset();
    this.connectionState = 'reading initial state';
    try {
      await this.connection.sendCubeCommand({ type:'REQUEST_RESET' });
      await this.requestState();
    } catch (error) { this.notice(error.message); }
    this.render();
  }
  sync() {
    const next = this.context();
    const key = JSON.stringify([next.sessionId, next.event, next.mode, next.scramble, next.inspection, next.allowed, next.ownerUid]);
    if (key !== this.contextKey) {
      if (this.active) this.interrupt('Input, session, event, scramble or settings changed');
      this.contextKey = key; this.frozen = structuredClone(next); this.allowed = next.allowed;
      this.target = next.allowed && next.scramble ? scrambleState(next.scramble) : null;
      this.guide = this.target ? new ScrambleGuide(next.scramble) : null;
      this.recoveryGuide = null;
      this.guidanceError = false;
      this.attemptState = this.target ? 'scrambling' : 'idle';
      this.match();
    }
    this.render();
  }
  match(autoInspect = true) {
    if (this.active || this.attemptState === 'finalising' || !this.allowed || !this.stream?.state || !this.target) return;
    // With inspection off, a verified target can arm before a later snapshot's
    // turn notifications catch up. Those ordered turns still define execution.
    if (!this.stream.synchronized && !(this.stream.state === this.target && !this.frozen.inspection)) { this.attemptState = 'synchronizing'; return; }
    this.guide?.synchronize(this.stream.state);
    if (this.guide?.anchored) this.recoveryGuide = null;
    else void this.planGuidance();
    const wasMatched = this.attemptState === 'scramble matched';
    this.attemptState = this.stream.state === this.target ? (this.frozen.inspection ? 'scramble matched' : 'armed') : 'scrambling';
    if (autoInspect && !wasMatched && this.attemptState === 'scramble matched') this.inspect();
  }
  async planGuidance() {
    if (!this.guide || this.guide.anchored || this.recoveryGuide || this.guidancePlanning || this.active || !this.allowed || !this.stream?.state) return;
    const guide = this.guide;
    const state = this.stream.state;
    const epoch = this.epoch;
    this.guidancePlanning = true;
    this.guidanceError = false;
    try {
      const [{ f: puzzles }, { c: solve333 }] = await Promise.all([
        import('../vendor/cubing/chunks/chunk-BI4EPFJB.js'),
        import('../vendor/cubing/chunks/chunk-JHPJDX35.js'),
      ]);
      const puzzle = await puzzles['3x3x3'].kpuzzle();
      const pattern = puzzle.defaultPattern().applyTransformation(faceletsTransformation(puzzle, state));
      const solution = await solve333(pattern);
      if (epoch !== this.epoch || guide !== this.guide || !this.allowed || this.active || state !== this.stream?.state) return;
      const recovery = new ScrambleGuide(solution.toString(), state);
      if (recovery.target !== SOLVED) throw new Error('Guidance did not restore solved state');
      recovery.synchronize(state);
      this.recoveryGuide = recovery;
    } catch {
      if (epoch === this.epoch && guide === this.guide) this.guidanceError = true;
    } finally {
      this.guidancePlanning = false;
      const superseded = epoch !== this.epoch || guide !== this.guide || state !== this.stream?.state;
      if (superseded) void this.planGuidance();
      this.render();
    }
  }
  inspect() {
    if (this.attemptState !== 'scramble matched' || !this.allowed || !this.stream?.synchronized || this.timer.state !== 'idle' || !this.timer.inspectionEnabled) return;
    this.begin(); this.attemptState = 'inspection'; this.timer.startInspection(); this.render();
  }
  begin(initial = this.stream.state, at = performance.now()) {
    this.active = { id: crypto.randomUUID(), solveId: '', schemaVersion: SCHEMA, revision: 0,
      ownerUid: this.frozen.ownerUid || null, createdAt: Date.now(), createdMonotonic: at, context: structuredClone(this.frozen),
      initialFacelets: initial, scrambleVerified: initial === this.target,
      timingConvention: 'first-turn-to-final-turn', connections: [{ epoch: this.epoch, brand: this.brand, deviceModel: this.deviceInfo.name, hardware: structuredClone(this.hardware || {}) }],
      moves: [], rawEvents: [...this.stream.pendingSnapshots.values()].map(p=>p.raw), qualityIssues: [], annotations: [], analysisConfig: { profile: 'auto', crossFace: 'auto', pauseThresholdMs: 500 }, analysisVersion: 1 };
    this.active.solveId = this.active.id;
  }
  async connect(brand = 'gan') {
    const protocol = brand === 'moyu' ? this.moyu : this.protocol;
    if (!protocol || this.connection || ['requesting permission','connecting'].includes(this.connectionState)) return;
    const epoch = ++this.epoch; this.brand = brand; this.activeProtocol = protocol;
    this.connectionState = 'requesting permission'; this.render();
    try {
      // No await before this call: requestDevice retains click activation.
      const open = brand === 'moyu' ? protocol.connectCube : protocol.connectGanCube;
      const pending = open(async (device, fallback) => {
        if (epoch !== this.epoch) return null;
        this.connectionState='connecting';this.render();
        if (!fallback) return null;
        const value = window.prompt(t('Enter the Bluetooth address printed on your cube (used locally only):'));
        if (!value) return null;
        if (!/^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(value.trim())) throw new Error(t('Invalid Bluetooth address'));
        return value.trim();
      });
      const conn = await pending;
      if (epoch !== this.epoch) { await conn.disconnect(); return; }
      this.connection = conn; this.deviceName = conn.deviceName; this.hardware = null; this.battery = null;
      this.connectionState = 'reading initial state';
      this.stream = new SmartStream({ epoch, onMove: (raw, before, after) => this.move(raw, before, after),
        onState: state => { this.connectionState = 'connected'; try { this.preview.set(state); } catch { if (!this.previewFailed) this.notice(t('Preview unavailable; capture continues.')); this.previewFailed = true; } this.match(); this.render(); },
        onIssue: (reason,evidence) => {
          this.interrupt(reason);
          this.guide?.synchronize(null);
          this.recoveryGuide = null;
          const position = this.stream.positions.get(evidence?.serial), last=this.lastCapture;
          if (last?.completeness === 'complete' && last.connections[0].epoch === this.stream.epoch && /disagrees|mismatch/i.test(reason) && position >= last.moves[0]?.position && position <= last.moves.at(-1)?.position) void this.invalidateLast(reason,evidence);
          this.notice(t(reason)); void this.requestState();
        } });
      this.subscription = conn.events$.subscribe(event => {
        if (epoch !== this.epoch) return;
        this.lastReceived = performance.now();
        if (event.type === 'DISCONNECT') { void this.disconnect('Bluetooth disconnected'); return; }
        if (event.type === 'GYRO') { this.gyroSample(event); this.stream.flushPending(); return; }
        if (this.active && event.type !== 'GYRO') {
          this.active.rawCount = (this.active.rawCount || 0) + 1;
          this.active.rawBytes = (this.active.rawBytes || 0) + JSON.stringify(event).length + 100;
          if (this.active.rawCount >= MAX_RAW - 1 || this.active.rawBytes > MAX_BYTES * .4) this.interrupt('Capture evidence limit reached');
        }
        if (event.type === 'HARDWARE') {
          this.hardware = structuredClone(event);
          if (this.active) Object.assign(this.active.connections[0], { deviceModel: this.deviceInfo.name, hardware: structuredClone(this.hardware) });
        }
        if (event.type === 'BATTERY') this.battery = event.batteryLevel;
        this.stream.ingest(event);
        if (event.type === 'STATE_UNCERTAIN') {
          try { this.preview.set(null); } catch { /* Capture has already been interrupted. */ }
        }
        if (['HARDWARE', 'BATTERY', 'STATE_UNCERTAIN'].includes(event.type)) this.render();
      });
      // Subscribe before ANY command: FACELETS can precede command resolution.
      await conn.sendCubeCommand({ type: 'REQUEST_FACELETS' });
      for (const type of ['REQUEST_HARDWARE','REQUEST_BATTERY']) { if (epoch === this.epoch) await conn.sendCubeCommand({ type }); }
      if (epoch === this.epoch && !this.stream.state) { this.connectionState = 'initial state missing'; this.render(); }
    } catch (error) {
      if (epoch !== this.epoch) return;
      await this.disconnect();
      this.connectionState = error.name === 'NotFoundError' ? 'chooser cancelled' : error.name === 'NotAllowedError' || error.name === 'SecurityError' ? 'permission denied' : 'connection error';
      this.notice(`${t(this.connectionState)}: ${t(error.message)}`); this.render();
    }
  }
  async requestState() {
    if (this.requestPending) return;
    this.requestPending = true;
    const epoch = this.epoch;
    try { await Promise.resolve(); if (epoch === this.epoch) await this.connection?.sendCubeCommand({ type: 'REQUEST_FACELETS' }); }
    catch (e) { this.notice(t('Could not read cube state. Reconnect and retry.')); }
    finally { this.requestPending = false; }
  }
  gyroSample(event,at=performance.now()) {
    const quaternion=normalizeQuaternion(event.quaternion);
    if(!quaternion)return;
    this.latestGyro=quaternion;this.gyroSamples=(this.gyroSamples||0)+1;
    try {this.preview.orientation(quaternion,null,{smooth:true});} catch { /* Gyro rendering never owns recording. */ }
    if(!this.active?.moves.length)return;
    const orientation=this.active.orientation||={schemaVersion:1,reference:{...(this.preview.orientationReference||quaternion)},samples:[]};
    if(at-(orientation.samples.at(-1)?.receivedMonotonic??-Infinity)<ORIENTATION_INTERVAL_MS)return;
    if(orientation.samples.length>=MAX_ORIENTATION_SAMPLES){orientation.truncated=true;return;}
    orientation.samples.push({quaternion,receivedMonotonic:at});
  }
  async disconnect(reason = 'Cube disconnected') {
    this.interrupt(reason); ++this.epoch;
    this.subscription?.unsubscribe(); this.subscription = null;
    const conn = this.connection; this.connection = null; this.stream = null;
    this.activeProtocol = null; this.brand = null;
    this.hardware = null; this.deviceName = ''; this.battery = null;
    this.latestGyro=null;this.gyroSamples=0;this.preview.clearOrientation();
    this.connectionState = 'disconnected';
    this.guide?.synchronize(null);
    this.recoveryGuide = null;
    try { this.preview.set(null); } catch {} this.render();
    try { await conn?.disconnect(); } catch { /* Already disconnected. */ }
  }
  move(raw, before, after) {
    try { this.preview.turn?.(raw.move,before,after); } catch { /* Rendering cannot own capture. */ }
    this.sync();
    if (!this.allowed) return;
    if (raw.connectionSetup) {
      this.interrupt('Cube connection setup');
      this.guide?.synchronize(after);
      this.match(false);
      return;
    }
    if (!this.active && this.attemptState !== 'armed') {
      this.guide?.observe(raw.move, before, after);
      this.recoveryGuide?.observe(raw.move, before, after);
      if (this.guide?.anchored) this.recoveryGuide = null;
    }
    if (this.attemptState === 'scramble matched') { this.match(); return; } // inspection must be started explicitly
    if (this.attemptState === 'armed' && !this.active) { this.begin(before, raw.receivedMonotonic); }
    if (!this.active) return;
    if (!this.active.moves.length) {
      this.active.initialFacelets = before; this.active.penalty = 'none';
      this.timer.start(raw.receivedMonotonic); this.attemptState = 'running';
      this.active.inspectionMs = this.timer.inspectElapsed;
      this.active.penalty = this.timer.pendingPenalty || 'none';
      if(this.latestGyro)this.active.orientation={schemaVersion:1,reference:{...(this.preview.orientationReference||this.latestGyro)},
        samples:[{quaternion:{...this.latestGyro},receivedMonotonic:raw.receivedMonotonic}]};
    }
    this.active.moves.push({ ...raw, index: this.active.moves.length });
    this.active.moveBytes = (this.active.moveBytes || 0) + JSON.stringify(raw).length;
    if (this.active.moves.length >= MAX_MOVES || this.active.moveBytes > MAX_BYTES / 2) { this.interrupt('Capture limit reached'); return; }
    if (after === SOLVED) void this.finish('complete');
  }
  checkpoint() {
    if (!this.active) return;
    const value = structuredClone(this.active);
    value.rawEvents = this.evidence(this.active);
    this.emergency(value);
    this.pendingJournal = value;
    if (this.journalWriting) return;
    this.journalWriting = true;
    this.journalLock = this.journalLock.catch(() => {}).then(async () => {
      while (this.pendingJournal) { const latest = this.pendingJournal; this.pendingJournal = null; await KV.set(JOURNAL, latest); }
    }).catch(() => this.notice(t('Active capture is unsaved. Export recovery before closing.'))).finally(() => { this.journalWriting = false; });
  }
  evidence(active) {
    if (!this.stream) return active.rawEvents;
    // A snapshot may describe execution before its first MOVE notification.
    // Keep that earlier evidence alongside the later accepted turns.
    return [...active.rawEvents.filter(e => e.receivedMonotonic < active.createdMonotonic),
      ...this.stream.raw.filter(e => e.receivedMonotonic >= active.createdMonotonic)];
  }
  emergency(value = this.active) { try { localStorage.setItem('tagda:smartCube.active', JSON.stringify(value)); } catch { this.notice(t('Active capture is unsaved. Export recovery before closing.')); } }
  interrupt(reason) {
    if (!this.active) { this.attemptState = 'idle'; return; }
    this.active.qualityIssues.push(reason);
    if (this.active.moves.length) void this.finish('interrupted');
    else { this.active = null; this.timer.reset(); this.attemptState = 'idle'; }
  }
  async finish(completeness) {
    const active = this.active; if (!active) return;
    this.active = null; this.attemptState = 'finalising'; this.timer.reset();
    const capture = { ...active, ...timeline(active.moves, (this.activeProtocol || this.protocol)?.cubeTimestampLinearFit), completeness, rawEvents: this.evidence(active), endedAt: Date.now() };
    const orientation=orientationTimeline(active.orientation,active.moves,capture.measuredDurationMs);
    if(orientation)capture.orientation=orientation;
    if (completeness !== 'complete') capture.penalty = 'DNF';
    try { validateCapture(capture); } catch(e) { this.notice(e.message); this.showRecovery(capture); this.emergency(capture); return; }
    // Stage evidence before the central solve path. Stable ID survives retries.
    this.emergency(capture);
    try {
      this.lastCapture = capture; this.saveTask = this.save(capture);
      await this.saveTask;
      const saved = await Solves.get(capture.id);
      if (!saved || hasUnsavedLocalChange('solves', capture.id)) throw new Error(t('Solve could not be saved'));
      this.attemptState = completeness === 'complete' ? 'saved' : 'interrupted';
      this.journalLock = this.journalLock.catch(() => {}).then(() => KV.del(JOURNAL)); await this.journalLock;
      localStorage.removeItem('tagda:smartCube.active');
    } catch (e) { this.notice(e.message); this.showRecovery(capture); }
    this.render();
  }
  async invalidateLast(reason,evidence) {
    const original=this.lastCapture;
    this.lastCapture={...original,completeness:'interrupted'};
    await this.saveTask?.catch(()=>{});
    const latest=await SmartCaptures.get(original.id) || original;
    const capture={...latest,completeness:'interrupted',penalty:'DNF',revision:(latest.revision||0)+1,qualityIssues:[...(latest.qualityIssues||[]),reason],postSolveEvidence:[evidence]};
    this.lastCapture=capture;
    try { await this.save(capture);this.attemptState='interrupted';this.render(); } catch(e) { this.emergency(capture);this.showRecovery(capture);this.notice(e.message); }
  }
  showRecovery(capture) {
    this.recovery.replaceChildren(document.createTextNode(t('Recovered interrupted or unsaved capture.')),
      button('Retry saving', async () => { try { await this.save(capture); this.recovery.replaceChildren(); await KV.del(JOURNAL); localStorage.removeItem('tagda:smartCube.active'); } catch(e) { this.notice(e.message); } }),
      button('Export capture', () => { const a = document.createElement('a'); const url = URL.createObjectURL(new Blob([JSON.stringify(capture, null, 2)], { type:'application/json' })); a.href = url; a.download = `smart-cube-${capture.id}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }));
  }
  async restore() {
    try {
      const db = await KV.get(JOURNAL), emergency = JSON.parse(localStorage.getItem('tagda:smartCube.active') || 'null');
      const raw = emergency || db;
      if (!raw || await Solves.get(raw.id)) return;
      const capture = { ...raw, ...timeline(raw.moves, null), completeness: 'interrupted', penalty: 'DNF', qualityIssues: [...raw.qualityIssues, 'Recovered after reload; hardware interval unknown'] };
      const orientation=orientationTimeline(raw.orientation,raw.moves,capture.measuredDurationMs);
      if(orientation)capture.orientation=orientation;
      this.showRecovery(capture);
    } catch (e) { this.notice(t('Recovery could not be read. Export local data before clearing storage.')); }
  }
  async load() {
    // Both load up front: the Connect click has to reach requestDevice without awaiting.
    const failed = () => { this.notice(t('Bluetooth code could not load. Check the connection and retry.')); return null; };
    [this.protocol, this.moyu] = await Promise.all([
      import('../vendor/gan/gan-3.0.2.js').catch(failed),
      import('../vendor/moyu/moyu.js').catch(failed),
    ]);
    this.render();
  }
  get deviceInfo() { return smartCubeInfo(this.hardware, this.deviceName, !!this.latestGyro); }
  render() {
    if(document.hidden)return;
    this.host.dataset.attempt=this.attemptState;this.host.dataset.connected=String(!!this.connection);
    const connected=this.connectionState==='connected';
    const label=connected?(this.deviceName?.includes('Simulated')?'Demo cube':this.deviceInfo.name):t(this.connectionState);
    this.status.textContent=`${label}${connected&&this.battery!=null?` · ${this.battery}%`:''}`;
    this.status.classList.toggle('on',connected);
    text(this.connectButton,this.connection?'Disconnect':'Connect GAN');
    this.connectButton.disabled=!this.protocol||this.connectionState==='unsupported'||['requesting permission','connecting'].includes(this.connectionState);
    this.moyuButton.hidden=!!this.connection;
    this.moyuButton.disabled=!this.moyu||this.connectionState==='unsupported'||['requesting permission','connecting'].includes(this.connectionState);
    this.settingsButton.hidden=!connected;
    if (this.reportedConnection !== connected) {
      this.reportedConnection = connected;
      this.host.dispatchEvent(new CustomEvent('smart-cube-connection-change', { bubbles:true, detail:{connected} }));
    }
    const connectionStatus = JSON.stringify([this.connectionState, !!this.protocol, !!this.connection,
      this.deviceInfo.name, this.battery, this.preferences().inputMode]);
    if (this.reportedStatus !== connectionStatus) {
      this.reportedStatus = connectionStatus;
      this.host.dispatchEvent(new CustomEvent('smart-cube-status-change', { bubbles:true }));
    }
    this.armButton.disabled=this.attemptState!=='scramble matched'||!this.allowed;this.armButton.hidden=this.armButton.disabled;
    this.cancelButton.disabled=!this.active;this.cancelButton.hidden=!this.active;
    highlightScramble(this.scrambleHost, this.guide, this.allowed && !!this.guide);
    const completed = this.guide?.anchored ? this.guide.completed : 0;
    const moveCount = this.guide?.tokens.length || 0;
    const fraction = completed + (this.guide?.partial ? 0.5 : 0);
    this.progress.firstElementChild.style.width = `${moveCount ? fraction / moveCount * 100 : 0}%`;
    let correction = this.guide?.corrections || [];
    let restoring = false;
    if (!correction.length && this.recoveryGuide) {
      restoring = true;
      correction = this.recoveryGuide.corrections;
      if (!correction.length) {
        correction = this.recoveryGuide.tokens.slice(this.recoveryGuide.completed);
        if (this.recoveryGuide.partial) correction[0] = this.recoveryGuide.nextTurn;
      }
    }
    const fixing = connected && this.allowed && !this.active && this.attemptState === 'scrambling' && correction.length > 0;
    this.host.dataset.correcting = String(!!fixing);
    this.guidanceBox.hidden = !fixing;
    if (fixing) {
      this.guidanceTitle.textContent = t(restoring ? 'Restore starting position' : 'Wrong turn · do this to fix it');
      this.guidanceMove.textContent = correction[0];
      const remaining = correction.slice(1, 7).join(' ');
      this.guidanceTail.textContent = remaining ? `${t('then')} ${remaining}${correction.length > 7 ? ' …' : ''}` : t('then continue the highlighted scramble');
    }
    this.progress.hidden=!connected||!this.allowed||this.attemptState!=='scrambling';
    this.message.textContent=!this.allowed?t('Smart cube timing supports standard 3×3 practice only. Switch input in Cube settings.'):
      this.connectionState==='unsupported'?t('Bluetooth is unavailable here. Use Chrome or Edge, or switch input in Cube settings.'):
      !this.connection?t('Connect your cube to begin'):
      this.connection.protocolPatch && !this.stream?.state?t('Make one slow turn and undo it, then wait for the cube state'):
      this.attemptState==='running'?t('Recording every turn'):
      this.attemptState==='inspection'?t('First turn starts the timer'):
      this.attemptState==='synchronizing'?t('Waiting for matching turns from the cube…'):
      ['armed','scramble matched'].includes(this.attemptState)?t('Scramble matched · ready to solve'):
      this.attemptState==='saved'?t('Solve saved · click the time to analyse'):
      fixing ? t('Follow the correction above') :
      this.guidancePlanning ? t('Finding a route from your current position…') :
      this.guide && !this.guide.anchored ? t('Return the cube to solved to begin guided scrambling') :
      `${t('Follow the scramble')} · ${completed}/${moveCount}`;
  }
  dispose() { highlightScramble(this.scrambleHost, this.guide, false); this.timer.removeEventListener('cancel',this.onTimerCancel); clearInterval(this.checkpointTimer); window.removeEventListener('pagehide',this.onPageHide); document.removeEventListener('visibilitychange',this.onVisibility); document.removeEventListener('freeze',this.onFreeze); void this.disconnect(); this.preview.dispose(); }
}
