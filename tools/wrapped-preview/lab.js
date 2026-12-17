'use strict';
const local = location.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
if (!local) document.getElementById('denied').hidden = false;
else {
  document.getElementById('lab').hidden = false;
  const layout = new URLSearchParams(location.search).get('width') === 'phone' ? 'phone' : 'wide';
  document.querySelector('[data-layout="' + layout + '"]').setAttribute('aria-current','page');
  document.getElementById('studies').classList.toggle('phone', layout === 'phone');
  for (const frame of document.querySelectorAll('iframe[data-src]')) frame.src = frame.dataset.src;
}
