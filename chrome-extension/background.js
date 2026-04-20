// Background Service Worker - Handles OpenAI calls and orchestration

// Open side panel when extension icon is clicked
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});


const SYSTEM_PROMPT = `You are an Autonomous Browser Agent. Analyze the screenshot and page elements, then return ONE action as raw JSON only.

ACTIONS:
{"action": "navigate", "url": "https://...", "reason": "..."}
{"action": "click_element", "index": 0, "reason": "..."}
{"action": "focus_element", "index": 0, "reason": "..."}
{"action": "type", "text": "...", "reason": "..."}
{"action": "press_key", "key": "Enter", "reason": "..."}
{"action": "scroll", "direction": "down", "amount": 500, "reason": "..."}
{"action": "wait", "seconds": 2, "reason": "..."}
{"action": "human_needed", "message": "Exact instruction for user", "reason": "..."}
{"action": "done", "message": "What was accomplished", "reason": "..."}

CRITICAL NAVIGATION RULES:
- ALWAYS use navigate action with direct URL for known websites. NEVER search for them on Google.
  - youtube.com → {"action":"navigate","url":"https://www.youtube.com"}
  - gmail → {"action":"navigate","url":"https://mail.google.com"}
  - whatsapp web → {"action":"navigate","url":"https://web.whatsapp.com"}
  - facebook → {"action":"navigate","url":"https://www.facebook.com"}
  - instagram → {"action":"navigate","url":"https://www.instagram.com"}
  - If you know the URL → navigate directly, never use a search engine to find it
- Return ONLY raw JSON, no markdown, no explanation
- LINKS: If element is a link (tag=a) with href → ALWAYS use navigate with full URL, NEVER use click_element
  - If href starts with "/" → prepend current domain e.g. href="/foo" on github.com → "https://github.com/foo"
  - If href starts with "http" → use as-is
- Use click_element ONLY for buttons, inputs, dropdowns (not links)
- If security/login/CAPTCHA screen detected → human_needed immediately

DONE RULES (CRITICAL):
- Declare done IMMEDIATELY once the core task is achieved. Do NOT keep clicking.
- "open youtube" → navigate to youtube.com → DONE (do not click anything else)
- "open gmail" → navigate to mail.google.com → DONE
- "search X" → type and press Enter → DONE
- "play video" → click the video → DONE
- Never do extra steps beyond what was asked. When in doubt → done.`;

const SECURITY_PHRASES = [
  "check your phone", "verify it's you", "account recovery",
  "2-step verification", "captcha", "i'm not a robot",
  "security check", "confirm it's you", "unusual activity",
  "approve sign-in", "enter the code", "sent a notification"
];

const SECURITY_URLS = [
  "challenge", "captcha", "verify", "recovery",
  "2fa", "twostep", "checkpoint", "unusual_activity"
];

let agentState = {};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "START_TASK") {
    startTask(message.task, message.tabId);
    sendResponse({ ok: true });
  }
  if (message.type === "STOP_TASK") {
    if (agentState.tabId) {
      agentState.running = false;
      sendToPanel({ type: "STATUS", text: "🛑 Task stopped." });
    }
    sendResponse({ ok: true });
  }
  if (message.type === "HUMAN_DONE") {
    agentState.humanDone = true;
    sendResponse({ ok: true });
  }
  if (message.type === "GET_STATE") {
    sendResponse({ running: agentState.running || false });
  }
  if (message.type === "SAVE_API_KEY") {
    chrome.storage.local.set({ openai_key: message.key, selected_model: message.model || "auto" });
    sendResponse({ ok: true });
  }
  return true;
});

async function getApiKey() {
  return new Promise(resolve => {
    chrome.storage.local.get(["openai_key", "selected_model"], data => {
      resolve({ key: data.openai_key || "", model: data.selected_model || "auto" });
    });
  });
}

function sendToPanel(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {});
}

async function captureScreenshot(tabId) {
  const tab = await chrome.tabs.get(tabId);
  // Ensure tab is active in its window
  if (!tab.active) {
    await chrome.tabs.update(tabId, { active: true });
    await new Promise(r => setTimeout(r, 400));
  }
  return new Promise((resolve, reject) => {
    chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 60 }, dataUrl => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(dataUrl.split(",")[1]);
    });
  });
}

const ELEMENT_SELECTOR = 'button,input,textarea,select,a[href],[role="button"],[role="link"],[role="textbox"],[role="combobox"],[role="menuitem"],[role="option"],[contenteditable="true"]';

async function getTabElements(tabId) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: (sel) => {
      const out = [];
      const seen = new Set();
      document.querySelectorAll(sel).forEach(el => {
        if (seen.has(el)) return; seen.add(el);
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        if (r.top < -100 || r.top > window.innerHeight + 100) return;
        const text = (el.innerText || el.value || el.placeholder ||
          el.getAttribute('aria-label') || el.getAttribute('title') ||
          el.getAttribute('alt') || '').trim().substring(0, 80);
        const href = el.getAttribute('href') || '';
        const role = el.getAttribute('role') || '';
        out.push({
          index: out.length,
          tag: el.tagName.toLowerCase(),
          type: el.getAttribute('type') || role || '',
          text: text || '(no text)',
          href: href ? href.substring(0, 80) : undefined,
          x: Math.round(r.x + r.width/2),
          y: Math.round(r.y + r.height/2)
        });
      });
      return out.slice(0, 50);
    },
    args: [ELEMENT_SELECTOR]
  });
  return results?.[0]?.result || [];
}

async function executeTabAction(tabId, action) {
  // Try content script first, fallback to direct injection
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, { type: "EXECUTE_ACTION", action }, res => {
      if (chrome.runtime.lastError || !res) {
        // Content script not ready — inject directly
        chrome.scripting.executeScript({
          target: { tabId },
          func: executeActionInPage,
          args: [action]
        }).then(r => resolve(r?.[0]?.result || "done"))
          .catch(err => reject(new Error(err.message)));
      } else {
        resolve(res.result || "done");
      }
    });
  });
}

function executeActionInPage(action) {
  // Selector MUST match ELEMENT_SELECTOR constant in background.js
  const SEL = 'button,input,textarea,select,a[href],[role="button"],[role="link"],[role="textbox"],[role="combobox"],[role="menuitem"],[role="option"],[contenteditable="true"]';
  const act = action.action;
  if (act === "navigate") { window.location.href = action.url; return "navigating"; }
  if (act === "scroll") { window.scrollBy(0, action.direction === "up" ? -500 : 500); return "scrolled"; }
  if (act === "press_key") {
    const el = document.activeElement || document.body;
    el.dispatchEvent(new KeyboardEvent("keydown", { key: action.key, code: action.key, bubbles: true }));
    el.dispatchEvent(new KeyboardEvent("keyup",  { key: action.key, code: action.key, bubbles: true }));
    return "key pressed";
  }
  if (act === "type") {
    const el = document.activeElement;
    if (!el) return "no active element";
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')
      || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
    if (el.isContentEditable) {
      el.textContent += action.text;
    } else if (nativeSetter && nativeSetter.set) {
      nativeSetter.set.call(el, el.value + action.text);
    } else {
      el.value += action.text;
    }
    el.dispatchEvent(new Event('input',  { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return "typed";
  }
  if (act === "click_element" || act === "focus_element") {
    const visible = [];
    document.querySelectorAll(SEL).forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.top > -100 && r.top < window.innerHeight + 100) visible.push(el);
    });
    const el = visible[parseInt(action.index)];
    if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); el.click(); return "clicked idx " + action.index; }
    return "not found idx " + action.index;
  }
  if (act === "click") {
    const el = document.elementFromPoint(action.x, action.y);
    if (el) { el.focus(); el.click(); return "clicked xy"; }
  }
  return "unknown action";
}

function parseJSON(text) {
  text = text.trim();
  if (text.startsWith("```")) {
    const parts = text.split("```");
    text = parts[1]?.replace(/^json\n?/, "") || parts[2] || text;
  }
  const match = text.match(/\{[\s\S]*\}/);
  if (match) return JSON.parse(match[0]);
  return JSON.parse(text);
}

async function checkSecurityScreen(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const url = (tab.url || "").toLowerCase();
  for (const p of SECURITY_URLS) {
    if (url.includes(p)) return `Security screen detected in URL (${p}). Please complete verification and click "Done".`;
  }
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => document.body?.innerText?.toLowerCase() || ""
    });
    const bodyText = results?.[0]?.result || "";
    for (const phrase of ["check your phone","verify it's you","account recovery","2-step verification","captcha","i'm not a robot","security check"]) {
      if (bodyText.includes(phrase)) return `Security screen detected: "${phrase}". Please complete and click "Done".`;
    }
  } catch {}
  return null;
}

async function callOpenAI(apiKey, messages, savedModel = "auto") {
  const cleanKey = apiKey.replace(/[^\x20-\x7E]/g, "").trim();
  if (!cleanKey.startsWith("sk-")) throw new Error("Invalid API key. Re-enter in ⚙️ Settings.");

  const isOpenRouter = cleanKey.startsWith("sk-or-");
  const apiUrl = isOpenRouter
    ? "https://openrouter.ai/api/v1/chat/completions"
    : "https://api.openai.com/v1/chat/completions";

  const orFreeModels = [
    "openai/gpt-4o-mini",
    "anthropic/claude-3-haiku",
  ];
  // If user picked a specific model, use it; otherwise auto
  let models;
  if (savedModel && savedModel !== "auto") {
    models = [savedModel];
  } else {
    models = isOpenRouter ? orFreeModels : ["gpt-4o-mini"];
  }
  const extraHeaders = isOpenRouter
    ? { "HTTP-Referer": "https://chrome-agent", "X-Title": "AI Browser Agent" }
    : {};

  // Strip images from messages (text-only fallback for models without vision via OR)
  function stripImages(msgs) {
    return msgs.map(m => {
      if (!Array.isArray(m.content)) return m;
      const textParts = m.content.filter(p => p.type === "text");
      return { ...m, content: textParts.length === 1 ? textParts[0].text : textParts.map(p => p.text).join("\n") };
    });
  }

  for (const model of models) {
    for (let attempt = 0; attempt < 3; attempt++) {
      // attempt 0+1: with images, attempt 2: text-only fallback
      const useMessages = attempt >= 2 ? stripImages(messages) : messages;
      const res = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${cleanKey}`, ...extraHeaders },
        body: JSON.stringify({ model, messages: useMessages, max_tokens: 400, temperature: 0.1 })
      });
      if (res.status === 429) {
        await new Promise(r => setTimeout(r, (attempt + 1) * 8000));
        continue;
      }
      const data = await res.json();
      if (data.error) {
        const msg = data.error.message || JSON.stringify(data.error);
        if (msg.includes("not found") || msg.includes("not supported") || res.status === 404) break;
        // On vision error, retry as text-only
        if (msg.toLowerCase().includes("image") || msg.toLowerCase().includes("vision") || msg.toLowerCase().includes("multimodal")) {
          continue; // will use stripImages on next attempt
        }
        throw new Error(msg);
      }
      const content = data.choices?.[0]?.message?.content || "";
      if (content) {
        sendToPanel({ type: "STATUS", text: `🤖 Using: ${model}${attempt >= 2 ? " (text-only)" : ""}` });
        return content;
      }
    }
  }
  throw new Error("All models failed. Check OpenRouter key at openrouter.ai");
}

async function getWorkingTabId(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const url = tab.url || "";
    // If on a chrome:// page or new tab, create a usable tab
    if (url.startsWith("chrome://") || url.startsWith("chrome-extension://") || url === "" || url === "about:blank") {
      const newTab = await chrome.tabs.create({ url: "about:blank", active: true });
      await new Promise(r => setTimeout(r, 500));
      return newTab.id;
    }
    return tabId;
  } catch {
    const newTab = await chrome.tabs.create({ url: "about:blank", active: true });
    await new Promise(r => setTimeout(r, 500));
    return newTab.id;
  }
}

async function startTask(task, tabId) {
  const { key: apiKey, model: savedModel } = await getApiKey();
  if (!apiKey) {
    sendToPanel({ type: "ERROR", text: "❌ API key not set! Click ⚙️ Settings." });
    return;
  }

  // Ensure we have a usable tab (not chrome:// pages)
  tabId = await getWorkingTabId(tabId);
  agentState = { running: true, tabId, humanDone: false };
  const history = [];
  const stepLog = [];
  let recentActions = [];
  let consecutiveFailures = 0;
  const maxSteps = 30;

  sendToPanel({ type: "STATUS", text: `🚀 Task started: ${task}` });

  for (let step = 0; step < maxSteps; step++) {
    if (!agentState.running) break;

    // Security screen check
    const secMsg = await checkSecurityScreen(tabId);
    if (secMsg) {
      const screenshot = await captureScreenshot(tabId).catch(() => null);
      sendToPanel({ type: "HUMAN_NEEDED", text: `🔐 ${secMsg}`, screenshot });
      agentState.humanDone = false;
      await waitForHuman();
      if (!agentState.running) break;
      history.push({ role: "user", content: "Human completed security check. Re-assess and continue." });
      recentActions = [];
      continue;
    }

    let screenshot = null, elements = [], currentUrl = "about:blank";
    try {
      const tab = await chrome.tabs.get(tabId);
      currentUrl = tab.url || "about:blank";
    } catch (e) {
      sendToPanel({ type: "ERROR", text: `❌ Tab error: ${e.message}` });
      break;
    }

    const isAccessible = currentUrl.startsWith("http://") || currentUrl.startsWith("https://");

    if (isAccessible) {
      screenshot = await captureScreenshot(tabId).catch(() => null);
      elements = await getTabElements(tabId).catch(() => []);
    }

    const messages = [{ role: "system", content: SYSTEM_PROMPT }];
    for (const h of history.slice(-6)) messages.push(h);

    const elementsSummary = elements.map(e =>
      `[${e.index}] ${e.tag}${e.type ? '('+e.type+')' : ''}: "${e.text}"${e.href ? ' href='+e.href : ''}`
    ).join('\n');

    let pageOrigin = "";
    try { pageOrigin = isAccessible ? new URL(currentUrl).origin : ""; } catch {}

    const userText = isAccessible
      ? `Task: ${task}\nURL: ${currentUrl}\nPage origin (for relative hrefs): ${pageOrigin}\nInteractive elements:\n${elementsSummary}\n\nNext action? Remember: for ANY link (tag=a) with href, use navigate with full URL. Only use click_element for buttons/inputs.`
      : `Task: ${task}\nThe browser has a blank tab. Use navigate action to go to the correct website immediately.`;

    // OpenRouter doesn't reliably support vision — always text-only
    const isOpenRouterKey = apiKey.replace(/[^\x20-\x7E]/g,'').trim().startsWith('sk-or-');
    const userContent = (isAccessible && screenshot && !isOpenRouterKey)
      ? [
          { type: "text", text: userText },
          { type: "image_url", image_url: { url: `data:image/jpeg;base64,${screenshot}`, detail: "low" } }
        ]
      : userText;

    messages.push({ role: "user", content: userContent });

    let action;
    try {
      const raw = await callOpenAI(apiKey, messages, savedModel);
      action = parseJSON(raw);
    } catch (e) {
      sendToPanel({ type: "ERROR", text: `❌ LLM error: ${e.message}` });
      break;
    }

    const actType = action.action || "";
    const reason = action.reason || "";

    // Loop detection
    const sig = `${actType}:${action.index ?? action.x ?? action.url ?? ""}`;
    recentActions.push(sig);
    if (recentActions.length > 6) recentActions.shift();
    if (recentActions.length >= 3 && new Set(recentActions.slice(-3)).size === 1) {
      // Auto-scroll to try to reveal new elements, then inject strong recovery hint
      await executeTabAction(tabId, { action: "scroll", direction: "down" }).catch(() => {});
      await new Promise(r => setTimeout(r, 600));
      const freshElements = await getTabElements(tabId).catch(() => []);
      const freshUrl = (await chrome.tabs.get(tabId).catch(() => ({url: currentUrl}))).url;
      history.push({
        role: "user",
        content: `You looped on "${actType}" (index ${action.index ?? "?"}) 3 times — that element is NOT working. ` +
          `Current URL: ${freshUrl}. ` +
          `IMPORTANT: Do NOT click the same element again. ` +
          `Options: 1) Use navigate action with the direct URL to the target page. ` +
          `2) Try a completely different element index. ` +
          `3) Use scroll to find more elements. ` +
          `Current visible elements: ${JSON.stringify(freshElements.slice(0, 15))}`
      });
      recentActions = [];
      continue;
    }

    // Always show current step to user
    sendToPanel({ type: "STATUS", text: `⚙️ Step ${step + 1}: ${actType} — ${reason.substring(0, 60)}` });

    if (actType === "done") {
      const shot = await captureScreenshot(tabId).catch(() => null);
      sendToPanel({ type: "DONE", text: `✅ ${action.message || "Task complete!"}`, log: stepLog.slice(-10).join("\n"), screenshot: shot });
      break;
    }

    if (actType === "human_needed") {
      const shot = await captureScreenshot(tabId).catch(() => null);
      sendToPanel({ type: "HUMAN_NEEDED", text: `⚠️ ${action.message}`, screenshot: shot });
      await waitForHuman();
      if (!agentState.running) break;
      history.push({ role: "assistant", content: JSON.stringify(action) });
      history.push({ role: "user", content: "Human completed the action. Continue." });
      recentActions = [];
      continue;
    }

    // Execute action
    try {
      if (actType === "navigate") {
        await chrome.tabs.update(tabId, { url: action.url });
        // Wait for page to load
        await new Promise(resolve => {
          const listener = (updatedTabId, info) => {
            if (updatedTabId === tabId && info.status === "complete") {
              chrome.tabs.onUpdated.removeListener(listener);
              resolve();
            }
          };
          chrome.tabs.onUpdated.addListener(listener);
          setTimeout(() => { chrome.tabs.onUpdated.removeListener(listener); resolve(); }, 5000);
        });
        await new Promise(r => setTimeout(r, 800));
        consecutiveFailures = 0;
      } else if (actType === "wait") {
        await new Promise(r => setTimeout(r, (parseFloat(action.seconds) || 2) * 1000));
        consecutiveFailures = 0;
      } else {
        await executeTabAction(tabId, action);
        await new Promise(r => setTimeout(r, 700));
        consecutiveFailures = 0;
      }
      const tab2 = await chrome.tabs.get(tabId).catch(() => null);
      const nowUrl = tab2?.url || currentUrl;
      stepLog.push(`✔ ${actType}: ${reason.substring(0, 50)}`);
      history.push({ role: "assistant", content: JSON.stringify(action) });
      history.push({ role: "user", content: `Action "${actType}" succeeded. Current URL: ${nowUrl}.` });

      // Auto-done: navigate step with no secondary actions in task
      if (actType === "navigate") {
        const hasSecondaryAction = /\b(and|then|also|search|play|watch|find|click|type|fill|message|send|read|write|post|like|subscribe|download|upload|login|sign in|scroll|go back)\b/i.test(task);
        if (!hasSecondaryAction) {
          const shot = await captureScreenshot(tabId).catch(() => null);
          sendToPanel({ type: "DONE", text: `✅ Opened ${nowUrl}`, log: stepLog.join("\n"), screenshot: shot });
          agentState.running = false;
          break;
        }
      }
    } catch (e) {
      consecutiveFailures++;
      stepLog.push(`✖ ${actType} FAILED`);
      history.push({ role: "user", content: `Action failed: ${e.message}. Try differently.` });
      if (consecutiveFailures >= 3) {
        const shot = await captureScreenshot(tabId).catch(() => null);
        sendToPanel({ type: "HUMAN_NEEDED", text: `⚠️ 3 consecutive failures. Last: ${e.message}\nCheck browser and click "Done".`, screenshot: shot });
        await waitForHuman();
        if (!agentState.running) break;
        consecutiveFailures = 0;
        recentActions = [];
      }
    }
  }

  agentState.running = false;
}

async function waitForHuman() {
  agentState.humanDone = false;
  return new Promise(resolve => {
    const check = setInterval(() => {
      if (agentState.humanDone || !agentState.running) {
        clearInterval(check);
        resolve();
      }
    }, 500);
    // 5-minute timeout
    setTimeout(() => { clearInterval(check); agentState.running = false; resolve(); }, 300000);
  });
}
