import { APP_VERSION } from './version.js';

const requests = new Map();

export function loadWidgetStyle(name) {
  if (!requests.has(name)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL(`../css/${name}.css?v=${APP_VERSION}`, import.meta.url);
    const ready = new Promise((resolve, reject) => {
      link.onload = resolve;
      link.onerror = () => {
        requests.delete(name);
        link.remove();
        reject(new Error(`Could not load ${name}.css`));
      };
    });
    requests.set(name, ready);
    document.head.append(link);
  }
  return requests.get(name);
}
