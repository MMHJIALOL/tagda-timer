/* Optional soundtrack for Tagda Wrapped. The recap itself is private and makes
   no outside request, so nothing here loads until the cuber presses Play.
   The track streams from the artist's official YouTube upload in YouTube's own
   player, which its terms require to stay visible (at least 200x200). */
import { el } from './util.js';

export const SONG = { title:'DON’T BE DUMB / TRIP BABY', artist:'A$AP Rocky', id:'SWOUqPpYDT8', from:100 };
const VOLUME = 70;

let api = null;
function loadPlayer() {
  if (window.YT?.Player) return Promise.resolve();
  return api ??= new Promise((resolve, reject) => {
    const script = el('script', { src:'https://www.youtube.com/iframe_api' });
    const timeout = setTimeout(() => fail(), 12000);
    const fail = () => {
      clearTimeout(timeout);
      script.remove();
      api = null; // a later press may try again
      reject(new Error('YouTube player unavailable'));
    };
    script.onerror = fail;
    window.onYouTubeIframeAPIReady = () => { clearTimeout(timeout); resolve(); };
    document.head.append(script);
  });
}

export function createMusic() {
  const credit = el('a', { class:'tdw-song', target:'_blank', rel:'noopener',
    href:'https://www.youtube.com/watch?v=' + SONG.id + '&t=' + SONG.from + 's' },
    el('b', {}, SONG.title), el('span', {}, SONG.artist));
  const button = el('button', { class:'tdw-btn tdw-sound', type:'button', onclick:() => toggle() });
  const screen = el('div', { class:'tdw-screen', hidden:true });
  const root = el('div', { class:'tdw-music', role:'group', 'aria-label':'Music' }, credit, button, screen);
  let state = 'off', player = null, fade = 0, closed = false;

  function show(next) {
    state = next;
    const label = { off:'Play music', loading:'Loading…', on:'Mute', muted:'Unmute', failed:'Try again' }[state];
    button.textContent = label;
    button.setAttribute('aria-label', state === 'off' ? 'Play music from YouTube' : label);
    button.disabled = state === 'loading';
    screen.hidden = state === 'off' || state === 'failed';
    root.dataset.state = state;
    root.parentElement?.classList.toggle('tdw-has-player', !screen.hidden);
  }
  function drop() {
    clearInterval(fade);
    try { player?.destroy(); } catch { /* the frame may already be gone */ }
    player = null;
    screen.replaceChildren();
  }
  function fail() {
    if (closed) return;
    drop();
    show('failed');
  }
  async function play() {
    show('loading');
    try { await loadPlayer(); } catch { return fail(); }
    if (closed) return;
    const slot = el('div');
    screen.replaceChildren(slot);
    let faded = false;
    player = new YT.Player(slot, {
      host:'https://www.youtube-nocookie.com', videoId:SONG.id,
      playerVars:{ start:SONG.from, playsinline:1, rel:0, origin:location.origin },
      events:{
        onReady() {
          if (closed) return;
          player.setVolume(0);
          player.playVideo();
          show('on');
        },
        onError:fail,
        onStateChange({ data }) {
          if (closed || !player) return;
          if (data === 1 && !faded) {
            faded = true;
            let volume = 0;
            fade = setInterval(() => {
              player.setVolume(volume = Math.min(VOLUME, volume + 4));
              if (volume === VOLUME) clearInterval(fade);
            }, 90);
          }
          if (data === 0) { player.seekTo(SONG.from, true); player.playVideo(); }
        },
      },
    });
  }
  function toggle() {
    if (state === 'off' || state === 'failed') play();
    else if (state === 'on') { player.mute(); show('muted'); }
    else if (state === 'muted') { player.unMute(); player.playVideo(); show('on'); }
  }
  show('off');
  return { root, toggle, close() { closed = true; drop(); } };
}
