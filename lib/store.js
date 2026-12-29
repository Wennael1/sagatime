// Petit stockage JSON sur disque (écriture atomique, différée).
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function jsonStore(file, initial = {}) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    data = structuredClone(initial);
  }
  let timer = null;

  function flush() {
    timer = null;
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, file);
  }

  return {
    get data() { return data; },
    save() {
      if (!timer) timer = setTimeout(flush, 500);
    },
    flushNow() {
      if (timer) clearTimeout(timer);
      flush();
    },
  };
}
