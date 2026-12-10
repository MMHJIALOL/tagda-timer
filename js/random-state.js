// Keep the vendor loader small so a fresh page can start the 3x3 solver
// while the timer's own modules and saved session are still loading.
const sources = [
  new URL('../vendor/cubing/cubing/scramble.js', import.meta.url).href,
  'https://cdn.cubing.net/v0/js/cubing/scramble',
];

let loading;
let failed = false;
let first3x3;

export function cubing() {
  return loading ??= (async () => {
    for (const src of sources) {
      try {
        const mod = await import(/* @vite-ignore */ src);
        if (mod.randomScrambleForEvent) return mod.randomScrambleForEvent;
      } catch (err) {
        console.warn('[scramble] could not load', src, err.message);
      }
    }
    failed = true;
    console.warn('[scramble] cubing.js unavailable — using fallback generator');
    return null;
  })();
}

export const cubingAvailable = () => !failed;

export function prime3x3() {
  first3x3 ??= cubing().then(gen => gen?.('333')).catch(() => null);
}

export function takePrimed3x3() {
  const first = first3x3;
  first3x3 = null;
  return first;
}
