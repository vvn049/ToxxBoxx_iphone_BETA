import { BUNDLE_SCHEMA, ToxxLocalCore, createStore } from "./toxx-local-core.js";

const $ = (id) => document.getElementById(id);

const state = {
  busy: false,
  core: new ToxxLocalCore(createStore()),
  messages: JSON.parse(localStorage.getItem("toxx_iphone_master_messages") || "[]"),
};

const chatLog = $("chatLog");
const chatForm = $("chatForm");
const chatInput = $("chatInput");
const noteForm = $("noteForm");
const noteInput = $("noteInput");
const searchForm = $("searchForm");
const searchInput = $("searchInput");
const memoryList = $("memoryList");
const memoryCounts = $("memoryCounts");
const backupStatus = $("backupStatus");
const backupButton = $("backupButton");
const exportButton = $("exportButton");
const importInput = $("importInput");
const encryptExport = $("encryptExport");
const passphraseInput = $("passphraseInput");

init().catch((error) => {
  addMessage("system", `Startup problem: ${error.message || error}`);
});

async function init() {
  await state.core.init();
  if (!state.messages.length) {
    addMessage("system", "Toxx local core is alive on this iPhone. No PC node is required.");
  } else {
    renderMessages();
  }
  await refreshMemory();
  await registerServiceWorker();
}

function saveMessages() {
  localStorage.setItem("toxx_iphone_master_messages", JSON.stringify(state.messages.slice(-60)));
}

function renderMessages() {
  chatLog.replaceChildren(
    ...state.messages.slice(-60).map((message) => {
      const item = document.createElement("div");
      item.className = `bubble ${message.role}`;
      item.textContent = message.text;
      return item;
    }),
  );
  chatLog.scrollTop = chatLog.scrollHeight;
}

function addMessage(role, text) {
  const cleaned = String(text || "").trim();
  if (!cleaned) return;
  state.messages.push({ role, text: cleaned, at: Date.now() });
  saveMessages();
  renderMessages();
}

async function sendChat(text) {
  if (state.busy) return;
  const message = String(text || "").trim();
  if (!message) return;
  state.busy = true;
  addMessage("user", message);
  chatInput.value = "";
  try {
    const response = await state.core.respond(message);
    addMessage("toxx", response.text);
    await refreshMemory(response.memory_matches);
  } catch (error) {
    addMessage("system", String(error.message || error));
  } finally {
    state.busy = false;
  }
}

async function saveNote(text) {
  const note = String(text || "").trim();
  if (!note) return;
  noteInput.value = "";
  try {
    await state.core.addMemory(note, { type: "note", source: "iphone" });
    addMessage("system", "Saved to iPhone memory.");
    await refreshMemory();
  } catch (error) {
    addMessage("system", String(error.message || error));
  }
}

async function refreshMemory(previewItems = null) {
  const stats = await state.core.store.stats();
  memoryCounts.textContent = `${stats.notes_count} notes, ${stats.learning_count} learning, ${stats.turns_count} turns`;
  const items = previewItems || await state.core.recentMemory(12);
  renderMemory(items);
  backupStatus.textContent = stats.notes_count || stats.learning_count ? "Backup recommended" : "Phone is source of truth";
}

function renderMemory(items) {
  const rendered = [];
  for (const item of items) {
    rendered.push(memoryItem(item.type || "Memory", item.text || "", item.created_at));
  }
  if (!rendered.length) {
    rendered.push(memoryItem("Memory", "No local memory yet. Save a note or say: remember ...", ""));
  }
  memoryList.replaceChildren(...rendered);
}

function memoryItem(label, text, createdAt) {
  const item = document.createElement("article");
  item.className = "memory-item";
  const tag = document.createElement("span");
  tag.className = "tag";
  tag.textContent = label;
  const body = document.createElement("div");
  body.textContent = text;
  item.append(tag, body);
  if (createdAt) {
    const time = document.createElement("span");
    time.className = "time";
    time.textContent = new Date(createdAt).toLocaleString();
    item.append(time);
  }
  return item;
}

async function exportMemory() {
  try {
    backupStatus.textContent = "Preparing export...";
    let payload = await state.core.exportBundle();
    let filename = `toxx-iphone-memory-${new Date().toISOString().slice(0, 10)}.json`;
    if (encryptExport.checked) {
      const passphrase = passphraseInput.value;
      if (!passphrase) {
        backupStatus.textContent = "Enter a passphrase first.";
        return;
      }
      payload = await encryptBundle(payload, passphrase);
      filename = filename.replace(".json", ".encrypted.json");
    }
    downloadJson(filename, payload);
    backupStatus.textContent = "Export ready.";
  } catch (error) {
    backupStatus.textContent = String(error.message || error);
  }
}

async function importMemory(file) {
  if (!file) return;
  try {
    backupStatus.textContent = "Reading import...";
    const text = await file.text();
    let payload = JSON.parse(text);
    if (payload.schema_version === "ToxxEncryptedMemoryBundleV1") {
      if (!passphraseInput.value) {
        backupStatus.textContent = "Enter the import passphrase first.";
        return;
      }
      payload = await decryptBundle(payload, passphraseInput.value);
    }
    if (payload.schema_version !== BUNDLE_SCHEMA) {
      throw new Error(`Expected ${BUNDLE_SCHEMA}`);
    }
    const stats = await state.core.importBundle(payload);
    backupStatus.textContent = `Imported: ${stats.notes_count} notes, ${stats.learning_count} learning.`;
    await refreshMemory();
    addMessage("system", "Imported memory bundle into this iPhone.");
  } catch (error) {
    backupStatus.textContent = `Import failed: ${error.message || error}`;
  } finally {
    importInput.value = "";
  }
}

function downloadJson(filename, payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function encryptBundle(bundle, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const data = new TextEncoder().encode(JSON.stringify(bundle));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data);
  return {
    schema_version: "ToxxEncryptedMemoryBundleV1",
    encrypted_schema: BUNDLE_SCHEMA,
    created_at: new Date().toISOString(),
    kdf: "PBKDF2-SHA256",
    iterations: 210000,
    cipher: "AES-GCM",
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
  };
}

async function decryptBundle(wrapper, passphrase) {
  const salt = base64ToBytes(wrapper.salt);
  const iv = base64ToBytes(wrapper.iv);
  const ciphertext = base64ToBytes(wrapper.ciphertext);
  const key = await deriveKey(passphrase, salt);
  const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return JSON.parse(new TextDecoder().decode(decrypted));
}

async function deriveKey(passphrase, salt) {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 210000, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register("./service-worker.js");
  } catch {
    backupStatus.textContent = "Offline cache unavailable in this browser session.";
  }
}

chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sendChat(chatInput.value);
});

noteForm.addEventListener("submit", (event) => {
  event.preventDefault();
  saveNote(noteInput.value);
});

searchForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const query = searchInput.value.trim();
  renderMemory(query ? await state.core.searchMemory(query, 20) : await state.core.recentMemory(12));
});

backupButton.addEventListener("click", exportMemory);
exportButton.addEventListener("click", exportMemory);
importInput.addEventListener("change", () => importMemory(importInput.files?.[0]));

document.querySelectorAll("[data-prompt]").forEach((button) => {
  button.addEventListener("click", () => sendChat(button.dataset.prompt));
});
