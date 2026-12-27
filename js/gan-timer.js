import { t } from './i18n.js';

// GAN-STv420D sends state changes on FFF5. FFF7 also notifies while idle
// and on single-pad touches, so never use it as a start/stop signal.
export function decodeGanTimer(view) {
  const n = view.byteLength;
  if (n !== 6 && n !== 10) return;
  if (view.getUint8(0) !== 0xfe || view.getUint8(1) !== n - 2 || view.getUint8(2) !== 1) return;
  let crc = 0xffff;
  for (let i = 2; i < n - 2; i++) {
    crc ^= view.getUint8(i) << 8;
    for (let bit = 0; bit < 8; bit++)
      crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  if (crc !== view.getUint16(n - 2, true)) return;
  const state = view.getUint8(3);
  if (state === 4) {
    if (n !== 10) return;
    const seconds = view.getUint8(5), ms = view.getUint16(6, true);
    if (seconds >= 60 || ms >= 1000) return;
    const timeMs = (60 * view.getUint8(4) + seconds) * 1000 + ms;
    if (timeMs) return { state, timeMs };
  } else if (state === 5 || n === 6) return { state };
}

export function ganTimerInput(timer, allowed) {
  const bar = document.querySelector('#gan-bar');
  const button = bar.querySelector('button');
  const status = bar.querySelector('[role=status]');
  const display = document.querySelector('#timer-display');
  const dot = bar.querySelector('.sm-dot');
  let link, running = false;

  function show(message, busy = false) {
    display.classList.toggle('gan-ready', message === 'Ready');
    display.classList.toggle('gan-hands', message === 'Hands on');
    status.textContent = t(message);
    button.textContent = link ? t('Disconnect') : t('Connect');
    button.disabled = busy;
    dot.className = 'sm-dot' + (busy ? ' wait' : link ? ' live' : '');
  }
  function abandon() {
    if (running && timer.state === 'running') timer.reset();
    running = false;
  }
  function close(message = 'GAN timer') {
    const old = link;
    link = null;
    old?.channel?.removeEventListener('characteristicvaluechanged', receive);
    old?.device?.removeEventListener('gattserverdisconnected', lost);
    old?.device?.gatt?.disconnect();
    abandon();
    if (old && timer.state === 'inspecting') timer.reset();
    show(message);
  }
  function lost() {
    close('Connection lost');
  }
  function receive(event) {
    if (event.target !== link?.channel) return;
    const packet = decodeGanTimer(event.target.value);
    if (!packet) return;
    switch (packet.state) {
      case 5:
        abandon();
        show('Reset');
        break;
      case 6: show('Hands on'); break;
      case 1: show('Ready'); break;
      case 2: case 7: show('GAN connected'); break;
      case 3:
        if (running || !allowed() || !['idle', 'inspecting'].includes(timer.state)) return;
        timer.start();
        running = timer.state === 'running';
        if (running) show('Running');
        break;
      case 4:
        if (!running) return;
        running = false;
        timer.stop(packet.timeMs);
        show('Stopped');
        break;
    }
  }
  button.onclick = async () => {
    button.blur();
    if (link) return close();
    const attempt = link = {};
    show('Connecting…', true);
    try {
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: 'GAN-ST' }], optionalServices: [0xfff0],
      });
      if (link !== attempt) return;
      attempt.device = device;
      device.addEventListener('gattserverdisconnected', lost);
      const server = await device.gatt.connect();
      if (link !== attempt) {
        if (link?.device !== device) server.disconnect();
        return;
      }
      const service = await server.getPrimaryService(0xfff0);
      if (link !== attempt) return;
      const channel = await service.getCharacteristic(0xfff5);
      if (link !== attempt) return;
      attempt.channel = channel;
      channel.addEventListener('characteristicvaluechanged', receive);
      await channel.startNotifications();
      if (link === attempt) show('GAN connected');
    } catch (err) {
      if (link === attempt) close(!attempt.device && err.name === 'NotFoundError'
        ? 'Pairing cancelled' : 'Could not connect. Check timer and retry.');
    }
  };
  return active => {
    bar.hidden = !active;
    if (!active && link) close();
    if (active && !link) {
      const supported = !!navigator.bluetooth?.requestDevice;
      button.hidden = !supported;
      show(supported ? 'GAN timer' : 'Use Chrome on desktop or Android with HTTPS');
    }
  };
}
