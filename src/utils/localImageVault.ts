import type { InventoryItem } from '../types/wms';

export interface LocalImageEntry {
  name: string;
  stem: string;
  normalizedStem: string;
  objectUrl: string;
  size: number;
}

export interface LocalImageVaultState {
  folderName: string | null;
  entries: LocalImageEntry[];
  needsReconnectPermission: boolean;
}

interface StoredVaultRecord {
  tenantId: string;
  folderName: string | null;
  dirHandle?: FileSystemDirectoryHandle;
  files?: File[];
}

const DB_NAME = 'gadolyo_local_images_v1';
const STORE_NAME = 'vaults';
const IMAGE_EXTENSIONS = /\.(png|jpe?g|webp|gif|svg|bmp|avif)$/i;

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function getFileStem(fileName: string): string {
  const clean = fileName.trim();
  const dotIdx = clean.lastIndexOf('.');
  return dotIdx > 0 ? clean.slice(0, dotIdx) : clean;
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'tenantId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open local image vault'));
  });
}

async function readVaultRecord(tenantId: string): Promise<StoredVaultRecord | null> {
  try {
    const db = await openVaultDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(tenantId);
      req.onsuccess = () => resolve((req.result as StoredVaultRecord | undefined) || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeVaultRecord(record: StoredVaultRecord): Promise<void> {
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IndexedDB quota or private browsing limitations; memory cache still works
  }
}

export async function clearLocalImageVault(tenantId: string): Promise<void> {
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(tenantId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

export function supportsDirectoryPicker(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

function filesToEntries(files: File[]): LocalImageEntry[] {
  const seen = new Set<string>();
  const entries: LocalImageEntry[] = [];
  for (const file of files) {
    if (!IMAGE_EXTENSIONS.test(file.name) && !file.type.startsWith('image/')) continue;
    const key = file.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const stem = getFileStem(file.name);
    entries.push({
      name: file.name,
      stem: stem.toLowerCase(),
      normalizedStem: normalizeToken(stem),
      objectUrl: URL.createObjectURL(file),
      size: file.size,
    });
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return entries;
}

export function revokeVaultEntries(entries: LocalImageEntry[]): void {
  for (const entry of entries) {
    try {
      URL.revokeObjectURL(entry.objectUrl);
    } catch {
      // ignore
    }
  }
}

async function scanDirectoryHandle(
  handle: FileSystemDirectoryHandle,
  depth = 0
): Promise<File[]> {
  if (depth > 2) return [];
  const collected: File[] = [];
  const iterable = handle as unknown as {
    values?: () => AsyncIterable<FileSystemHandle>;
  };
  if (typeof iterable.values !== 'function') return collected;

  for await (const entry of iterable.values()) {
    if (entry.kind === 'file') {
      const file = await (entry as FileSystemFileHandle).getFile();
      if (IMAGE_EXTENSIONS.test(file.name) || file.type.startsWith('image/')) {
        collected.push(file);
      }
    } else if (entry.kind === 'directory' && depth < 2) {
      const sub = await scanDirectoryHandle(entry as FileSystemDirectoryHandle, depth + 1);
      collected.push(...sub);
    }
    if (collected.length >= 1500) break;
  }
  return collected;
}

export async function pickAndIndexDirectory(tenantId: string): Promise<LocalImageVaultState> {
  const picker = (
    window as unknown as { showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle> }
  ).showDirectoryPicker;
  if (!picker) {
    throw new Error('Directory picker is not supported on this browser. Use Select Image Files instead.');
  }
  const dirHandle = await picker();
  const files = await scanDirectoryHandle(dirHandle);
  await writeVaultRecord({
    tenantId,
    folderName: dirHandle.name,
    dirHandle,
  });
  return {
    folderName: dirHandle.name,
    entries: filesToEntries(files),
    needsReconnectPermission: false,
  };
}

export async function indexSelectedFiles(
  tenantId: string,
  fileList: FileList | File[],
  folderLabel?: string
): Promise<LocalImageVaultState> {
  const incomingFiles = Array.from(fileList).filter(
    (f) => IMAGE_EXTENSIONS.test(f.name) || f.type.startsWith('image/')
  );
  const existing = await readVaultRecord(tenantId);
  const byName = new Map<string, File>();
  for (const prev of existing?.files || []) {
    byName.set(prev.name.toLowerCase(), prev);
  }
  for (const next of incomingFiles) {
    byName.set(next.name.toLowerCase(), next);
  }
  const merged = Array.from(byName.values()).slice(0, 1500);
  const inferredFolder =
    folderLabel ||
    (incomingFiles[0] &&
    'webkitRelativePath' in incomingFiles[0] &&
    typeof incomingFiles[0].webkitRelativePath === 'string' &&
    incomingFiles[0].webkitRelativePath.includes('/')
      ? incomingFiles[0].webkitRelativePath.split('/')[0]
      : existing?.folderName || 'Local Files');

  await writeVaultRecord({
    tenantId,
    folderName: inferredFolder,
    files: merged,
  });
  return {
    folderName: inferredFolder,
    entries: filesToEntries(merged),
    needsReconnectPermission: false,
  };
}

export async function restoreLocalImageVault(
  tenantId: string,
  requestPermission = false
): Promise<LocalImageVaultState> {
  const record = await readVaultRecord(tenantId);
  if (!record) {
    return { folderName: null, entries: [], needsReconnectPermission: false };
  }
  if (record.dirHandle) {
    try {
      const handleWithPerm = record.dirHandle as unknown as {
        queryPermission?: (opts: { mode: 'read' }) => Promise<PermissionState>;
        requestPermission?: (opts: { mode: 'read' }) => Promise<PermissionState>;
      };
      let perm: PermissionState = 'granted';
      if (typeof handleWithPerm.queryPermission === 'function') {
        perm = await handleWithPerm.queryPermission({ mode: 'read' });
      }
      if (perm !== 'granted' && requestPermission && typeof handleWithPerm.requestPermission === 'function') {
        perm = await handleWithPerm.requestPermission({ mode: 'read' });
      }
      if (perm !== 'granted') {
        return {
          folderName: record.folderName,
          entries: [],
          needsReconnectPermission: true,
        };
      }
      const files = await scanDirectoryHandle(record.dirHandle);
      return {
        folderName: record.folderName,
        entries: filesToEntries(files),
        needsReconnectPermission: false,
      };
    } catch {
      return {
        folderName: record.folderName,
        entries: [],
        needsReconnectPermission: true,
      };
    }
  }
  if (record.files && record.files.length > 0) {
    return {
      folderName: record.folderName,
      entries: filesToEntries(record.files),
      needsReconnectPermission: false,
    };
  }
  return { folderName: null, entries: [], needsReconnectPermission: false };
}

export function resolveItemLocalImage(
  item: Pick<InventoryItem, 'sku' | 'barcode' | 'imageFileName'>,
  entries: LocalImageEntry[]
): LocalImageEntry | null {
  if (entries.length === 0) return null;

  const ref = (item.imageFileName || '').trim();
  if (ref) {
    const refLower = ref.toLowerCase();
    const refStem = getFileStem(ref).toLowerCase();
    const refNorm = normalizeToken(refStem);
    const exactFile = entries.find((e) => e.name.toLowerCase() === refLower);
    if (exactFile) return exactFile;
    const stemMatch = entries.find((e) => e.stem === refStem);
    if (stemMatch) return stemMatch;
    if (refNorm) {
      const normMatch = entries.find((e) => e.normalizedStem === refNorm);
      if (normMatch) return normMatch;
    }
  }

  const skuLower = item.sku.trim().toLowerCase();
  const skuNorm = normalizeToken(item.sku);
  const barcodeLower = item.barcode.trim().toLowerCase();
  const barcodeNorm = normalizeToken(item.barcode);

  const byExactStem = entries.find((e) => e.stem === skuLower || e.stem === barcodeLower);
  if (byExactStem) return byExactStem;

  const byNorm = entries.find(
    (e) =>
      (skuNorm && e.normalizedStem === skuNorm) ||
      (barcodeNorm && e.normalizedStem === barcodeNorm)
  );
  if (byNorm) return byNorm;

  const byContains = entries.find(
    (e) =>
      (skuNorm.length >= 4 && e.normalizedStem.includes(skuNorm)) ||
      (barcodeNorm.length >= 5 && e.normalizedStem.includes(barcodeNorm))
  );
  return byContains || null;
}
