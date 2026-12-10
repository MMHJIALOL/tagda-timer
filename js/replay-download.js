// Keep a stalled response body from leaving the replay button loading forever.
export async function downloadReplay(path, token) {
  for (const timeout of [12_000, 25_000]) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(path, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
        cache: timeout === 12_000 ? 'default' : 'reload',
      });
      if (!response.ok) return { response, blob: null };
      const blob = await response.blob();
      if (!blob.size) throw new Error('Empty replay');
      return { response, blob };
    } catch (error) {
      if (timeout === 25_000) throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}
