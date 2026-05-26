export const APP_VERSION = "toxx-iphone-master-v1";
export const BUNDLE_SCHEMA = "ToxxMemoryBundleV1";

const DB_NAME = "toxx_iphone_master_v1";
const DB_VERSION = 1;
const STORE_NAMES = ["notes", "learning", "conversation", "meta"];

const DEFAULT_PROFILE = {
  assistant_name: "Toxx",
  project_name: "Toxx Boxx",
  device_role: "iphone_master",
  created_at: null,
  updated_at: null,
};

export function createStore() {
  if ("indexedDB" in globalThis) {
    return new IndexedDbToxxStore();
  }
  return new LocalStorageToxxStore();
}

export class ToxxLocalCore {
  constructor(store) {
    this.store = store;
  }

  async init() {
    await this.store.init();
    const profile = await this.store.getProfile();
    if (!profile.created_at) {
      await this.store.updateProfile({ created_at: nowIso(), updated_at: nowIso() });
    }
  }

  async respond(input) {
    const text = cleanText(input);
    if (!text) {
      return { ok: false, text: "Say something and I will keep it local on this iPhone.", kind: "empty", used_llm: false };
    }

    const lower = text.toLowerCase();
    let response;

    if (containsAny(lower, ["what time", "current time", "time is it"])) {
      response = localTimeResponse();
    } else if (containsAny(lower, ["what date", "today's date", "todays date"])) {
      response = { kind: "date", text: `Today is ${new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric" })}.` };
    } else if (lower.startsWith("remember ")) {
      const memoryText = text.replace(/^remember\s+/i, "").trim();
      if (memoryText) {
        await this.addMemory(memoryText, { type: "note", source: "chat" });
        response = { kind: "memory_saved", text: "Saved to iPhone memory." };
      }
    } else if (containsAny(lower, ["memory status", "knowledge status", "knowledge base status"])) {
      const stats = await this.store.stats();
      response = {
        kind: "memory_status",
        text: `iPhone memory is active: ${stats.notes_count} notes, ${stats.learning_count} learning items, ${stats.turns_count} conversation turns. Back up often because this phone is the source of truth.`,
      };
    } else if (containsAny(lower, ["backup", "export memory", "source of truth"])) {
      response = {
        kind: "backup",
        text: "Use Export JSON to back up my local memory. If you enable encryption, keep the passphrase somewhere safe because I cannot recover it.",
      };
    } else if (lower.startsWith("search ") || lower.startsWith("find ")) {
      const query = text.replace(/^(search|find)\s+/i, "").trim();
      response = await this.searchResponse(query);
    } else if (containsAny(lower, ["who are you", "what are you", "are you online"])) {
      response = {
        kind: "identity",
        text: "I am Toxx running from this iPhone's local app shell. I can use local memory without a PC node, but heavy model reasoning and voice are future upgrades.",
      };
    } else if (containsAny(lower, ["help", "commands"])) {
      response = {
        kind: "help",
        text: "Try: remember ..., search ..., memory status, backup reminder, what time is it. Everything here stays local to this iPhone unless you export it.",
      };
    } else {
      const matches = await this.store.searchMemory(text, 3);
      const memoryLine = matches.length
        ? ` I found ${matches.length} related local memory item${matches.length === 1 ? "" : "s"}.`
        : "";
      response = {
        kind: "local_chat",
        text: `I am in local-core mode on this iPhone.${memoryLine} I can remember, search, and help organize what you store here; full local model reasoning comes later.`,
        memory_matches: matches,
      };
    }

    if (!response) {
      response = { kind: "local_chat", text: "I am here locally. Try saving a note or asking for memory status." };
    }

    await this.store.addConversationTurn({
      user: text,
      assistant: response.text,
      kind: response.kind,
      source: "iphone",
    });
    return { ok: true, used_llm: false, ...response };
  }

  async searchResponse(query) {
    if (!query) {
      return { kind: "search", text: "Give me a word or phrase to search in local iPhone memory." };
    }
    const matches = await this.store.searchMemory(query, 5);
    if (!matches.length) {
      return { kind: "search", text: `I did not find "${query}" in local iPhone memory yet.`, memory_matches: [] };
    }
    const preview = matches.slice(0, 3).map((item) => item.text).join(" | ");
    return { kind: "search", text: `Found ${matches.length} local match${matches.length === 1 ? "" : "es"}: ${preview}`, memory_matches: matches };
  }

  async addMemory(text, options = {}) {
    return this.store.addMemory(text, options);
  }

  async searchMemory(query, limit = 12) {
    return this.store.searchMemory(query, limit);
  }

  async recentMemory(limit = 12) {
    return this.store.recentMemory(limit);
  }

  async exportBundle() {
    return this.store.exportBundle();
  }

  async importBundle(bundle) {
    return this.store.importBundle(bundle);
  }
}

class IndexedDbToxxStore {
  constructor() {
    this.db = null;
  }

  init() {
    if (this.db) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        for (const name of STORE_NAMES) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: "id" });
          }
        }
      };
      request.onsuccess = () => {
        this.db = request.result;
        resolve();
      };
      request.onerror = () => reject(request.error || new Error("IndexedDB open failed"));
    });
  }

  async getProfile() {
    const record = await this.get("meta", "profile");
    return { ...DEFAULT_PROFILE, ...(record?.value || {}) };
  }

  async updateProfile(patch) {
    const current = await this.getProfile();
    const profile = { ...current, ...patch, updated_at: nowIso() };
    await this.put("meta", { id: "profile", value: profile });
    return profile;
  }

  async addMemory(text, options = {}) {
    const clean = cleanText(text);
    if (!clean) throw new Error("Memory text is empty");
    const type = options.type === "learning" ? "learning" : "note";
    const record = {
      id: createId(type),
      type,
      text: clean,
      tags: Array.isArray(options.tags) ? options.tags.map(cleanText).filter(Boolean) : [],
      source: options.source || "iphone",
      created_at: nowIso(),
      updated_at: nowIso(),
    };
    await this.put(type === "learning" ? "learning" : "notes", record);
    return record;
  }

  async addConversationTurn(turn) {
    const record = {
      id: createId("turn"),
      type: "turn",
      user: cleanText(turn.user),
      assistant: cleanText(turn.assistant),
      kind: turn.kind || "local_chat",
      source: turn.source || "iphone",
      created_at: nowIso(),
    };
    await this.put("conversation", record);
    return record;
  }

  async recentMemory(limit = 12) {
    const notes = await this.all("notes");
    const learning = await this.all("learning");
    return [...notes, ...learning].sort(newestFirst).slice(0, limit);
  }

  async searchMemory(query, limit = 12) {
    const tokens = tokenize(query);
    if (!tokens.length) return [];
    const items = await this.recentMemory(500);
    return items
      .map((item) => ({ item, score: scoreItem(item, tokens) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || newestFirst(a.item, b.item))
      .slice(0, limit)
      .map((entry) => entry.item);
  }

  async stats() {
    const notes = await this.all("notes");
    const learning = await this.all("learning");
    const turns = await this.all("conversation");
    return {
      notes_count: notes.length,
      learning_count: learning.length,
      turns_count: turns.length,
    };
  }

  async exportBundle() {
    return {
      schema_version: BUNDLE_SCHEMA,
      exported_at: nowIso(),
      origin: {
        app: APP_VERSION,
        role: "iphone_master",
      },
      profile: await this.getProfile(),
      notes: await this.all("notes"),
      learning: await this.all("learning"),
      conversation: await this.all("conversation"),
    };
  }

  async importBundle(bundle) {
    validateBundle(bundle);
    await this.updateProfile(bundle.profile || {});
    for (const note of bundle.notes || []) await this.put("notes", normalizeMemoryRecord(note, "note"));
    for (const item of bundle.learning || []) await this.put("learning", normalizeMemoryRecord(item, "learning"));
    for (const turn of bundle.conversation || []) await this.put("conversation", normalizeTurnRecord(turn));
    return this.stats();
  }

  transaction(storeName, mode = "readonly") {
    if (!this.db) throw new Error("IndexedDB is not initialized");
    return this.db.transaction(storeName, mode).objectStore(storeName);
  }

  get(storeName, id) {
    return new Promise((resolve, reject) => {
      const request = this.transaction(storeName).get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  }

  put(storeName, record) {
    return new Promise((resolve, reject) => {
      const request = this.transaction(storeName, "readwrite").put(record);
      request.onsuccess = () => resolve(record);
      request.onerror = () => reject(request.error);
    });
  }

  all(storeName) {
    return new Promise((resolve, reject) => {
      const request = this.transaction(storeName).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }
}

class LocalStorageToxxStore {
  constructor() {
    this.key = "toxx_iphone_master_fallback_v1";
    this.data = null;
  }

  async init() {
    const stored = localStorage.getItem(this.key);
    this.data = stored ? JSON.parse(stored) : {
      profile: { ...DEFAULT_PROFILE, created_at: nowIso(), updated_at: nowIso() },
      notes: [],
      learning: [],
      conversation: [],
    };
    this.persist();
  }

  persist() {
    localStorage.setItem(this.key, JSON.stringify(this.data));
  }

  async getProfile() {
    return { ...DEFAULT_PROFILE, ...this.data.profile };
  }

  async updateProfile(patch) {
    this.data.profile = { ...(await this.getProfile()), ...patch, updated_at: nowIso() };
    this.persist();
    return this.data.profile;
  }

  async addMemory(text, options = {}) {
    const type = options.type === "learning" ? "learning" : "note";
    const record = normalizeMemoryRecord({ text, type, source: options.source, tags: options.tags }, type);
    this.data[type === "learning" ? "learning" : "notes"].push(record);
    this.persist();
    return record;
  }

  async addConversationTurn(turn) {
    const record = normalizeTurnRecord(turn);
    this.data.conversation.push(record);
    this.persist();
    return record;
  }

  async recentMemory(limit = 12) {
    return [...this.data.notes, ...this.data.learning].sort(newestFirst).slice(0, limit);
  }

  async searchMemory(query, limit = 12) {
    const tokens = tokenize(query);
    return (await this.recentMemory(500))
      .map((item) => ({ item, score: scoreItem(item, tokens) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || newestFirst(a.item, b.item))
      .slice(0, limit)
      .map((entry) => entry.item);
  }

  async stats() {
    return {
      notes_count: this.data.notes.length,
      learning_count: this.data.learning.length,
      turns_count: this.data.conversation.length,
    };
  }

  async exportBundle() {
    return {
      schema_version: BUNDLE_SCHEMA,
      exported_at: nowIso(),
      origin: { app: APP_VERSION, role: "iphone_master", fallback_store: true },
      profile: await this.getProfile(),
      notes: this.data.notes,
      learning: this.data.learning,
      conversation: this.data.conversation,
    };
  }

  async importBundle(bundle) {
    validateBundle(bundle);
    this.data.profile = { ...(await this.getProfile()), ...(bundle.profile || {}), updated_at: nowIso() };
    this.data.notes = mergeById(this.data.notes, (bundle.notes || []).map((note) => normalizeMemoryRecord(note, "note")));
    this.data.learning = mergeById(this.data.learning, (bundle.learning || []).map((item) => normalizeMemoryRecord(item, "learning")));
    this.data.conversation = mergeById(this.data.conversation, (bundle.conversation || []).map(normalizeTurnRecord));
    this.persist();
    return this.stats();
  }
}

function localTimeResponse() {
  const now = new Date();
  return { kind: "time", text: `It is ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} on this iPhone.` };
}

function validateBundle(bundle) {
  if (!bundle || bundle.schema_version !== BUNDLE_SCHEMA) {
    throw new Error(`Import must be a ${BUNDLE_SCHEMA} JSON file`);
  }
}

function normalizeMemoryRecord(record, fallbackType) {
  return {
    id: cleanText(record.id) || createId(fallbackType),
    type: record.type === "learning" ? "learning" : fallbackType,
    text: cleanText(record.text),
    tags: Array.isArray(record.tags) ? record.tags.map(cleanText).filter(Boolean) : [],
    source: cleanText(record.source) || "import",
    created_at: cleanText(record.created_at) || nowIso(),
    updated_at: cleanText(record.updated_at) || cleanText(record.created_at) || nowIso(),
  };
}

function normalizeTurnRecord(record) {
  return {
    id: cleanText(record.id) || createId("turn"),
    type: "turn",
    user: cleanText(record.user),
    assistant: cleanText(record.assistant),
    kind: cleanText(record.kind) || "import",
    source: cleanText(record.source) || "import",
    created_at: cleanText(record.created_at) || nowIso(),
  };
}

function mergeById(current, incoming) {
  const map = new Map(current.map((item) => [item.id, item]));
  for (const item of incoming) {
    map.set(item.id, item);
  }
  return Array.from(map.values()).sort(newestFirst);
}

function scoreItem(item, tokens) {
  const haystack = `${item.text || ""} ${(item.tags || []).join(" ")}`.toLowerCase();
  return tokens.reduce((score, token) => score + (haystack.includes(token) ? token.length : 0), 0);
}

function tokenize(text) {
  return cleanText(text).toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length > 1);
}

function containsAny(text, needles) {
  return needles.some((needle) => text.includes(needle));
}

function newestFirst(a, b) {
  return String(b.created_at || "").localeCompare(String(a.created_at || ""));
}

function cleanText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function createId(prefix) {
  const random = crypto.getRandomValues(new Uint32Array(2));
  return `${prefix}_${Date.now().toString(36)}_${random[0].toString(36)}${random[1].toString(36)}`;
}

function nowIso() {
  return new Date().toISOString();
}
