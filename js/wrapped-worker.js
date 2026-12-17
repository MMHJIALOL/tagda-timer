import { computeWrapped } from './wrapped-metrics.js';

// One snapshot, streamed in small batches. The page terminates this worker
// as soon as the job is complete or the recap is closed.
const solves = [];
self.addEventListener('message', ({ data }) => {
  if (!data.done) {
    solves.push(...data.solves);
    return;
  }
  try {
    self.postMessage({ metrics: computeWrapped({ ...data, solves }) });
  } catch {
    self.postMessage({ error: 'Could not build recap' });
  }
});
