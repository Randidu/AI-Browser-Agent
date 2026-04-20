const messagesEl = document.getElementById("messages");
const taskInput = document.getElementById("taskInput");
const btnSend = document.getElementById("btnSend");
const btnStop = document.getElementById("btnStop");
const btnSettings = document.getElementById("btnSettings");
const settingsPanel = document.getElementById("settingsPanel");
const apiKeyInput = document.getElementById("apiKeyInput");
const modelSelect = document.getElementById("modelSelect");
const btnSaveKey = document.getElementById("btnSaveKey");
const btnTestKey = document.getElementById("btnTestKey");
const statusDot = document.getElementById("statusDot");

let isRunning = false;
let currentHITLMsg = null;

// Load saved settings
chrome.storage.local.get(["openai_key", "selected_model"], data => {
  if (data.openai_key) apiKeyInput.value = data.openai_key;
  if (data.selected_model) modelSelect.value = data.selected_model;
});

// Auto-resize textarea
taskInput.addEventListener("input", () => {
  taskInput.style.height = "auto";
  taskInput.style.height = Math.min(taskInput.scrollHeight, 120) + "px";
});

taskInput.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendTask(); }
});

btnSend.addEventListener("click", sendTask);
btnStop.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "STOP_TASK" });
  setRunning(false);
  addMessage("🛑 Task stopped.", "status");
});

btnSettings.addEventListener("click", () => {
  settingsPanel.classList.toggle("open");
});

btnTestKey.addEventListener("click", async () => {
  const key = apiKeyInput.value.replace(/[^\x20-\x7E]/g, "").trim();
  if (!key) { addMessage("❌ Enter API key first.", "error"); return; }
  btnTestKey.textContent = "⏳ Testing...";
  btnTestKey.disabled = true;
  const model = (modelSelect.value === "auto" || !modelSelect.value)
    ? (key.startsWith("sk-or-") ? "meta-llama/llama-3.2-11b-vision-instruct:free" : "gpt-4o-mini")
    : modelSelect.value;
  const url = key.startsWith("sk-or-")
    ? "https://openrouter.ai/api/v1/chat/completions"
    : "https://api.openai.com/v1/chat/completions";
  const headers = {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${key}`,
    ...(key.startsWith("sk-or-") ? { "HTTP-Referer": "https://chrome-agent" } : {})
  };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ model, messages: [{ role: "user", content: "Say: ok" }], max_tokens: 5 })
    });
    const data = await res.json();
    if (data.error) {
      addMessage(`❌ Test failed: ${data.error.message}`, "error");
    } else {
      addMessage(`✅ Key works! Model: ${model}`, "status");
    }
  } catch (e) {
    addMessage(`❌ Network error: ${e.message}`, "error");
  }
  btnTestKey.textContent = "🔍 Test Key";
  btnTestKey.disabled = false;
});

btnSaveKey.addEventListener("click", () => {
  const raw = apiKeyInput.value;
  const key = raw.replace(/[^\x20-\x7E]/g, "").trim();
  if (!key || !key.startsWith("sk-")) {
    addMessage("❌ Invalid API key. Must start with 'sk-'", "error");
    return;
  }
  apiKeyInput.value = key;
  const model = modelSelect.value;
  chrome.runtime.sendMessage({ type: "SAVE_API_KEY", key, model });
  chrome.storage.local.set({ selected_model: model });
  settingsPanel.classList.remove("open");
  const provider = key.startsWith("sk-or-") ? "OpenRouter" : "OpenAI";
  addMessage(`✅ Saved! Provider: ${provider} | Model: ${model}`, "status");
});

async function sendTask() {
  const task = taskInput.value.trim();
  if (!task || isRunning) return;

  addMessage(task, "user");
  taskInput.value = "";
  taskInput.style.height = "auto";

  // currentWindow:true may not work from side panel, try lastFocusedWindow
  let [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) [tab] = await chrome.tabs.query({ active: true });
  if (!tab) { addMessage("❌ No active tab found.", "error"); return; }

  setRunning(true);
  chrome.runtime.sendMessage({ type: "START_TASK", task, tabId: tab.id });
}

function setRunning(val) {
  isRunning = val;
  btnSend.disabled = val;
  statusDot.className = "dot" + (val ? " running" : "");
}

function addMessage(text, type = "agent", screenshot = null) {
  const el = document.createElement("div");
  el.className = `msg ${type}`;
  el.textContent = text;

  if (screenshot) {
    const img = document.createElement("img");
    img.src = `data:image/jpeg;base64,${screenshot}`;
    img.addEventListener("click", () => img.style.maxWidth = img.style.maxWidth === "100%" ? "60%" : "100%");
    el.appendChild(img);
  }

  if (type === "hitl") {
    const doneBtn = document.createElement("button");
    doneBtn.className = "done-btn";
    doneBtn.textContent = "✅ Done - Continue";
    doneBtn.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "HUMAN_DONE" });
      doneBtn.disabled = true;
      doneBtn.textContent = "✅ Sent!";
      addMessage("▶️ Resuming task...", "status");
    });
    el.appendChild(doneBtn);
    currentHITLMsg = el;
  }

  messagesEl.appendChild(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return el;
}

// Listen for messages from background
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "STATUS") {
    addMessage(message.text, "status");
  } else if (message.type === "PROGRESS") {
    addMessage(message.text, "status");
  } else if (message.type === "HUMAN_NEEDED") {
    addMessage(message.text, "hitl", message.screenshot);
  } else if (message.type === "DONE") {
    const log = message.log ? `\n\n${message.log}` : "";
    addMessage(message.text + log, "done", message.screenshot);
    setRunning(false);
  } else if (message.type === "ERROR") {
    addMessage(message.text, "error");
    setRunning(false);
  }
});
