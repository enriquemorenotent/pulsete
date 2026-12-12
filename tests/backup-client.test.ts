import assert from 'node:assert/strict';
import test from 'node:test';
import { backupFileLimitBytes, encryptedBackupMagic, protectedUploadType } from '../shared/backup.js';
import { backupPassword } from './helpers/backup-fixtures.js';
import {
  downloadFullBackup,
  importFullBackup,
  inspectBackupFile,
  protectedBackupUpload,
  readPulseteBrowserPreferences,
} from '../web/src/backup-client.js';
import { createDocumentTestDouble } from './helpers/browser-test-doubles.js';

test('downloadFullBackup relies on the SQLite backup and downloads the attachment', async () => {
  const restore = installBrowserStubs();
  const fetchCalls: Array<{ body: unknown; url: string }> = [];
  const clicked: Array<{ download: string; href: string }> = [];
  const link = {
    download: '',
    href: '',
    style: { display: '' },
    click() {
      clicked.push({ download: this.download, href: this.href });
    },
    remove() {},
  };
  globalThis.fetch = (async (input, init) => {
    fetchCalls.push({ body: init?.body, url: String(input) });
    return new Response('pulsete.backup.v3\n' + 'x'.repeat(100), {
      status: 200,
      headers: {
        'Content-Disposition': 'attachment; filename="pulsete-test.pulsete-backup"',
      },
    });
  }) as typeof fetch;
  globalThis.document = createDocumentTestDouble({
    createElement: () => link,
    body: { append() {} },
  });
  globalThis.URL.createObjectURL = () => 'blob:backup';
  globalThis.URL.revokeObjectURL = () => {};

  try {
    window.localStorage.setItem('pulsete.sidebar.width', '320');
    window.localStorage.setItem('other.setting', 'ignored');
    await downloadFullBackup(backupPassword);

    assert.equal(fetchCalls[0].url, '/api/backups/export');
    assert.deepEqual(JSON.parse(String(fetchCalls[0].body)), { password: backupPassword });
    assert.deepEqual(clicked, [{
      download: 'pulsete-test.pulsete-backup',
      href: 'blob:backup',
    }]);
  } finally {
    restore();
  }
});

test('importFullBackup restores returned Pulsete preferences and reloads', async () => {
  const restore = installBrowserStubs();
  let reloaded = false;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({
      browserPreferences: {
        ignored: 'value',
        'pulsete.sidebar.width': '384',
      },
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;
  Object.assign(window.location, {
    reload() {
      reloaded = true;
    },
  });

  try {
    window.localStorage.setItem('pulsete.sidebar.width', '320');
    window.localStorage.setItem('other.setting', 'kept');
    await importFullBackup(new Blob(['backup']));

    assert.equal(window.localStorage.getItem('pulsete.sidebar.width'), '384');
    assert.equal(window.localStorage.getItem('other.setting'), 'kept');
    assert.equal(reloaded, true);
  } finally {
    restore();
  }
});

test('readPulseteBrowserPreferences ignores non-Pulsete local storage keys', () => {
  const restore = installBrowserStubs();
  try {
    window.localStorage.setItem('pulsete.hideOfflineFriends', 'true');
    window.localStorage.setItem('vite.theme', 'dark');

    assert.deepEqual(readPulseteBrowserPreferences(), {
      'pulsete.hideOfflineFriends': 'true',
    });
  } finally {
    restore();
  }
});

const installBrowserStubs = () => {
  const original = {
    createObjectURL: globalThis.URL.createObjectURL,
    document: globalThis.document,
    fetch: globalThis.fetch,
    revokeObjectURL: globalThis.URL.revokeObjectURL,
    window: globalThis.window,
  };
  const storage = createMemoryLocalStorage();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: storage,
      location: { reload() {} },
    },
  });
  return () => {
    globalThis.fetch = original.fetch;
    globalThis.document = original.document;
    globalThis.URL.createObjectURL = original.createObjectURL;
    globalThis.URL.revokeObjectURL = original.revokeObjectURL;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: original.window,
    });
  };
};

const createMemoryLocalStorage = (): Storage => {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear() {
      values.clear();
    },
    getItem(key: string) {
      return values.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(values.keys())[index] ?? null;
    },
    removeItem(key: string) {
      values.delete(key);
    },
    setItem(key: string, value: string) {
      values.set(key, value);
    },
  };
};

test('the file picker inspects only the prefix, rejects oversized files and recognizes both backup families', async () => {
  const prefix = new Blob([encryptedBackupMagic, 'x'.repeat(100)]);
  const encrypted = {
    size: backupFileLimitBytes,
    slice(start: number, end: number) {
      assert.equal(start, 0);
      assert.equal(end, encryptedBackupMagic.length);
      return prefix.slice(start, end);
    },
  };
  assert.equal(await inspectBackupFile(encrypted as Blob), 'encrypted');
  assert.equal(await inspectBackupFile(new Blob([Uint8Array.of(0x1f, 0x8b, 0x08)])), 'legacy');
  await assert.rejects(inspectBackupFile({ size: backupFileLimitBytes + 1 } as Blob), /512 MiB/);
  await assert.rejects(inspectBackupFile(new Blob()), /empty/);
  await assert.rejects(inspectBackupFile(new Blob(['unknown'])), /Unrecognized/);
});

test('export refuses weak passwords before contacting the server and rejects a plaintext download', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(Uint8Array.of(0x1f, 0x8b, 0x08)));
  await assert.rejects(downloadFullBackup('short'), /12/);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(downloadFullBackup(backupPassword), /could not verify encryption/);
  assert.equal(fetch.mock.callCount(), 1);
});

test('encrypted uploads use a byte length and keep password characters and file bytes intact', async () => {
  const file = Buffer.from([0, 255, 254, 1, 0]);
  const password = '  ⚡Überlargé backup 🥐 ';
  const upload = protectedBackupUpload(new Blob([file]), password);
  assert.equal(upload.type, protectedUploadType);
  const body = Buffer.from(await upload.arrayBuffer());
  const length = body.readUInt16BE();
  assert.equal(length, Buffer.byteLength(password));
  assert.equal(body.toString('utf8', 2, 2 + length), password);
  assert.deepEqual(body.subarray(2 + length), file);
});
