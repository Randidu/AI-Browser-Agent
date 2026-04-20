// Content Script - Runs in every page, executes browser actions

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "EXECUTE_ACTION") {
    executeAction(message.action)
      .then(result => sendResponse({ success: true, result }))
      .catch(err => sendResponse({ success: false, error: err.message }));
    return true; // async
  }
  if (message.type === "GET_ELEMENTS") {
    sendResponse({ elements: getPageElements() });
  }
});

function getPageElements() {
  const selectors = [
    'button', 'input', 'textarea', 'select',
    'a[href]', '[role="button"]', '[role="link"]',
    '[role="textbox"]', '[role="combobox"]',
    '[role="menuitem"]', '[role="option"]',
    '[contenteditable="true"]'
  ];
  const results = [];
  const seen = new Set();
  document.querySelectorAll(selectors.join(",")).forEach(el => {
    if (seen.has(el)) return;
    seen.add(el);
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    if (rect.top < -100 || rect.top > window.innerHeight + 100) return;
    const text = (el.innerText || el.value || el.placeholder || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim().substring(0, 60);
    results.push({
      index: results.length,
      tag: el.tagName.toLowerCase(),
      type: el.getAttribute("type") || el.getAttribute("role") || "",
      text,
      x: Math.round(rect.x + rect.width / 2),
      y: Math.round(rect.y + rect.height / 2),
    });
  });
  return results.slice(0, 40);
}

async function executeAction(action) {
  const act = action.action;

  if (act === "click_element" || act === "focus_element") {
    const elements = getPageElements();
    const idx = parseInt(action.index);
    if (idx >= 0 && idx < elements.length) {
      const el = document.querySelectorAll(
        ['button','input','textarea','select','a[href]','[role="button"]','[role="link"]',
         '[role="textbox"]','[role="combobox"]','[role="menuitem"]','[role="option"]',
         '[contenteditable="true"]'].join(",")
      )[idx];
      if (el) { el.focus(); el.click(); return `Clicked [${idx}]`; }
    }
    throw new Error(`Element index ${idx} not found`);
  }

  if (act === "click") {
    const el = document.elementFromPoint(action.x, action.y);
    if (el) { el.focus(); el.click(); return `Clicked at (${action.x},${action.y})`; }
    throw new Error("No element at coordinates");
  }

  if (act === "type") {
    const active = document.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) {
      if (active.isContentEditable) {
        active.textContent += action.text;
        active.dispatchEvent(new Event("input", { bubbles: true }));
      } else {
        const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set
          || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
        if (nativeInputValueSetter) nativeInputValueSetter.call(active, active.value + action.text);
        active.dispatchEvent(new Event("input", { bubbles: true }));
        active.dispatchEvent(new Event("change", { bubbles: true }));
      }
      return `Typed: ${action.text}`;
    }
    throw new Error("No focused input to type into");
  }

  if (act === "press_key") {
    const key = action.key;
    const active = document.activeElement || document.body;
    const keyMap = { "Enter": "Enter", "Tab": "Tab", "Escape": "Escape", "Backspace": "Backspace" };
    const keyName = keyMap[key] || key;
    active.dispatchEvent(new KeyboardEvent("keydown", { key: keyName, bubbles: true }));
    active.dispatchEvent(new KeyboardEvent("keyup", { key: keyName, bubbles: true }));
    return `Pressed: ${key}`;
  }

  if (act === "scroll") {
    const amount = parseInt(action.amount) || 500;
    const delta = action.direction === "up" ? -amount : amount;
    window.scrollBy({ top: delta, behavior: "smooth" });
    return `Scrolled ${action.direction}`;
  }

  if (act === "navigate") {
    window.location.href = action.url;
    return `Navigating to ${action.url}`;
  }

  return `Unknown action: ${act}`;
}
