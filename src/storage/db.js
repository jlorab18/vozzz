// Envoltorio mínimo de IndexedDB (sin librerías).
//
// Base de datos «vozzz»:
//   projects: { id, name, updatedAt, createdAt, duration, trackCount, state, audioIds }
//   audio:    { id, kind: 'file', blob, name, type }      (bases: el archivo original)
//             { id, kind: 'pcm', sampleRate, channels: ArrayBuffer[] }  (grabaciones)

const DB_NAME = 'vozzz';
const VERSION = 1;
let dbPromise = null;

export function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('Este navegador no permite guardar proyectos (IndexedDB no disponible).'));
        return;
      }
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Cierra las otras pestañas de Vozzz para actualizar el almacenamiento.'));
    });
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

const wrap = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export async function get(store, key) {
  const db = await openDb();
  return wrap(db.transaction(store).objectStore(store).get(key));
}

export async function getAll(store) {
  const db = await openDb();
  return wrap(db.transaction(store).objectStore(store).getAll());
}

export async function getAllKeys(store) {
  const db = await openDb();
  return wrap(db.transaction(store).objectStore(store).getAllKeys());
}

// Escribe y borra en varios almacenes en una sola transacción (todo o nada)
export async function write({ put = {}, del = {} }) {
  const db = await openDb();
  const stores = [...new Set([...Object.keys(put), ...Object.keys(del)])];
  if (!stores.length) return;
  const tx = db.transaction(stores, 'readwrite');
  for (const [store, items] of Object.entries(put)) for (const item of items) tx.objectStore(store).put(item);
  for (const [store, keys] of Object.entries(del)) for (const key of keys) tx.objectStore(store).delete(key);
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Guardado cancelado'));
  });
}
