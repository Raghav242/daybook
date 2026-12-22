import type { User } from '../shared/api/contracts';

export type Row = Record<string, unknown> & { id: string };
export type Change = {
  operation: string;
  resource: string;
  before: Row | null;
  value: Partial<Row> | null;
  payment?: Record<string, unknown>;
  sent?: boolean;
  problem?: string;
};
export type Snapshot = {
  user: User;
  pages: Record<string, unknown>;
  queue: Change[];
  updated: number;
  recovered?: boolean;
};
type Envelope = {
  key?: CryptoKey;
  salt?: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
  ciphertext: ArrayBuffer;
};

async function database() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('daybook-private', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('accounts');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
}

async function access(id: string, data?: Envelope, previous?: Envelope) {
  const db = await database();
  try {
    return await new Promise<Envelope | undefined>((resolve, reject) => {
      const tx = db.transaction('accounts', data ? 'readwrite' : 'readonly', { durability: 'strict' });
      const store = tx.objectStore('accounts');
      const req = store.get(id);
      // A closing tab may still have an outstanding write. Check the last
      // envelope in the same transaction so an older snapshot cannot replace it.
      if (data)
        req.onsuccess = () => {
          const current: Envelope | undefined = req.result;
          if (current?.iv.toString() !== previous?.iv.toString()) {
            reject(Error('Your saved copy changed. Reopen Daybook before saving.'));
            tx.abort();
            return;
          }
          store.put(data, id);
        };
      tx.oncomplete = () => resolve(data || req.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const encoder = new TextEncoder();
export async function hasLegacy(id: string) {
  return !!(await access(id));
}

// Only old copies need the former secret. Never overwrite them during an upgrade.
export async function recoverLegacy(id: string, pass: string): Promise<Change[]> {
  const saved = await access(id);
  if (!saved?.salt) throw Error('No previous copy found.');
  const salt = saved.salt;
  const material = await crypto.subtle.importKey('raw', encoder.encode(pass), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  const clear = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: saved.iv, additionalData: encoder.encode(id) },
    key,
    saved.ciphertext,
  );
  const previous: Snapshot = JSON.parse(new TextDecoder().decode(clear));
  if (previous.user.id !== id) throw Error('Wrong account.');
  return previous.queue;
}

export async function openVault(id: string, initial?: Snapshot) {
  const slot = 'device:' + id;
  let saved = await access(slot);
  if (!saved && !initial) throw Error('No offline copy found.');
  const key =
    saved?.key ??
    (await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']));
  const additionalData = encoder.encode(id);
  let state: Snapshot;
  if (saved) {
    const clear = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: saved.iv, additionalData },
      key,
      saved.ciphertext,
    );
    state = JSON.parse(new TextDecoder().decode(clear));
    if (state.user.id !== id) throw Error('Wrong account.');
  } else state = initial!;
  async function persist(next: Snapshot) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData },
      key,
      encoder.encode(JSON.stringify(next)),
    );
    saved = await access(slot, { key, iv, ciphertext }, saved);
    state = next;
  }
  if (!saved) await persist(state);
  // Serialize read-modify-write and publish only after the IndexedDB transaction commits.
  let tail = Promise.resolve();
  function change(edit: (next: Snapshot) => void) {
    const job = tail.then(async () => {
      const next = structuredClone(state);
      edit(next);
      await persist(next);
    });
    tail = job.catch(() => {});
    return job;
  }
  return {
    get state() {
      return state;
    },
    change,
  };
}
