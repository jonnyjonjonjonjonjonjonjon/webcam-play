// Saves photos into a folder the player picked on this computer. The browser only
// lets a page write to a folder after someone has picked it by hand, once; the choice
// is remembered. Next time the browser may ask again, which needs a click or key press.

const DB = 'webcam-play', STORE = 'keep', KEY = 'photo-folder';

function db(mode, run) {
  return new Promise((ok, fail) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const t = open.result.transaction(STORE, mode), r = run(t.objectStore(STORE));
      t.oncomplete = () => { open.result.close(); ok(r.result); };
      t.onerror = t.onabort = () => { open.result.close(); fail(t.error); };
    };
  });
}

const ACCESS = { mode: 'readwrite' };

export class PhotoFolder {
  constructor() {
    this.dir = null;
    this.state = 'off';      // off | ask (folder known, the browser wants an OK first) | on
    this.busy = false;       // a browser window is open, waiting for the player
    this.loaded = this.load();
  }

  get possible() { return 'showDirectoryPicker' in window; }

  async load() {
    if (!this.possible) return;
    try {
      const dir = await db('readonly', (s) => s.get(KEY));
      if (!dir || this.dir) return;
      this.dir = dir;
      this.state = await dir.queryPermission(ACCESS) === 'granted' ? 'on' : 'ask';
    } catch (e) { console.warn('photo folder', e); }
  }

  // The folder from last time, if the browser wants a fresh OK. Call from a click or key press.
  async reopen() {
    if (this.state !== 'ask' || this.busy) return this.state === 'on';
    this.busy = true;
    try {
      if (await this.dir.requestPermission(ACCESS) === 'granted') {
        for await (const _ of this.dir.keys()) break; // throws if the folder is gone
        this.state = 'on';
      }
    } catch (e) {
      console.warn('photo folder', e);
      if (e.name === 'NotFoundError') await this.forget();
    }
    this.busy = false;
    return this.state === 'on';
  }

  // Let the player pick a folder. Call from a click or key press. False: they closed the window.
  async choose() {
    if (this.busy) return false;
    this.busy = true;
    try {
      this.dir = await window.showDirectoryPicker({ id: 'photos', startIn: 'desktop', ...ACCESS });
      this.state = 'on';
      await db('readwrite', (s) => s.put(this.dir, KEY)).catch((e) => console.warn('folder not remembered', e));
      return true;
    } catch (e) {
      if (e.name !== 'AbortError') console.warn('photo folder', e);
      return false;
    } finally { this.busy = false; }
  }

  async forget() {
    this.dir = null;
    this.state = 'off';
    await db('readwrite', (s) => s.delete(KEY)).catch(() => {});
  }

  // Throws if the photo could not be written (folder deleted, disk full, permission gone).
  async save(canvas, name) {
    const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.93));
    if (!blob) throw new Error('no picture');
    try {
      const file = await this.dir.getFileHandle(name, { create: true });
      const out = await file.createWritable();
      await out.write(blob);
      await out.close();
    } catch (e) {
      this.state = 'ask';
      throw e;
    }
  }
}
