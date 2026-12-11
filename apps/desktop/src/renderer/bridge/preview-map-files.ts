import type { MapFiles } from '../../core/world/map-library.js';

/** Uses the browser's file picker and downloads for portable map files. */
export const previewMapFiles: MapFiles = {
  open: () => new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.addEventListener('cancel', () => resolve(undefined), { once: true });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) void file.text().then(resolve, reject);
      else resolve(undefined);
    }, { once: true });
    input.click();
  }),
  async save(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name.replace(/[<>:"/\\|?*]/g, '_') + '.agentverse-map.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  },
};
