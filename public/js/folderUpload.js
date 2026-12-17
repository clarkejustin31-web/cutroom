// Upload whole folders from the computer, keeping their subfolders.
// Works for folders picked with the "Upload folder" button and for folders dragged in.
import { api, toast, toastError, fmtBytes } from './lib.js';
import { confirmDialog } from './components/ui.js';
import { queueUploads } from './uploader.js';

// System clutter that should never be uploaded.
const skip = (name) => name.startsWith('.') || /^(thumbs\.db|desktop\.ini)$/i.test(name);

/** Files picked with <input webkitdirectory>: each has webkitRelativePath "Top/Sub/file.mov". */
export function itemsFromPicker(fileList) {
  return [...fileList]
    .map((file) => {
      const parts = (file.webkitRelativePath || file.name).split('/');
      return { file, dirs: parts.slice(0, -1) };
    })
    .filter((it) => !skip(it.file.name) && !it.dirs.some(skip));
}

/**
 * Must be called synchronously inside the drop event: the browser only lets us look
 * at dropped folders while the event is running. Returns a function that reads them.
 */
export function captureDrop(dataTransfer) {
  const entries = [...(dataTransfer.items || [])]
    .filter((i) => i.kind === 'file')
    .map((i) => i.webkitGetAsEntry?.())
    .filter(Boolean);
  const plain = [...(dataTransfer.files || [])];
  const hasDirs = entries.some((e) => e.isDirectory);
  return async () => {
    if (!hasDirs) return plain.filter((f) => !skip(f.name)).map((file) => ({ file, dirs: [] }));
    const out = [];
    const walk = async (entry, dirs) => {
      if (skip(entry.name)) return;
      if (entry.isFile) {
        const file = await new Promise((res, rej) => entry.file(res, rej));
        out.push({ file, dirs });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        // readEntries returns results in batches; keep reading until it returns none.
        for (;;) {
          const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
          if (!batch.length) break;
          for (const child of batch) await walk(child, [...dirs, entry.name]);
        }
      }
    };
    for (const e of entries) await walk(e, []);
    return out;
  };
}

/** Recreate the folders under folderId, then queue every file into its folder. */
export async function uploadItems(items, { projectId, folderId = null }) {
  if (!items.length) return toast('Nothing to upload: the folder is empty', 'error');
  const dirKeys = [...new Set(items.filter((i) => i.dirs.length).map((i) => i.dirs.join('/')))];
  if (!dirKeys.length) return queueUploads(items.map((i) => i.file), { projectId, folderId });

  const totalBytes = items.reduce((n, i) => n + i.file.size, 0);
  // Every folder on the way down counts, including ones that only hold other folders.
  const folderCount = new Set(dirKeys.flatMap((k) => k.split('/').map((_, i, a) => a.slice(0, i + 1).join('/')))).size;
  const ok = await confirmDialog({
    title: `Upload ${items.length} file${items.length === 1 ? '' : 's'}?`,
    message: `${fmtBytes(totalBytes)} in ${folderCount} folder${folderCount === 1 ? '' : 's'}. Cutroom recreates the same folders here (ones that already exist are reused). Hidden system files are skipped.`,
    confirmLabel: 'Upload',
  });
  if (!ok) return;
  try {
    const { folders } = await api('/api/folders/tree', {
      method: 'POST',
      body: { projectId, parentId: folderId, paths: dirKeys.map((k) => k.split('/')) },
    });
    // Files are queued per destination folder; each top-level folder you dropped is one transfer.
    const stamp = Date.now().toString(36);
    const groups = new Map();
    for (const it of items) {
      const target = it.dirs.length ? folders[it.dirs.join('/')] || folderId : folderId;
      const top = it.dirs[0] || '';
      const k = `${target}\n${top}`;
      if (!groups.has(k)) groups.set(k, { fid: target, top, files: [] });
      groups.get(k).files.push(it.file);
    }
    for (const g of groups.values()) queueUploads(g.files, { projectId, folderId: g.fid, batch: g.top ? { id: `${stamp}:${g.top}`, name: g.top } : null });
  } catch (e) {
    toastError(e);
  }
}

/** Open the system folder picker. Resolves to items, or [] if cancelled. */
export function pickFolderFromComputer() {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
    input.webkitdirectory = true;
    input.onchange = () => resolve(itemsFromPicker(input.files));
    input.click();
  });
}
