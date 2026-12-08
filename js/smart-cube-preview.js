import { netColors, onPuzzleColorsChanged } from './puzzle-colors.js';
import { CubeView } from './cube.js';
import { fromFacelets, CORNER_NAMES, EDGE_NAMES, FACES } from './cube3.js';
import { rotateFacelets } from './cubenet.js';
import { normalizeQuaternion, relativeQuaternion, rendererQuaternion, multiplyQuaternion, interpolateQuaternion, IDENTITY_QUATERNION } from './smart-cube-gyro.js';

const maps = new WeakMap();
let canRender3D;

function supports3D() {
  if (canRender3D !== undefined) return canRender3D;
  try {
    const context = document.createElement('canvas').getContext('webgl2');
    canRender3D = !!context;
    context?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    canRender3D = false;
  }
  return canRender3D;
}
// Cubing and the recorder order cubies differently. Identify each position by
// its incident face moves, then translate permutations without solving the cube.
export function faceletsTransformation(kpuzzle, facelets) {
  let mapping = maps.get(kpuzzle);
  if (!mapping) {
    mapping = {};
    for (const [orbit,names] of [['CORNERS',CORNER_NAMES],['EDGES',EDGE_NAMES]]) {
      const moves = FACES.map(f=>kpuzzle.moveToTransformation(f).transformationData[orbit]);
      const toRecorder = names.map((_,i)=> {
        const faces=FACES.filter((f,j)=>moves[j].permutation[i]!==i);
        return names.findIndex(n=>n.length===faces.length&&faces.every(f=>n.includes(f)));
      });
      if(toRecorder.some(i=>i<0))throw new Error('Cube renderer mapping unavailable');
      mapping[orbit]={toRecorder,toRenderer:toRecorder.map((_,i)=>toRecorder.indexOf(i))};
    }
    maps.set(kpuzzle,mapping);
  }
  const state=fromFacelets(facelets), identity=kpuzzle.identityTransformation(), data={...identity.transformationData};
  for(const [orbit,offset,orientation] of [['CORNERS',0,8],['EDGES',16,28]]) {
    const {toRecorder,toRenderer}=mapping[orbit];
    data[orbit]={permutation:toRecorder.map(i=>toRenderer[state[offset+i]]),orientationDelta:toRecorder.map(i=>state[orientation+i])};
  }
  return new identity.constructor(kpuzzle,data);
}

// Same CubeView/twisty-player as the keyboard virtual cube, with a sticker net
// only as a low-resource fallback. Recording never waits for this renderer.
export class SmartPreview {
  constructor(host) {
    this.host=host;this.state=null;this.pending=0;this.frame=0;this.disposed=false;
    this.gyroEnabled=true;
    this.turnQueue=[];
    this.root=document.createElement('div');this.root.className='smart-preview';
    this.stage=document.createElement('div');this.stage.className='smart-twisty-stage';
    this.netRoot=document.createElement('div');this.netRoot.className='smart-sticker-net';
    this.stickers=[];
    for(const face of 'URFDLB') {
      const side=document.createElement('div');side.className=`smart-face smart-face-${face}`;side.setAttribute('aria-label',`${face} face`);
      for(let i=0;i<9;i++){const sticker=document.createElement('span');side.append(sticker);this.stickers.push(sticker);}
      this.netRoot.append(side);
    }
    this.root.append(this.stage,this.netRoot);host.append(this.root);
    this.view=new CubeView(this.stage,null);this.view.backView='none';
    this.unsubscribe = onPuzzleColorsChanged(async () => {
      if (this.ready) {
        await this.ready;
        if (!this.disposed && this.view.player) await this.prepare();
      }
      this.set(this.state,{rotation:this.rotation});
    });
    this.net(matchMedia('(prefers-reduced-motion: reduce)').matches);
    this.ready ??= Promise.resolve();
  }
  async prepare() {
    try {
      if(!this.view.ready&&!await this.view.init())throw new Error('3D preview unavailable');
      if(this.disposed){this.view.dispose();return;}
      this.view.setHints(!!this.showHints);
      this.view.player.setAttribute('experimental-facelet-scale', '0.88');
      this.view.player.experimentalHintFaceletsElevation = 1.15;
      this.view.player.setAttribute('experimental-initial-hint-facelets-animation', 'none');
      const player = this.view.player;
      if (!player.hasAttribute('camera-latitude')) this.view.setOrbit({ latitude: 24, longitude: 32, distance: 6 });
      this.kpuzzle=await this.view.player.experimentalModel.kpuzzle.get();
      if (this.disposed || player !== this.view.player) return;
      for (const canvas of await player.experimentalCurrentCanvases()) {
        canvas.addEventListener('webglcontextlost', () => this.net(true), { once: true });
      }
      const object=await player.experimentalCurrentThreeJSPuzzleObject?.();
      if(this.disposed||player!==this.view.player)return;
      if(object!==this.orientationObject) {
        this.orientationObject=object;
        this.appliedState=null;
        this.appliedMove=null;
        this.appliedTimestamp=null;
        this.baseOrientation=object?.quaternion.clone();
      }
      this.paintOrientation();
      if(this.replayProgram)await this.prepareReplay();
      if(!this.disposed){this.root.classList.add('smart-3d-ready');this.paint();}
    } catch {if(!this.disposed)this.net(true);}
  }
  turn(move,before,after) {
    if (this.root.classList.contains('smart-net')) return;
    if (this.turnQueue.length === 12) this.turnQueue.shift();
    this.turnQueue.push({move,before,after});
  }

  schedulePaint() {
    if (!this.pending && !this.disposed) {
      this.pending=requestAnimationFrame(now=>{this.pending=0;this.paint(now);this.frame++;});
    }
  }

  set(state, { instant = false, rotation = '' } = {}) {
    if (this.disposed) return;
    if (instant || (this.turnQueue.at(-1)?.after !== state && this.state !== state)) {
      this.turnQueue.length=0;
      this.activeTurn=null;
    }
    this.state=state;
    this.rotation=rotation;
    this.schedulePaint();
  }

  applyPose(state, move='', fraction=0) {
    const model=this.view.player.experimentalModel;
    if (this.appliedState!==state) {
      model.setupTransformation.set(faceletsTransformation(this.kpuzzle,state));
      this.appliedState=state;
    }
    if (this.appliedMove!==move) {
      model.alg.set(move);
      this.appliedMove=move;
    }
    const timestamp=fraction * (move.endsWith('2') ? 1500 : 1000);
    if (this.appliedTimestamp!==timestamp) {
      model.timestampRequest.set(timestamp);
      this.appliedTimestamp=timestamp;
    }
  }

  applyState(state) {
    const model=this.view.player.experimentalModel;
    // The renderer's catch-up rotation is independent of pause/timestamp.
    // Clear it too, or a scrub can show part of the previous turn on a new state.
    model.catchUpMove.set({move:null,amount:0});
    model.alg.set('');model.setupTransformation.set(faceletsTransformation(this.kpuzzle,state));
    this.view.player.pause?.();
    this.view.player.jumpToStart?.();
  }
  setReplay(initial, moves) {
    const alg=moves.map(turn=>turn.move).join(' ');
    if(alg===this.replayProgram?.alg&&initial===this.replayProgram.initial)return;
    this.replayProgram=alg ? {initial,alg,step:0,fraction:0,timestamps:null} : null;
    if(this.replayProgram&&this.root.classList.contains('smart-3d-ready'))void this.prepareReplay();
  }
  async prepareReplay() {
    const program=this.replayProgram,player=this.view.player;
    if(!program||!this.kpuzzle||!player)return;
    const model=player.experimentalModel;
    try {
      program.timestamps=null;
      program.lastTimestamp=null;
      this.applyState(program.initial);
      model.alg.set(program.alg);
      // Use the player's own move intervals for fractional animation. The
      // replay supplies the recorded clock, including pauses between turns.
      const indexer=await model.indexer.get();
      if(this.disposed||program!==this.replayProgram||player!==this.view.player)return;
      program.timestamps=Array.from({length:indexer.numAnimatedLeaves()},(_,index)=>indexer.indexToMoveStartTimestamp(index));
      program.timestamps.push(indexer.algDuration());
      this.replayAt(program.step,program.fraction);
    } catch {
      if(!this.disposed&&program===this.replayProgram&&player===this.view.player)this.net(true);
    }
  }
  replayAt(step, fraction) {
    const program=this.replayProgram;
    if(!program)return;
    program.step=step;
    program.fraction=fraction;
    if(!program.timestamps||this.root.classList.contains('smart-net'))return;
    const start=program.timestamps[step],end=program.timestamps[step+1]??start;
    const timestamp=start+(end-start)*fraction;
    if(timestamp===program.lastTimestamp)return;
    program.lastTimestamp=timestamp;
    this.view.player.timestamp=timestamp;
  }
  paint(now=performance.now()) {
    if (this.disposed) return;
    const useNet=this.root.classList.contains('smart-net');
    if (useNet && (this.netState!==this.state || this.netRotation!==this.rotation)) {
      this.netState=this.state;
      this.netRotation=this.rotation;
      const facelets=rotateFacelets(this.state,this.rotation);
      this.stickers.forEach((sticker,i)=>{sticker.style.backgroundColor=netColors[facelets?.[i]]||'#48485c';});
    }
    if (!this.kpuzzle || !this.state || useNet) return;
    if (this.replayProgram) {
      this.replayAt(this.replayProgram.step,this.replayProgram.fraction);
      return;
    }
    try {
      if (this.activeTurn && now>=this.activeTurn.end) this.activeTurn=null;
      if (!this.activeTurn && this.turnQueue.length) {
        const turn=this.turnQueue.shift();
        const duration=Math.max(24,Math.min(turn.move.endsWith('2')?120:90,180/(this.turnQueue.length+1)));
        this.activeTurn={...turn,start:now,end:now+duration};
      }
      if (this.activeTurn) {
        const {before,move,start,end}=this.activeTurn;
        const progress=Math.min(1,Math.max(0,(now-start)/(end-start)));
        this.applyPose(before,move,progress);
        this.schedulePaint();
      } else {
        this.applyPose(this.state);
      }
    } catch { this.net(true); }
  }

  net(on) {
    const useNet = on || !supports3D();
    this.root.classList.toggle('smart-net', useNet);
    if (useNet) {
      this.turnQueue.length=0;this.activeTurn=null;this.schedulePaint();
    }
    this.paintOrientation();
    if (!useNet) {
      if (!this.view.ready && !this.starting) {
        this.starting = true;
        this.ready = this.prepare().finally(() => { this.starting = false; });
      }
      if(this.replayProgram)this.replayAt(this.replayProgram.step,this.replayProgram.fraction);
      this.set(this.state,{rotation:this.rotation});
    }
    return this.ready || Promise.resolve();
  }
  hints(on) {
    this.showHints = !!on;
    this.view.setHints(this.showHints);
  }
  orientation(value,reference=null,{smooth=false}={}) {
    const q=normalizeQuaternion(value);
    if(!q||this.disposed)return false;
    this.latestOrientation=q;
    this.orientationReference=normalizeQuaternion(reference)||this.orientationReference||q;
    if (!smooth || !this.displayOrientation) this.displayOrientation=q;
    this.scheduleOrientation();
    return true;
  }

  scheduleOrientation() {
    if (!this.orientationFrame && this.orientationObject && this.gyroEnabled
        && !this.root.classList.contains('smart-net') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.orientationFrame=requestAnimationFrame(now=>{
        this.orientationFrame=0;
        const elapsed=Math.min(48,now-(this.lastOrientationFrame??now-16));
        this.lastOrientationFrame=now;
        const shown=this.displayOrientation,target=this.latestOrientation;
        if (shown && target) {
          const dot=Math.abs(shown.x*target.x+shown.y*target.y+shown.z*target.z+shown.w*target.w);
          this.displayOrientation=dot>0.99999?target:interpolateQuaternion(shown,target,1-Math.exp(-elapsed/45));
          if (this.displayOrientation!==target) this.scheduleOrientation();
        }
        this.paintOrientation();
      });
    }
  }

  paintOrientation() {
    if(!this.orientationObject||this.disposed)return;
    try {
      const enabled=this.gyroEnabled&&!this.root.classList.contains('smart-net')&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
      const relative=enabled&&this.displayOrientation?rendererQuaternion(relativeQuaternion(this.orientationReference,this.displayOrientation)):IDENTITY_QUATERNION;
      const q=multiplyQuaternion(this.baseOrientation,relative);
      this.orientationObject.quaternion.set(q.x,q.y,q.z,q.w);
      this.orientationObject.scheduleRenderCallback?.();
    } catch { this.orientationObject=null; }
  }
  gyro(on) {this.gyroEnabled=!!on;this.displayOrientation=this.latestOrientation;this.paintOrientation();}
  clearOrientation() {this.latestOrientation=null;this.displayOrientation=null;this.orientationReference=null;this.paintOrientation();}
  reset() {this.view.setOrbit({ latitude:24, longitude:32, distance:6 });this.orientationReference=this.latestOrientation;this.displayOrientation=this.latestOrientation;this.paintOrientation();}
  dispose() {this.disposed=true;cancelAnimationFrame(this.pending);cancelAnimationFrame(this.orientationFrame);this.unsubscribe();this.orientationObject=null;this.view.dispose();this.root.remove();}
}
