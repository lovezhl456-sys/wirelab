import { practice } from '../shared/session.js';
// 与退款画布的流量历史隔离。目录只读摘要，按需载入完整记录。
let opening;
function openLibrary() {
  if (practice) throw Error('练习不访问正式会话库。');
  if (!opening)
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open('wirelab-dialogue-library', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('records');
        req.result.createObjectStore('directory');
      };
      req.onblocked = () => reject(Error('会话库被其他标签页占用，请稍后再试。'));
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        resolve(db);
      };
    }).catch(error => {
      opening = null;
      throw error;
    });
  return opening;
}
async function transaction(write, operation) {
  const db = await openLibrary();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['directory', 'records'], write ? 'readwrite' : 'readonly');
    tx.onabort = () => reject(tx.error || Error('会话库写入失败'));
    const result = operation(tx.objectStore('directory'), tx.objectStore('records'));
    tx.oncomplete = () => resolve(result?.result);
  });
}
export async function saveRecord(data, kind = 'run', id = crypto.randomUUID()) {
  const name = data.name.trim().slice(0, 80);
  if (!name) throw Error('请填写名称。');
  const record = { ...data, name };
  const meta = {
    id,
    name,
    kind,
    at: Date.now(),
    count: (data.turns || data.rows).length,
    status: data.sim?.status,
    size: new Blob([JSON.stringify(record)]).size,
    origin: data.originRound,
    source: data.sourceId,
  };
  await transaction(true, (directory, records) => {
    records.put(record, id);
    directory.put(meta, id);
  });
  return id;
}
export async function directory() {
  if (practice) return [];
  const list = await transaction(false, s => s.getAll());
  return list.sort((a, b) => b.at - a.at);
}
export async function loadRecord(id) {
  const data = await transaction(false, (_, records) => records.get(id));
  if (!data) throw Error('找不到该记录，可能已在另一个标签页清除。');
  return data;
}
export const removeRecord = id =>
  transaction(true, (directory, records) => {
    records.delete(id);
    directory.delete(id);
  });
