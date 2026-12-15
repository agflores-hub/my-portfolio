/* ==========================================================================
   April Grace Flores — optional portfolio editor

   A small, dependency-free editing layer:
   · click text to edit it in place
   · click a photo to replace it
   · update page details and links from one panel
   · edits save in IndexedDB (with a localStorage fallback)
   · "Download index.html" produces a clean, publishable page

   The public site works without this file. This file is only referenced by
   index.html so the portfolio can be customized locally.
   ========================================================================== */
(() => {
  "use strict";

  /* ---------------------------------------------------------------- Setup */

  const DB_NAME = "flores-portfolio-editor";
  const DB_VERSION = 1;
  const DB_STORE = "edits";
  const DB_KEY = "state-v1";
  const LS_KEY = "flores-portfolio-edits-v1";

  const TEXT_SELECTOR = [
    ".brand-name",
    ".hero-eyebrow-text",
    ".hero h1",
    ".hero-role",
    ".hero-intro",
    ".hero-meta-text",
    ".portrait-caption .mono-label",
    ".portrait-caption strong",
    ".hero-footer .mono-label",
    ".about .section-head h2",
    ".profile-card h3",
    ".profile-role",
    ".profile-top .mono-label",
    ".profile-facts dt",
    ".profile-facts dd",
    ".about-copy p",
    ".about-focus .mono-label",
    ".about-focus .chip-list li",
    ".about-goal-text",
    ".skills .section-head h2",
    ".skills .section-intro",
    ".skill-card h3",
    ".skill-card li",
    ".tools-head h3",
    ".tools-head .mono-label",
    ".tool-grid strong",
    ".tool-grid span",
    ".learning-note .mono-label",
    ".learning-note .chip-list li",
    ".projects .section-head h2",
    ".projects .section-intro",
    ".project h3",
    ".project .project-desc",
    ".project .project-meta > span",
    ".project .status-pill",
    ".project .project-facts dt",
    ".project .project-facts dd",
    ".project .build-notes li",
    ".feature-body h3",
    ".feature-body .project-desc",
    ".feature-body .project-meta > span",
    ".feature-body .status-pill",
    ".feature-facts dt",
    ".feature-facts dd",
    ".video-badge",
    ".creative .section-head h2",
    ".creative .section-intro",
    ".work-title",
    ".work-overlay .mono-label",
    ".gallery-note",
    ".process .section-head h2",
    ".process .section-intro",
    ".process-card h3",
    ".process-card p",
    ".process-stats strong",
    ".process-stats span",
    ".process-credit",
    ".contact-copy h2",
    ".contact-copy > p:not(.kicker)",
    ".contact-card:not(.contact-card--static) .contact-card-label",
    ".contact-card:not(.contact-card--static) strong",
    ".contact-card--static .contact-card-label",
    ".contact-card--static strong",
    ".footer-brand strong",
    ".footer-brand > div > span",
    ".footer-note",
    ".case-copy h3",
    ".case-copy .case-lead",
    ".case-copy h4",
    ".case-copy p:not(.case-lead):not(.kicker)",
    ".case-copy li",
    ".case-facts dt",
    ".case-facts dd",
    ".lightbox-copy h3",
    ".lightbox-copy .mono-label",
    ".lightbox-copy p",
    ".piece-facts dt",
    ".piece-facts dd"
  ].join(",");

  const ALLOWED_TAGS = new Set([
    "BR",
    "EM",
    "STRONG",
    "B",
    "I",
    "U",
    "SMALL",
    "CODE"
  ]);

  const MULTILINE_TAGS = new Set(["P", "LI", "BLOCKQUOTE", "DIV"]);

  const params = new URLSearchParams(window.location.search);
  const isLocalPreview =
    window.location.protocol === "file:" ||
    ["localhost", "127.0.0.1", "[::1]", "::1"].includes(window.location.hostname) ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(window.location.hostname);

  const wantsEditor =
    params.get("edit") === "1" || window.location.hash === "#edit";

  let state = emptyState();
  let editing = false;
  let supportsPlaintext = false;
  let textEls = [];
  let imageEls = [];
  let linkEls = [];
  const textByKey = new Map();
  const imageByKey = new Map();
  const imageGroups = new Map();
  const linkByKey = new Map();
  const originals = new Map();
  const pendingText = new Set();
  let textTimer = 0;
  let toastTimer = 0;
  let saveSeq = 0;
  let saveChain = Promise.resolve();
  let dbPromise = null;
  let ui = {};

  const pageDefaults = {
    title: document.title,
    description:
      document.querySelector('meta[name="description"]')?.getAttribute("content") || ""
  };

  /* --------------------------------------------------------------- Helpers */

  function emptyState() {
    return {
      version: 1,
      text: {},
      images: {},
      alts: {},
      links: {},
      page: {}
    };
  }

  function escapeHTML(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escapeAttr(value) {
    return escapeHTML(value).replace(/`/g, "&#96;");
  }

  function isDataImage(value) {
    return typeof value === "string" && /^data:image\/(png|jpe?g|webp|gif|avif);base64,/i.test(value);
  }

  function isSafeHref(value) {
    const href = String(value || "").trim();
    if (!href) return false;
    if (/^\s*(javascript|vbscript|data|blob):/i.test(href)) return false;
    if (/^https?:\/\/.+/i.test(href)) return true;
    if (/^mailto:[^\s@]+@[^\s@]+/i.test(href)) return true;
    if (/^tel:[+\d\s().-]{4,}$/i.test(href)) return true;
    if (/^(assets\/|\.\/|\.\.\/|\/|#)/.test(href)) return true;
    return false;
  }

  function normalizeHref(value) {
    let href = String(value || "").trim();
    if (!href) return "";

    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(href)) {
      return `mailto:${href}`;
    }

    if (
      !/^[a-z][a-z0-9+.-]*:/i.test(href) &&
      !href.startsWith("/") &&
      !href.startsWith(".") &&
      !href.startsWith("#") &&
      /^[\w-]+(\.[\w-]+)+([/?#].*)?$/i.test(href)
    ) {
      return `https://${href}`;
    }

    return href;
  }

  function contactLabel(href) {
    const value = String(href || "").trim();
    if (/^mailto:/i.test(value)) return value.replace(/^mailto:/i, "").split("?")[0];
    return value.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  }

  function setStatus(message, mode) {
    if (!ui.status) return;
    ui.status.textContent = message;
    ui.status.dataset.state = mode || "idle";
  }

  function toast(message) {
    if (!ui.toast) return;
    window.clearTimeout(toastTimer);
    ui.toast.textContent = message;
    ui.toast.classList.add("is-visible");
    toastTimer = window.setTimeout(() => {
      ui.toast.classList.remove("is-visible");
    }, 4200);
  }

  function setMeta(selector, value) {
    const el = document.querySelector(selector);
    if (el) el.setAttribute("content", value);
  }

  function sanitizeHTML(html) {
    const template = document.createElement("template");
    template.innerHTML = String(html || "");

    const clean = (node) => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) continue;

        if (child.nodeType !== Node.ELEMENT_NODE) {
          child.remove();
          continue;
        }

        if (!ALLOWED_TAGS.has(child.tagName)) {
          clean(child);

          if (
            ["DIV", "P", "LI"].includes(child.tagName) &&
            child !== node.firstChild
          ) {
            node.insertBefore(document.createElement("br"), child);
          }

          child.replaceWith(...Array.from(child.childNodes));
          continue;
        }

        for (const attr of Array.from(child.attributes)) {
          child.removeAttribute(attr.name);
        }

        clean(child);
      }
    };

    clean(template.content);
    return template.innerHTML;
  }

  /* --------------------------------------------------------------- Storage */

  function getDB() {
    if (!("indexedDB" in window)) {
      return Promise.reject(new Error("IndexedDB is not available."));
    }

    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const request = window.indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(DB_STORE)) {
            db.createObjectStore(DB_STORE);
          }
        };

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error("Could not open storage."));
        request.onblocked = () => reject(new Error("Storage is blocked by another tab."));
      });
    }

    return dbPromise;
  }

  async function idbGet() {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readonly");
      const request = tx.objectStore(DB_STORE).get(DB_KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  }

  async function idbPut(value) {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).put(value, DB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("Storage transaction aborted."));
    });
  }

  async function idbDelete() {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, "readwrite");
      tx.objectStore(DB_STORE).delete(DB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function normalizeState(raw) {
    const next = emptyState();
    if (!raw || typeof raw !== "object") return next;

    if (raw.text && typeof raw.text === "object") {
      for (const [key, value] of Object.entries(raw.text)) {
        if (typeof key === "string" && typeof value === "string") {
          next.text[key] = value;
        }
      }
    }

    if (raw.images && typeof raw.images === "object") {
      for (const [key, value] of Object.entries(raw.images)) {
        if (typeof key !== "string") continue;

        if (isDataImage(value)) {
          next.images[key] = { src: value };
        } else if (value && isDataImage(value.src)) {
          next.images[key] = {
            src: value.src,
            width: Number(value.width) || 0,
            height: Number(value.height) || 0
          };
        }
      }
    }

    if (raw.alts && typeof raw.alts === "object") {
      for (const [key, value] of Object.entries(raw.alts)) {
        if (typeof key === "string" && typeof value === "string") {
          next.alts[key] = value;
        }
      }
    }

    if (raw.links && typeof raw.links === "object") {
      for (const [key, value] of Object.entries(raw.links)) {
        if (typeof key === "string" && isSafeHref(value)) {
          next.links[key] = String(value);
        }
      }
    }

    if (raw.page && typeof raw.page === "object") {
      if (typeof raw.page.title === "string") next.page.title = raw.page.title;
      if (typeof raw.page.description === "string") {
        next.page.description = raw.page.description;
      }
    }

    if (typeof raw.updated === "number") next.updated = raw.updated;
    return next;
  }

  async function loadState() {
    try {
      const stored = await idbGet();
      if (stored) return normalizeState(stored);
    } catch (error) {
      console.warn("[portfolio-editor] IndexedDB read failed, trying localStorage.", error);
    }

    try {
      const raw = window.localStorage.getItem(LS_KEY);
      if (raw) return normalizeState(JSON.parse(raw));
    } catch (error) {
      console.warn("[portfolio-editor] Could not read saved edits.", error);
    }

    return emptyState();
  }

  async function writeState(snapshot) {
    try {
      await idbPut(snapshot);
      try {
        window.localStorage.removeItem(LS_KEY);
      } catch (error) {
        /* Ignore: keeping the old fallback copy is harmless. */
      }
      return;
    } catch (error) {
      console.warn("[portfolio-editor] IndexedDB write failed, trying localStorage.", error);
    }

    window.localStorage.setItem(LS_KEY, JSON.stringify(snapshot));
  }

  function persist() {
    setStatus("Saving…", "saving");

    const seq = ++saveSeq;
    const snapshot = JSON.parse(JSON.stringify(state));

    saveChain = saveChain
      .then(() => writeState(snapshot))
      .then(() => {
        if (seq === saveSeq) setStatus("Saved just now.", "saved");
      })
      .catch((error) => {
        console.error("[portfolio-editor] Could not save edits.", error);
        if (seq === saveSeq) {
          setStatus(
            "Could not save in this browser. Use Download index.html to keep your changes.",
            "error"
          );
        }
      });

    return saveChain;
  }

  async function clearStored() {
    try {
      await saveChain;
    } catch (error) {
      /* Ignore a failed earlier save. */
    }

    try {
      await idbDelete();
    } catch (error) {
      console.warn("[portfolio-editor] Could not clear IndexedDB.", error);
    }

    try {
      window.localStorage.removeItem(LS_KEY);
    } catch (error) {
      console.warn("[portfolio-editor] Could not clear localStorage.", error);
    }
  }

  /* ----------------------------------------------------------- Key mapping */

  function initKeys() {
    try {
      const test = document.createElement("div");
      test.setAttribute("contenteditable", "plaintext-only");
      supportsPlaintext = test.contentEditable === "plaintext-only";
    } catch (error) {
      supportsPlaintext = false;
    }

    textEls = Array.from(document.querySelectorAll(TEXT_SELECTOR)).filter((el) => {
      if (el.closest("[data-editor-ui]")) return false;
      return !el.querySelector("a, button, input, textarea, select, img, video, svg");
    });

    textEls.forEach((el, index) => {
      const key = `text-${index}`;
      el.dataset.editorKey = key;
      textByKey.set(key, el);
    });

    imageEls = Array.from(
      document.querySelectorAll("main img, .case-study img, .lightbox img")
    ).filter((img) => !img.closest("[data-editor-ui]"));

    imageEls.forEach((img, index) => {
      const key = `img-${index}`;
      img.dataset.editorImg = key;
      imageByKey.set(key, img);

      const picture = img.closest("picture");
      const original = {
        src: img.getAttribute("src"),
        srcset: img.getAttribute("srcset"),
        alt: img.getAttribute("alt"),
        width: img.getAttribute("width"),
        height: img.getAttribute("height"),
        sources: picture
          ? Array.from(picture.querySelectorAll("source")).map((source) => source.outerHTML)
          : []
      };
      originals.set(key, original);

      const groupKey = original.src || `unique-${key}`;
      if (!imageGroups.has(groupKey)) imageGroups.set(groupKey, []);
      imageGroups.get(groupKey).push(key);
    });

    linkEls = Array.from(document.querySelectorAll("main a[href], .site-footer a[href]"))
      .filter((anchor) => {
        const href = anchor.getAttribute("href") || "";
        return (
          !href.trim().startsWith("#") &&
          !anchor.closest("[data-editor-ui]")
        );
      });

    linkEls.forEach((anchor, index) => {
      const key = `link-${index}`;
      anchor.dataset.editorLink = key;
      linkByKey.set(key, anchor);
    });
  }

  /* ------------------------------------------------------------ Apply state */

  function applyImage(img, entry, alt) {
    if (entry && isDataImage(entry.src)) {
      const picture = img.closest("picture");
      if (picture) {
        picture.querySelectorAll("source").forEach((source) => source.remove());
      }

      img.removeAttribute("srcset");
      img.setAttribute("src", entry.src);

      if (entry.width) img.setAttribute("width", String(entry.width));
      if (entry.height) img.setAttribute("height", String(entry.height));
    }

    if (typeof alt === "string") img.setAttribute("alt", alt);

    if (editing && img.dataset.editorImg) {
      img.setAttribute(
        "aria-label",
        `Replace image: ${img.getAttribute("alt") || "portfolio image"}`
      );
    }
  }

  function applyPage() {
    if (typeof state.page.title === "string" && state.page.title.trim()) {
      document.title = state.page.title;
      setMeta('meta[property="og:title"]', state.page.title);
      setMeta('meta[name="twitter:title"]', state.page.title);
    }

    if (typeof state.page.description === "string") {
      setMeta('meta[name="description"]', state.page.description);
      setMeta('meta[property="og:description"]', state.page.description);
      setMeta('meta[name="twitter:description"]', state.page.description);
    }
  }

  function applyState() {
    for (const [key, html] of Object.entries(state.text)) {
      const el = textByKey.get(key);
      if (el) el.innerHTML = sanitizeHTML(html);
    }

    for (const [key, entry] of Object.entries(state.images)) {
      const img = imageByKey.get(key);
      if (img) applyImage(img, entry, state.alts[key]);
    }

    for (const [key, alt] of Object.entries(state.alts)) {
      const img = imageByKey.get(key);
      if (img && !state.images[key]) img.setAttribute("alt", alt);
    }

    for (const [key, href] of Object.entries(state.links)) {
      const anchor = linkByKey.get(key);
      if (anchor && isSafeHref(href)) anchor.setAttribute("href", href);
    }

    applyPage();
  }

  /* ------------------------------------------------------------ Text editing */

  function flushText() {
    window.clearTimeout(textTimer);

    if (!pendingText.size) return;

    for (const el of pendingText) {
      const key = el.dataset.editorKey;
      if (!key) continue;
      state.text[key] = sanitizeHTML(el.innerHTML);
    }

    pendingText.clear();
    persist();
  }

  function queueTextSave(el) {
    if (!editing) return;
    pendingText.add(el);
    setStatus("Unsaved changes…", "dirty");
    window.clearTimeout(textTimer);
    textTimer = window.setTimeout(flushText, 550);
  }

  function handlePaste(event) {
    if (!editing) return;
    event.preventDefault();

    const text = event.clipboardData?.getData("text/plain") || "";
    if (!text) return;

    try {
      document.execCommand("insertText", false, text);
    } catch (error) {
      const selection = window.getSelection();
      if (!selection || !selection.rangeCount) return;

      const range = selection.getRangeAt(0);
      range.deleteContents();
      const node = document.createTextNode(text);
      range.insertNode(node);
      range.setStartAfter(node);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  function initTextEditing() {
    textEls.forEach((el) => {
      el.addEventListener("input", () => queueTextSave(el));
      el.addEventListener("blur", () => {
        if (editing && pendingText.has(el)) flushText();
      });
      el.addEventListener("paste", handlePaste);
      el.addEventListener("drop", (event) => {
        if (editing) event.preventDefault();
      });
      el.addEventListener("keydown", (event) => {
        if (!editing) return;

        if (event.key === "Escape") {
          event.preventDefault();
          el.blur();
          return;
        }

        if (
          event.key === "Enter" &&
          !event.shiftKey &&
          !MULTILINE_TAGS.has(el.tagName)
        ) {
          event.preventDefault();
          el.blur();
        }
      });
    });
  }

  function setEditable(on) {
    textEls.forEach((el) => {
      if (on) {
        el.setAttribute(
          "contenteditable",
          supportsPlaintext ? "plaintext-only" : "true"
        );
        el.setAttribute("spellcheck", "true");
      } else {
        el.removeAttribute("contenteditable");
        el.removeAttribute("spellcheck");
      }
    });
  }

  function setImageEditing(on) {
    imageEls.forEach((img) => {
      if (on) {
        img.setAttribute("tabindex", "0");
        img.setAttribute("role", "button");
        img.setAttribute(
          "aria-label",
          `Replace image: ${img.getAttribute("alt") || "portfolio image"}`
        );
        img.setAttribute("title", "Click to replace this image");
      } else {
        img.removeAttribute("tabindex");
        img.removeAttribute("role");
        img.removeAttribute("title");

        if ((img.getAttribute("aria-label") || "").startsWith("Replace image:")) {
          img.removeAttribute("aria-label");
        }
      }
    });
  }

  /* ----------------------------------------------------------- Start / stop */

  function updateEditParam(on) {
    try {
      const url = new URL(window.location.href);
      if (on) {
        url.searchParams.set("edit", "1");
      } else {
        url.searchParams.delete("edit");
        if (url.hash === "#edit") url.hash = "";
      }
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    } catch (error) {
      /* file:// URLs can reject replaceState in some browsers. */
    }
  }

  function showPanel(show) {
    if (!ui.panel || !ui.fabBtn) return;
    ui.panel.hidden = !show;
    ui.fabBtn.setAttribute("aria-expanded", String(show));
  }

  function startEditing(fromQuery) {
    if (editing) {
      showPanel(true);
      return;
    }

    editing = true;
    document.body.classList.add("is-editing");
    setEditable(true);
    setImageEditing(true);

    if (ui.fab) ui.fab.hidden = false;
    if (ui.fabBtn) ui.fabBtn.classList.add("is-active");
    if (ui.fabLabel) ui.fabLabel.textContent = "Editing";

    showPanel(true);
    updateEditParam(true);
    setStatus("Click any text or photo to customize it.", "idle");

    if (!fromQuery) {
      toast("Edit mode on — click any text to change it, or a photo to replace it.");
    }
  }

  function stopEditing() {
    if (!editing) return;

    flushText();
    editing = false;
    document.body.classList.remove("is-editing");
    setEditable(false);
    setImageEditing(false);

    if (ui.fabBtn) ui.fabBtn.classList.remove("is-active");
    if (ui.fabLabel) ui.fabLabel.textContent = "Edit portfolio";
    showPanel(false);
    updateEditParam(false);

    toast("Editing finished. Your changes are saved in this browser.");
  }

  /* --------------------------------------------------------------- UI build */

  function buildUI() {
    const fab = document.createElement("div");
    fab.className = "editor-fab";
    fab.dataset.editorUi = "";
    fab.hidden = true;
    fab.innerHTML = `
      <button class="editor-fab-btn" type="button" aria-expanded="false" aria-controls="portfolio-editor-panel">
        <span class="editor-fab-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="m13 7 4 4"/></svg>
        </span>
        <span class="editor-fab-label">Edit portfolio</span>
      </button>
    `;

    const panel = document.createElement("aside");
    panel.className = "editor-panel";
    panel.id = "portfolio-editor-panel";
    panel.dataset.editorUi = "";
    panel.setAttribute("aria-label", "Portfolio editor");
    panel.hidden = true;
    panel.innerHTML = `
      <div class="editor-panel-head">
        <p class="editor-kicker"><span class="editor-dot" aria-hidden="true"></span> Edit mode</p>
        <button class="editor-icon-btn" type="button" data-editor-action="collapse" aria-label="Minimize editor panel">×</button>
      </div>
      <h2>Make it yours.</h2>
      <p class="editor-help">Click any text to change it. Click a <strong>photo or artwork</strong> to replace it.</p>
      <p class="editor-status" data-editor-status data-state="idle" role="status" aria-live="polite">Changes save in this browser.</p>
      <div class="editor-actions">
        <button class="editor-action editor-action--primary" type="button" data-editor-action="download">Download index.html <span aria-hidden="true">↓</span></button>
        <button class="editor-action" type="button" data-editor-action="details">Site details <span aria-hidden="true">↗</span></button>
        <button class="editor-action editor-action--quiet" type="button" data-editor-action="reset">Reset all edits</button>
      </div>
      <button class="editor-done" type="button" data-editor-action="done">Finish editing</button>
      <p class="editor-footnote">Saved in this browser · Download to publish</p>
    `;

    const toastEl = document.createElement("div");
    toastEl.className = "editor-toast";
    toastEl.dataset.editorUi = "";
    toastEl.setAttribute("role", "status");
    toastEl.setAttribute("aria-live", "polite");

    document.body.append(fab, panel, toastEl);

    ui = {
      fab,
      fabBtn: fab.querySelector(".editor-fab-btn"),
      fabLabel: fab.querySelector(".editor-fab-label"),
      panel,
      status: panel.querySelector("[data-editor-status]"),
      toast: toastEl
    };

    ui.fabBtn.addEventListener("click", () => {
      if (!editing) {
        startEditing(false);
      } else {
        showPanel(ui.panel.hidden);
      }
    });

    panel.addEventListener("click", (event) => {
      const button = event.target.closest("[data-editor-action]");
      if (!button) return;

      const action = button.dataset.editorAction;
      if (action === "collapse") showPanel(false);
      if (action === "download") downloadHTML();
      if (action === "details") openDetailsDialog();
      if (action === "reset") openResetDialog();
      if (action === "done") stopEditing();
    });
  }

  /* --------------------------------------------------------------- Dialogs */

  function makeDialog(content) {
    const dialog = document.createElement("dialog");
    dialog.className = "editor-dialog";
    dialog.dataset.editorUi = "";
    dialog.innerHTML = `<div class="editor-dialog-card">${content}</div>`;
    document.body.append(dialog);

    dialog.addEventListener("close", () => dialog.remove());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });

    return dialog;
  }

  function openDialogFocus(dialog, element) {
    dialog.showModal();
    if (element) {
      window.setTimeout(() => {
        element.focus();
        if (typeof element.select === "function") element.select();
      }, 40);
    }
  }

  function describeLink(anchor) {
    const card = anchor.closest(".contact-card");
    if (card) {
      const label = card.querySelector(".contact-card-label")?.textContent.trim();
      const value = card.querySelector("strong")?.textContent.trim();
      return [label, value].filter(Boolean).join(" · ") || "Contact link";
    }

    const text = anchor.textContent.replace(/\s+/g, " ").trim();
    return text ? text.slice(0, 54) : "Link";
  }

  function syncContactLabel(anchor, oldHref, newHref) {
    if (!anchor.classList.contains("contact-card")) return;
    if (anchor.classList.contains("contact-card--static")) return;

    const valueEl = anchor.querySelector("strong");
    if (!valueEl) return;

    const expected = contactLabel(oldHref);
    const current = valueEl.textContent.trim();
    const shouldSync =
      current === expected ||
      (oldHref.trim().toLowerCase().startsWith("mailto:") && current.includes("@"));

    if (!shouldSync) return;

    const next = contactLabel(newHref);
    valueEl.textContent = next;

    const key = valueEl.dataset.editorKey;
    if (key) state.text[key] = escapeHTML(next);
  }

  function openDetailsDialog(focusLink) {
    const linkKeys = linkEls.map((anchor) => anchor.dataset.editorLink);
    const linkRows = linkEls
      .map((anchor, index) => {
        const key = linkKeys[index];
        const href = anchor.getAttribute("href") || "";
        return `
          <label class="editor-link-row">
            <span>${escapeHTML(describeLink(anchor))}</span>
            <input type="text" inputmode="url" data-link-key="${escapeAttr(key)}" value="${escapeAttr(href)}" spellcheck="false">
          </label>
        `;
      })
      .join("");

    const title = state.page.title || document.title;
    const description =
      typeof state.page.description === "string"
        ? state.page.description
        : pageDefaults.description;

    const dialog = makeDialog(`
      <div class="editor-dialog-head">
        <p class="editor-kicker"><span class="editor-dot" aria-hidden="true"></span> Site details</p>
        <h2>Names, links &amp; previews.</h2>
        <p class="editor-help">Update the browser tab, the description used by search engines and link previews, and every external or downloadable link.</p>
      </div>

      <label class="editor-field">
        <span>Browser tab title</span>
        <input type="text" data-page-title value="${escapeAttr(title)}" spellcheck="true">
      </label>

      <label class="editor-field">
        <span>Meta description</span>
        <textarea data-page-description rows="3" spellcheck="true">${escapeHTML(description)}</textarea>
      </label>

      <div class="editor-links-head">
        <h3>Links</h3>
        <span>Email · social · downloads</span>
      </div>

      <div class="editor-link-list">${linkRows || '<p class="editor-help">No links found.</p>'}</div>
      <p class="editor-error" data-editor-error role="alert"></p>

      <div class="editor-dialog-actions">
        <button class="editor-btn" type="button" data-dialog-cancel>Cancel</button>
        <button class="editor-btn editor-btn--primary" type="button" data-dialog-save>Save details</button>
      </div>
    `);

    const titleInput = dialog.querySelector("[data-page-title]");
    const descriptionInput = dialog.querySelector("[data-page-description]");
    const errorEl = dialog.querySelector("[data-editor-error]");
    const linkInputs = Array.from(dialog.querySelectorAll("[data-link-key]"));

    dialog.querySelector("[data-dialog-cancel]").addEventListener("click", () => dialog.close());

    dialog.querySelector("[data-dialog-save]").addEventListener("click", async () => {
      errorEl.textContent = "";

      const nextTitle = titleInput.value.trim();
      if (!nextTitle) {
        errorEl.textContent = "Add a title for the browser tab.";
        titleInput.focus();
        return;
      }

      const updates = [];
      for (const input of linkInputs) {
        const href = normalizeHref(input.value);
        if (!isSafeHref(href)) {
          errorEl.textContent =
            "Use a full link such as https://github.com/yourname, or an email address.";
          input.focus();
          return;
        }

        const anchor = linkByKey.get(input.dataset.linkKey);
        if (anchor) updates.push({ anchor, href });
      }

      state.page.title = nextTitle;
      state.page.description = descriptionInput.value.trim();

      for (const { anchor, href } of updates) {
        const key = anchor.dataset.editorLink;
        const oldHref = anchor.getAttribute("href") || "";
        if (key) state.links[key] = href;
        anchor.setAttribute("href", href);
        if (oldHref !== href) syncContactLabel(anchor, oldHref, href);
      }

      applyPage();
      await persist();
      dialog.close();
      toast("Site details updated.");
    });

    if (focusLink) {
      const input = dialog.querySelector(
        `[data-link-key="${focusLink.dataset.editorLink}"]`
      );
      openDialogFocus(dialog, input || titleInput);
    } else {
      openDialogFocus(dialog, titleInput);
    }
  }

  function prepareImage(file) {
    return new Promise((resolve, reject) => {
      if (!file.type.startsWith("image/")) {
        reject(new Error("Choose an image file (JPG, PNG, WebP, GIF, or AVIF)."));
        return;
      }

      const objectUrl = URL.createObjectURL(file);
      const image = new Image();

      image.onload = () => {
        try {
          const maxSize = 1800;
          const scale = Math.min(
            1,
            maxSize / Math.max(image.naturalWidth || 1, image.naturalHeight || 1)
          );
          const width = Math.max(1, Math.round((image.naturalWidth || 1) * scale));
          const height = Math.max(1, Math.round((image.naturalHeight || 1) * scale));

          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;

          const context = canvas.getContext("2d");
          context.imageSmoothingQuality = "high";
          context.drawImage(image, 0, 0, width, height);

          let src = canvas.toDataURL("image/webp", 0.86);
          if (!src.startsWith("data:image/webp")) {
            src = canvas.toDataURL("image/png");
          }

          URL.revokeObjectURL(objectUrl);
          resolve({ src, width, height });
        } catch (error) {
          URL.revokeObjectURL(objectUrl);
          reject(error);
        }
      };

      image.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error("That image could not be read. Try a JPG, PNG, or WebP file."));
      };

      image.src = objectUrl;
    });
  }

  function restoreOriginalImage(img, key) {
    const original = originals.get(key);
    if (!original) return;

    const picture = img.closest("picture");
    if (picture) {
      picture.querySelectorAll("source").forEach((source) => source.remove());

      if (original.sources.length) {
        const holder = document.createElement("div");
        holder.innerHTML = original.sources.join("");
        const fragment = document.createDocumentFragment();
        Array.from(holder.children).forEach((source) => fragment.append(source));
        picture.insertBefore(fragment, img);
      }
    }

    const setOrRemove = (name, value) => {
      if (value === null || value === undefined) {
        img.removeAttribute(name);
      } else {
        img.setAttribute(name, value);
      }
    };

    setOrRemove("src", original.src);
    setOrRemove("srcset", original.srcset);
    setOrRemove("width", original.width);
    setOrRemove("height", original.height);
    setOrRemove("alt", original.alt);

    if (editing) {
      img.setAttribute(
        "aria-label",
        `Replace image: ${img.getAttribute("alt") || "portfolio image"}`
      );
    }
  }

  function openImageDialog(img) {
    const key = img.dataset.editorImg;
    if (!key) return;

    const dialog = makeDialog(`
      <div class="editor-dialog-head">
        <p class="editor-kicker"><span class="editor-dot" aria-hidden="true"></span> Replace image</p>
        <h2>Swap the picture.</h2>
        <p class="editor-help">Choose a new image for this spot. It is resized to a maximum of 1800 pixels, saved in this browser, and included when you download the site.</p>
      </div>

      <div class="editor-image-preview">
        <img alt="Current image preview" data-image-preview>
      </div>

      <label class="editor-file">
        <input type="file" accept="image/*" data-image-file>
        <span>Choose a new image…</span>
      </label>

      <label class="editor-field">
        <span>Alt text (describe the image)</span>
        <input type="text" data-image-alt value="${escapeAttr(img.getAttribute("alt") || "")}" spellcheck="true">
      </label>

      <p class="editor-image-meta" data-image-meta>Images are saved locally. Keep the original file as a backup.</p>
      <p class="editor-error" data-editor-error role="alert"></p>

      <div class="editor-dialog-actions">
        <button class="editor-btn" type="button" data-image-restore>Restore original</button>
        <span class="editor-spacer"></span>
        <button class="editor-btn" type="button" data-dialog-cancel>Cancel</button>
        <button class="editor-btn editor-btn--primary" type="button" data-dialog-save>Save image</button>
      </div>
    `);

    const preview = dialog.querySelector("[data-image-preview]");
    const fileInput = dialog.querySelector("[data-image-file]");
    const fileLabel = fileInput.closest(".editor-file").querySelector("span");
    const altInput = dialog.querySelector("[data-image-alt]");
    const metaEl = dialog.querySelector("[data-image-meta]");
    const errorEl = dialog.querySelector("[data-editor-error]");
    const saveButton = dialog.querySelector("[data-dialog-save]");
    const restoreButton = dialog.querySelector("[data-image-restore]");

    const currentSrc = img.currentSrc || img.src;
    preview.src = currentSrc;
    preview.alt = img.getAttribute("alt") || "Current image preview";

    const groupKey = originals.get(key)?.src || `unique-${key}`;
    const groupKeys = imageGroups.get(groupKey) || [key];
    const groupHasOverride = () =>
      groupKeys.some(
        (groupImageKey) =>
          Boolean(state.images[groupImageKey]) ||
          Object.prototype.hasOwnProperty.call(state.alts, groupImageKey)
      );

    const hasOverride = groupHasOverride();
    restoreButton.hidden = !hasOverride;

    let pendingFile = null;
    let previewUrl = null;

    const setMetaText = () => {
      if (pendingFile) {
        metaEl.textContent = `${pendingFile.name} · ${Math.max(
          1,
          Math.round(pendingFile.size / 1024)
        )} KB before resizing`;
      } else if (groupHasOverride()) {
        metaEl.textContent =
          groupKeys.length > 1
            ? "Replacement image saved and shown everywhere this picture appears."
            : "Replacement image saved in this browser.";
      } else {
        metaEl.textContent = "Images are saved locally. Keep the original file as a backup.";
      }
    };

    setMetaText();

    fileInput.addEventListener("change", () => {
      errorEl.textContent = "";
      const file = fileInput.files?.[0];
      if (!file) return;

      if (!file.type.startsWith("image/")) {
        errorEl.textContent = "Choose an image file (JPG, PNG, WebP, GIF, or AVIF).";
        fileInput.value = "";
        return;
      }

      if (file.size > 25 * 1024 * 1024) {
        errorEl.textContent = "That image is over 25 MB. Choose a smaller file.";
        fileInput.value = "";
        return;
      }

      pendingFile = file;

      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(file);
      preview.src = previewUrl;
      fileLabel.textContent = "Choose a different image…";
      restoreButton.hidden = !hasOverride;
      setMetaText();

      if (!altInput.value.trim()) {
        altInput.value = file.name
          .replace(/\.[^.]+$/, "")
          .replace(/[-_]+/g, " ")
          .trim();
      }
    });

    dialog.querySelector("[data-dialog-cancel]").addEventListener("click", () => {
      dialog.close();
    });

    restoreButton.addEventListener("click", async () => {
      for (const groupImageKey of groupKeys) {
        delete state.images[groupImageKey];
        delete state.alts[groupImageKey];
      }

      await persist();

      for (const groupImageKey of groupKeys) {
        const groupImage = imageByKey.get(groupImageKey);
        if (groupImage) restoreOriginalImage(groupImage, groupImageKey);
      }

      dialog.close();
      toast("Original image restored.");
    });

    saveButton.addEventListener("click", async () => {
      errorEl.textContent = "";
      saveButton.disabled = true;
      saveButton.textContent = "Saving…";

      try {
        let prepared = null;
        if (pendingFile) {
          prepared = await prepareImage(pendingFile);
          for (const groupImageKey of groupKeys) {
            state.images[groupImageKey] = prepared;
          }
        }

        for (const groupImageKey of groupKeys) {
          state.alts[groupImageKey] = altInput.value.trim();
        }

        await persist();

        for (const groupImageKey of groupKeys) {
          const groupImage = imageByKey.get(groupImageKey);
          if (groupImage) {
            applyImage(
              groupImage,
              state.images[groupImageKey],
              state.alts[groupImageKey]
            );
          }
        }

        dialog.close();
        toast("Image updated.");
      } catch (error) {
        console.error("[portfolio-editor] Could not replace image.", error);
        errorEl.textContent =
          error.message || "That image could not be saved. Try a different file.";
      } finally {
        saveButton.disabled = false;
        saveButton.textContent = "Save image";
      }
    });

    dialog.addEventListener("close", () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    });

    openDialogFocus(dialog, altInput);
  }

  function openResetDialog() {
    const dialog = makeDialog(`
      <div class="editor-dialog-head">
        <p class="editor-kicker"><span class="editor-dot" aria-hidden="true"></span> Start over</p>
        <h2>Reset all edits?</h2>
        <p class="editor-help">This removes every text, image, link, and page-detail change saved in this browser. The original files on your computer are not affected.</p>
      </div>

      <div class="editor-dialog-actions">
        <button class="editor-btn" type="button" data-dialog-cancel>Keep my edits</button>
        <button class="editor-btn editor-btn--danger" type="button" data-dialog-reset>Reset everything</button>
      </div>
    `);

    dialog.querySelector("[data-dialog-cancel]").addEventListener("click", () => dialog.close());

    dialog.querySelector("[data-dialog-reset]").addEventListener("click", async () => {
      const button = dialog.querySelector("[data-dialog-reset]");
      button.disabled = true;
      button.textContent = "Resetting…";

      pendingText.clear();
      window.clearTimeout(textTimer);
      state = emptyState();
      await clearStored();

      dialog.close();
      toast("All edits cleared. Reloading the original portfolio…");
      window.setTimeout(() => window.location.reload(), 450);
    });

    openDialogFocus(dialog, dialog.querySelector("[data-dialog-cancel]"));
  }

  /* --------------------------------------------------------------- Export */

  function downloadHTML() {
    flushText();

    const clone = document.documentElement.cloneNode(true);

    clone
      .querySelectorAll("[data-editor-ui], link[data-editor-style], script[data-editor-script]")
      .forEach((el) => el.remove());

    clone.querySelector("body")?.classList.remove("is-editing");
    clone.classList.remove("is-editing");

    for (const root of [clone, ...clone.querySelectorAll("*")]) {
      const wasEditorImage = root.hasAttribute("data-editor-img");

      for (const attr of Array.from(root.attributes)) {
        if (
          attr.name === "contenteditable" ||
          attr.name === "spellcheck" ||
          attr.name.startsWith("data-editor-") ||
          attr.name.startsWith("data-edit-")
        ) {
          root.removeAttribute(attr.name);
        }
      }

      if (wasEditorImage) {
        root.removeAttribute("role");
        root.removeAttribute("tabindex");
        root.removeAttribute("title");

        if ((root.getAttribute("aria-label") || "").startsWith("Replace image:")) {
          root.removeAttribute("aria-label");
        }
      }
    }

    const html = `<!DOCTYPE html>\n${clone.outerHTML}`;
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = "index.html";
    document.body.append(link);
    link.click();
    link.remove();

    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast("index.html downloaded. Upload it beside styles.css and your assets folder.");
  }

  /* --------------------------------------------------------------- Events */

  document.addEventListener(
    "click",
    (event) => {
      if (!editing) return;
      if (event.target.closest("[data-editor-ui]")) return;

      const img = event.target.closest("img[data-editor-img]");
      if (img) {
        event.preventDefault();
        event.stopPropagation();
        openImageDialog(img);
        return;
      }

      const editable = event.target.closest("[contenteditable]");
      if (editable) {
        if (editable.closest("a")) event.preventDefault();
        return;
      }

      const link = event.target.closest("a[data-editor-link]");
      if (link) {
        event.preventDefault();
        event.stopPropagation();
        openDetailsDialog(link);
      }
    },
    true
  );

  imageEls.forEach((img) => {
    img.addEventListener("keydown", (event) => {
      if (!editing) return;

      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openImageDialog(img);
      }
    });
  });

  document.addEventListener("keydown", (event) => {
    if (
      (event.ctrlKey || event.metaKey) &&
      event.shiftKey &&
      event.key.toLowerCase() === "e"
    ) {
      event.preventDefault();
      if (editing) {
        showPanel(ui.panel.hidden);
      } else {
        startEditing(false);
      }
      return;
    }

    if (event.key === "Escape" && editing && ui.panel && !ui.panel.hidden) {
      if (!document.querySelector("dialog[open]")) showPanel(false);
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && pendingText.size) flushText();
  });

  window.addEventListener("pagehide", () => {
    if (pendingText.size) flushText();
  });

  /* ----------------------------------------------------------------- Init */

  async function init() {
    initKeys();
    buildUI();
    initTextEditing();

    try {
      state = await loadState();
    } catch (error) {
      console.warn("[portfolio-editor] Could not load saved edits.", error);
      state = emptyState();
    }

    applyState();

    if (isLocalPreview || wantsEditor) {
      ui.fab.hidden = false;
    }

    if (wantsEditor) {
      startEditing(true);
    }
  }

  init().catch((error) => {
    console.error("[portfolio-editor] Editor failed to initialize.", error);
  });
})();
