const allowed = location.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
if (!allowed) {
  document.getElementById('denied').hidden = false;
} else {
  document.getElementById('preview').hidden = false;
  const label = (id, value) => { document.getElementById(id).textContent = value; };
  const btn = document.getElementById('demo-button');
  const note = document.getElementById('demo-note');
  const now = Date.UTC(2026, 11, 17, 10, 30);
  let wrapped;
  function samples() {
    const solves = [];
    const months = [2, 6, 8, 7, 10, 5, 11, 9, 16, 14, 12, 6];
    months.forEach((n, month) => {
      for (let day = 1; day <= n; day++) {
        const count = 12 + ((day * 7 + month * 3) % 20);
        for (let i = 0; i < count; i++) {
          const event = i % 13 === 0 ? '222' : i % 11 === 0 ? '333oh' : '333';
          const timeMs = (event === '222' ? 4300 : event === '333oh' ? 29800 : 18900) - month * (event === '222' ? 90 : 430) + ((day * 1257 + i * 763 + month * 421) % 6200);
          solves.push({
            id: 'demo-' + solves.length, event, mode: 'wca', sessionId: event + '-demo',
            createdAt: Date.UTC(2026, month, day, 8, i * 2), timeMs,
            inspectionMs: 4000 + ((day * 31 + i * 191) % 5000),
            penalty: i === 16 && day % 7 === 0 ? 'DNF' : i === 8 && day % 3 === 0 ? '+2' : 'none'
          });
        }
      }
    });
    return solves;
  }
  let metrics, openWrapped, share;
  const loadStyle = () => new Promise((resolve, reject) => {
    const node = document.createElement('link');
    node.rel = 'stylesheet';
    node.href = '/css/wrapped.css';
    node.addEventListener('load', resolve, {once:true});
    node.addEventListener('error', () => { node.remove(); reject(new Error('Recap style unavailable')); }, {once:true});
    document.head.append(node);
  });
  const load = async () => {
    const values = await Promise.allSettled([
      import('/js/wrapped-metrics.js'),
      import('/js/wrapped-ui.js'),
      import('/js/wrapped-share.js')
    ]);
    if (values[0].status === 'fulfilled' && typeof values[0].value.computeWrapped === 'function') {
      metrics = values[0].value.computeWrapped({solves:samples(), year:2026, timeZone:'Asia/Kolkata', now});
      label('check-metrics','Available');
      label('sample-count',metrics.attemptCount.toLocaleString('en-IN'));
    } else label('check-metrics','In progress');
    if (values[1].status === 'fulfilled' && typeof values[1].value.openWrapped === 'function') {
      openWrapped = values[1].value.openWrapped;
      label('check-story','Functional sample');
    } else label('check-story','In progress');
    if (values[2].status === 'fulfilled' && typeof values[2].value.createWrappedCard === 'function') {
      share = values[2].value;
      label('check-card','Available');
    } else label('check-card','In progress');
    if (metrics && openWrapped) {
      btn.disabled = false;
      note.textContent = 'Made-up solves only. Your timer history and preferences stay untouched.';
      if (new URLSearchParams(location.search).get('demo') === '1') btn.click();
    } else note.textContent = 'The recap is still being wired up. Refresh this page to see what has landed.';
  };
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      if (!document.querySelector('link[href="/css/wrapped.css"]')) await loadStyle();
      wrapped = openWrapped({
        metrics, scope:'demo', createCard:share ? (m, options) => share.createWrappedCard(m, options) : undefined,
        onShare:share?.shareWrappedCard,onDownload:share?.downloadWrappedCard,
        onClose:() => { btn.disabled = false; btn.focus(); }
      });
    } catch {
      note.textContent = 'The functional sample could not open. The design comparison is still available.';
      btn.disabled = false;
    }
  });
  load().catch(() => { note.textContent = 'The sample check did not finish. Refresh to try again.'; });
}
