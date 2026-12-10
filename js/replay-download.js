const IDLE_TIMEOUT = 12_000;
const ATTEMPTS = 3;

// Keep the bytes already received when a replay transfer stalls or disconnects.
export async function downloadReplay(path, token) {
  const chunks = [];
  let received = 0;
  let size = 0;
  let etag = null;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const controller = new AbortController();
    let timer;
    const resetTimeout = () => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), IDLE_TIMEOUT);
    };
    try {
      resetTimeout();
      const headers = { Authorization: `Bearer ${token}` };
      if (received && size && etag) {
        headers.Range = `bytes=${received}-`;
        headers['If-Match'] = etag;
      }
      const response = await fetch(path, {
        headers,
        signal: controller.signal,
        cache: attempt ? 'reload' : 'default',
      });
      if (!response.ok) return { response, blob: null };

      if (response.status === 206) {
        const end = size - 1;
        if (!headers.Range || response.headers.get('etag') !== etag ||
            response.headers.get('content-range') !== `bytes ${received}-${end}/${size}`) {
          throw new Error('Unexpected replay range');
        }
      } else {
        received = 0;
        chunks.length = 0;
        size = Number(response.headers.get('x-replay-size')) || 0;
        etag = response.headers.get('etag');
      }

      const reader = response.body.getReader();
      resetTimeout();
      while (!size || received < size) {
        const { done, value } = await reader.read();
        if (done) break;
        resetTimeout();
        chunks.push(value);
        received += value.byteLength;
      }
      reader.cancel().catch(() => {});
      if (!received || (size && received !== size)) throw new Error('Incomplete replay');
      return { response, blob: new Blob(chunks, { type: response.headers.get('content-type') || '' }) };
    } catch (error) {
      controller.abort();
      if (attempt === ATTEMPTS - 1) throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}
