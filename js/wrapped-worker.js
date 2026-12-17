import { computeWrapped } from './wrapped-metrics.js';

// One job; the page terminates this worker on result, cancel or form close.
self.addEventListener('message', ({ data }) => {
  try {
    self.postMessage({ metrics: computeWrapped(data) });
  } catch {
    self.postMessage({ error: 'Could not build recap' });
  }
}, { once: true });
