/**
 * 浏览器本地游戏库：IndexedDB 存 JAR 原始字节。
 *
 * 只存用户导入的套件；内置演示不写库，避免每次打开页面都新增一条。
 */
export interface StoredGame {
  id: string;
  name: string;
  bytes: Uint8Array;
  addedAt: number;
  lastPlayed: number;
}

const DB_NAME = "j2me-library";
const STORE = "games";
const VERSION = 1;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE)) {
        database.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("无法打开 IndexedDB"));
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB 请求失败"));
  });
}

function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export async function saveGame(name: string, bytes: Uint8Array): Promise<StoredGame> {
  const database = await openDatabase();
  const game: StoredGame = {
    id: newId(),
    name,
    bytes,
    addedAt: Date.now(),
    lastPlayed: Date.now(),
  };
  const transaction = database.transaction(STORE, "readwrite");
  transaction.objectStore(STORE).put({ ...game, bytes: bytes.slice().buffer });
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("写入游戏库失败"));
  });
  database.close();
  return game;
}

export async function listGames(): Promise<StoredGame[]> {
  const database = await openDatabase();
  const transaction = database.transaction(STORE, "readonly");
  const records = await requestToPromise(transaction.objectStore(STORE).getAll());
  database.close();
  return records
    .map((record) => ({ ...record, bytes: new Uint8Array(record.bytes as ArrayBuffer) }) as StoredGame)
    .sort((a, b) => b.lastPlayed - a.lastPlayed);
}

export async function getGame(id: string): Promise<StoredGame | undefined> {
  const database = await openDatabase();
  const transaction = database.transaction(STORE, "readonly");
  const record = await requestToPromise(transaction.objectStore(STORE).get(id));
  database.close();
  if (!record) return undefined;
  return { ...record, bytes: new Uint8Array(record.bytes as ArrayBuffer) } as StoredGame;
}

export async function deleteGame(id: string): Promise<void> {
  const database = await openDatabase();
  const transaction = database.transaction(STORE, "readwrite");
  transaction.objectStore(STORE).delete(id);
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("删除游戏失败"));
  });
  database.close();
}

export async function touchGame(id: string): Promise<void> {
  const game = await getGame(id);
  if (!game) return;
  const database = await openDatabase();
  const transaction = database.transaction(STORE, "readwrite");
  transaction.objectStore(STORE).put({ ...game, lastPlayed: Date.now(), bytes: game.bytes.slice().buffer });
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("更新最近游玩失败"));
  });
  database.close();
}
