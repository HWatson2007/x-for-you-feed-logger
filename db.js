const DB_NAME = "x-home-post-logger";
const DB_VERSION = 1;

const SESSION_STORE = "sessions";
const RECORD_STORE = "records";
const META_STORE = "meta";

let databasePromise = null;

export function openDatabase() {
  if (databasePromise) {
    return databasePromise;
  }

  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains(SESSION_STORE)) {
        const sessions = database.createObjectStore(SESSION_STORE, {
          keyPath: "sessionId",
        });

        sessions.createIndex("startedAt", "startedAt", { unique: false });
      }

      if (!database.objectStoreNames.contains(RECORD_STORE)) {
        const records = database.createObjectStore(RECORD_STORE, {
          keyPath: "id",
          autoIncrement: true,
        });

        records.createIndex("sessionId", "sessionId", { unique: false });

        records.createIndex("sessionId_sequence", ["sessionId", "sequence"], {
          unique: true,
        });
      }

      if (!database.objectStoreNames.contains(META_STORE)) {
        database.createObjectStore(META_STORE, { keyPath: "key" });
      }
    };

    request.onsuccess = () => {
      const database = request.result;

      database.onversionchange = () => {
        database.close();
        databasePromise = null;
      };

      resolve(database);
    };

    request.onerror = () => {
      databasePromise = null;
      reject(request.error);
    };

    request.onblocked = () => {
      console.warn(
        "[X Post Logger] IndexedDB upgrade is blocked by another open extension page.",
      );
    };
  });

  return databasePromise;
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionToPromise(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction aborted."));
  });
}

export async function createSession(session) {
  const database = await openDatabase();
  const transaction = database.transaction(SESSION_STORE, "readwrite");

  transaction.objectStore(SESSION_STORE).add({
    sessionId: session.sessionId,
    startedAt: session.startedAt,
    lastUpdatedAt: session.startedAt,
    recordCount: 0,
  });

  await transactionToPromise(transaction);
}

export async function appendRecord(sessionId, record) {
  const database = await openDatabase();
  const transaction = database.transaction(
    [SESSION_STORE, RECORD_STORE],
    "readwrite",
  );

  const sessions = transaction.objectStore(SESSION_STORE);
  const records = transaction.objectStore(RECORD_STORE);

  const session = await requestToPromise(sessions.get(sessionId));

  if (!session) {
    transaction.abort();
    throw new Error(`Session not found: ${sessionId}`);
  }

  const nextSequence = session.recordCount;

  records.add({
    sessionId,
    sequence: nextSequence,
    postId: record.postId,
    username: record.username,
    url: record.url,
    isAd: record.isAd,
    origin: record.origin,
    tab: record.tab,
    sourcePostId: record.sourcePostId,
    appearedAt: record.appearedAt,
  });

  session.recordCount = nextSequence + 1;
  session.lastUpdatedAt = record.appearedAt;
  sessions.put(session);

  await transactionToPromise(transaction);

  return {
    ...record,
    sequence: nextSequence,
  };
}

export async function getAllSessions() {
  const database = await openDatabase();
  const transaction = database.transaction(SESSION_STORE, "readonly");

  const sessions = await requestToPromise(
    transaction.objectStore(SESSION_STORE).getAll(),
  );

  await transactionToPromise(transaction);

  return sessions.sort((left, right) => {
    return String(left.startedAt).localeCompare(String(right.startedAt));
  });
}

export async function getRecordsForSession(sessionId) {
  const database = await openDatabase();
  const transaction = database.transaction(RECORD_STORE, "readonly");

  const index = transaction.objectStore(RECORD_STORE).index("sessionId");

  const records = await requestToPromise(
    index.getAll(IDBKeyRange.only(sessionId)),
  );

  await transactionToPromise(transaction);

  return records
    .sort((left, right) => left.sequence - right.sequence)
    .map(({ id, ...record }) => record);
}

export async function getSessionWithRecords(sessionId) {
  const database = await openDatabase();
  const transaction = database.transaction(SESSION_STORE, "readonly");

  const session = await requestToPromise(
    transaction.objectStore(SESSION_STORE).get(sessionId),
  );

  await transactionToPromise(transaction);

  if (!session) {
    return null;
  }

  return {
    ...session,
    records: await getRecordsForSession(sessionId),
  };
}

export async function getStats() {
  const sessions = await getAllSessions();

  return {
    sessionCount: sessions.length,
    totalRecordCount: sessions.reduce(
      (total, session) => total + session.recordCount,
      0,
    ),
    latestSession: sessions.at(-1) ?? null,
  };
}

export async function exportAllData() {
  const sessions = await getAllSessions();
  const completeSessions = [];

  for (const session of sessions) {
    completeSessions.push({
      ...session,
      records: await getRecordsForSession(session.sessionId),
    });
  }

  return {
    formatVersion: 2,
    storageEngine: "IndexedDB",
    exportedAt: new Date().toISOString(),
    extensionVersion: chrome.runtime.getManifest().version,
    sessionCount: completeSessions.length,
    totalRecordCount: completeSessions.reduce(
      (total, session) => total + session.records.length,
      0,
    ),
    sessionIndex: completeSessions.map((session) => session.sessionId),
    sessions: completeSessions,
  };
}

export async function clearAllData() {
  const database = await openDatabase();
  const transaction = database.transaction(
    [SESSION_STORE, RECORD_STORE, META_STORE],
    "readwrite",
  );

  transaction.objectStore(SESSION_STORE).clear();
  transaction.objectStore(RECORD_STORE).clear();
  transaction.objectStore(META_STORE).clear();

  await transactionToPromise(transaction);
}

async function getMeta(key) {
  const database = await openDatabase();
  const transaction = database.transaction(META_STORE, "readonly");

  const value = await requestToPromise(
    transaction.objectStore(META_STORE).get(key),
  );

  await transactionToPromise(transaction);
  return value?.value;
}

async function setMeta(key, value) {
  const database = await openDatabase();
  const transaction = database.transaction(META_STORE, "readwrite");

  transaction.objectStore(META_STORE).put({
    key,
    value,
  });

  await transactionToPromise(transaction);
}

export async function migrateLegacyStorage() {
  const migrationKey = "legacyChromeStorageMigrationV1";

  if (await getMeta(migrationKey)) {
    return;
  }

  const legacyData = await chrome.storage.local.get(null);
  const sessionIndex = Array.isArray(legacyData.sessionIndex)
    ? legacyData.sessionIndex
    : [];

  if (sessionIndex.length === 0) {
    await setMeta(migrationKey, true);
    return;
  }

  for (const sessionId of sessionIndex) {
    const legacySession = legacyData[`session:${sessionId}`];

    if (!legacySession || !Array.isArray(legacySession.records)) {
      continue;
    }

    const existing = await getSessionWithRecords(sessionId);

    if (existing) {
      continue;
    }

    await createSession({
      sessionId,
      startedAt: legacySession.startedAt,
    });

    for (const record of legacySession.records) {
      await appendRecord(sessionId, {
        postId: String(record.postId),
        username: record.username ?? "",
        url: record.url ?? "",
        appearedAt: record.appearedAt,
      });
    }
  }

  const keysToRemove = [
    "sessionIndex",
    ...sessionIndex.map((sessionId) => `session:${sessionId}`),
  ];

  await chrome.storage.local.remove(keysToRemove);
  await setMeta(migrationKey, true);

  console.log(
    `[X Post Logger] Migrated ${sessionIndex.length} legacy session(s) to IndexedDB.`,
  );
}
