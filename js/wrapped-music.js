/* The soundtrack for Tagda Wrapped. It starts as soon as the recap opens, and
   Mute is remembered for next time. The track streams from the artist's official
   YouTube upload in YouTube's own player, which its terms require to stay
   visible (at least 200x200). No solve or account data goes with the request. */
import { el } from './util.js';

export const SONG = { title:'DON’T BE DUMB / TRIP BABY', artist:'A$AP Rocky', id:'SWOUqPpYDT8', from:100 };
const VOLUME = 70;

const HOST = 'https://www.youtube-nocookie.com';
const MUTED_KEY = 'tagda-wrapped-muted';

// This module loads while the cuber is reaching for the button, so the
// connections are already open when the player is added.
for (const href of [HOST, 'https://www.youtube.com']) document.head.append(el('link', { rel:'preconnect', href }));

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
  let state, player = null, ready = false, blocked = 0, closed = false, muted = false;
  try { muted = localStorage.getItem(MUTED_KEY) === '1'; } catch { /* storage is off */ }

  function show(next) {
    state = next;
    button.textContent = { on:'Mute', muted:'Unmute', waiting:'Play music', failed:'Retry music' }[state];
    screen.hidden = state === 'failed';
    root.dataset.state = state;
    root.parentElement?.classList.toggle('tdw-has-player', !screen.hidden);
  }
  function drop() {
    clearTimeout(blocked);
    try { player?.destroy(); } catch { /* the frame may already be gone */ }
    player = null;
    ready = false;
    screen.replaceChildren();
  }
  function fail() {
    if (closed) return;
    drop();
    show('failed');
  }
  // The frame starts the song by itself. YouTube's script is only needed for
  // Mute and looping, so it loads alongside instead of holding the music up.
  async function play() {
    if (!navigator.onLine) return show('failed');
    const query = new URLSearchParams({ autoplay:1, start:SONG.from, playsinline:1, rel:0,
      enablejsapi:1, origin:location.origin, ...(muted && { mute:1 }) });
    const frame = el('iframe', { title:SONG.title + ' by ' + SONG.artist, width:200, height:200,
      allow:'autoplay; encrypted-media', referrerpolicy:'strict-origin-when-cross-origin',
      src:HOST + '/embed/' + SONG.id + '?' + query });
    screen.replaceChildren(frame);
    show(muted ? 'muted' : 'on');
    try { await loadPlayer(); } catch { return fail(); }
    if (closed || !frame.isConnected) return;
    player = new YT.Player(frame, { events:{
      onReady() {
        if (closed) return;
        ready = true;
        player.setVolume(VOLUME);
        player[muted ? 'mute' : 'unMute']();
        // Some browsers hold sound back until the page is pressed.
        blocked = setTimeout(() => { if (![1, 3].includes(player?.getPlayerState())) show('waiting'); }, 1500);
      },
      onError:fail,
      onStateChange({ data }) {
        if (closed || !player) return;
        if (data === 1) { clearTimeout(blocked); show(muted ? 'muted' : 'on'); }
        if (data === 0) { player.seekTo(SONG.from, true); player.playVideo(); }
      },
    } });
  }
  function toggle() {
    if (state === 'failed') return play();
    if (state === 'waiting') return nudge();
    muted = !muted;
    try { localStorage.setItem(MUTED_KEY, muted ? '1' : '0'); } catch { /* lasts for this visit */ }
    if (ready) player[muted ? 'mute' : 'unMute'](); // otherwise onReady applies it
    show(muted ? 'muted' : 'on');
  }
  // Any press on the recap is enough to start a song the browser held back.
  function nudge() { if (state === 'waiting' && ready) player.playVideo(); }
  return { root, start:play, nudge, close() { closed = true; drop(); } };
}
