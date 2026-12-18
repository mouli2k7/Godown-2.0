/* ==========================================================================
   Shared UI Helpers (Navigation shell, prototype strip, toasts, dialogs, IST)
   ========================================================================== */

(function () {
  var ICONS = {
    dashboard:
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect></svg>',
    staff:
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M22 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>',
    "staff-profile":
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>',
    "finger-enrollment":
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4"></path><path d="M14 13.12c0 2.38 0 6.38-1 8.88"></path><path d="M17.29 21.02c.12-.6.43-2.3.5-3.02"></path><path d="M2 12a10 10 0 0 1 18-6"></path><path d="M2 16h.01"></path><path d="M21.8 16c.2-2 .131-5.354 0-6"></path><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2"></path><path d="M8.65 22c.21-.66.45-1.32.57-2"></path><path d="M9 6.8a6 6 0 0 1 9 5.2v2"></path></svg>',
    "attendance-kiosk":
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>',
    attendance:
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>',
    "audit-log":
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>',
    stock:
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 3h5"></path><path d="M12 3v3"></path><rect x="7" y="6.5" width="10" height="14.5" rx="3"></rect></svg>',
    "stock-ledger":
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path><line x1="9" y1="7" x2="16" y2="7"></line><line x1="9" y1="11" x2="16" y2="11"></line></svg>',
    "stock-count":
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 11l3 3L22 4"></path><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>',
    dispatch:
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>',
    "return":
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>',
    trips:
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>',
    "trip-detail":
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>',
    corrections:
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>',
    "daily-report":
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line></svg>',
    "agent-performance":
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>',
    planning:
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>',
    warning:
      '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>',
    fullChipIcon:
      '<svg class="icon-sm" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="9" y="2" width="6" height="2.5" rx="1"></rect><path d="M8 5h8v1.5H8z"></path><rect x="6.5" y="7" width="11" height="14.5" rx="3"></rect></svg>',
    emptyChipIcon:
      '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 3h5"></path><path d="M12 3v3"></path><rect x="7" y="6.5" width="10" height="14.5" rx="3"></rect></svg>',
    disputedChipIcon:
      '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>',
    info:
      '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>',
    menu:
      '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="3" y1="12" x2="21" y2="12"></line><line x1="3" y1="6" x2="21" y2="6"></line><line x1="3" y1="18" x2="21" y2="18"></line></svg>',
    lock:
      '<svg class="icon-lg" viewBox="0 0 24 24" fill="none" stroke="var(--red-700)" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>',
    check:
      '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>',
    cross:
      '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>',
    chevronDown:
      '<svg class="icon-sm sidebar-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>',
    sun:
      '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><line x1="12" y1="2" x2="12" y2="4"></line><line x1="12" y1="20" x2="12" y2="22"></line><line x1="4.93" y1="4.93" x2="6.34" y2="6.34"></line><line x1="17.66" y1="17.66" x2="19.07" y2="19.07"></line><line x1="2" y1="12" x2="4" y2="12"></line><line x1="20" y1="12" x2="22" y2="12"></line><line x1="4.93" y1="19.07" x2="6.34" y2="17.66"></line><line x1="17.66" y1="6.34" x2="19.07" y2="4.93"></line></svg>',
    moon:
      '<svg class="icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>'
  };

  var THEME_STORAGE_KEY = "hpg_theme";

  function getSavedOrPreferredTheme() {
    if (typeof window === "undefined") return "light";
    try {
      var saved = window.localStorage && window.localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "dark" || saved === "light") return saved;
    } catch (e) {}
    try {
      if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
        return "dark";
      }
    } catch (e2) {}
    return "light";
  }

  function refreshThemeToggleButtons(theme) {
    if (typeof document === "undefined") return;
    var isDark = theme === "dark";
    var nextLabel = isDark ? "Light" : "Dark";
    var ariaText = isDark ? "Switch to light mode" : "Switch to dark mode";
    document.querySelectorAll("[data-theme-toggle]").forEach(function (btn) {
      btn.setAttribute("aria-pressed", isDark ? "true" : "false");
      btn.setAttribute("aria-label", ariaText);
      btn.setAttribute("title", ariaText);
      btn.innerHTML =
        (isDark ? ICONS.sun : ICONS.moon) +
        '<span class="theme-toggle-label">' + nextLabel + "</span>";
    });
  }

  function setTheme(theme, options) {
    var next = theme === "dark" ? "dark" : "light";
    var shouldPersist = !options || options.persist !== false;
    if (typeof document !== "undefined" && document.documentElement) {
      document.documentElement.setAttribute("data-theme", next);
    }
    if (shouldPersist && typeof window !== "undefined") {
      try {
        if (window.localStorage) window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch (e) {}
    }
    refreshThemeToggleButtons(next);
    return next;
  }

  function toggleTheme() {
    var current = (typeof document !== "undefined" && document.documentElement.getAttribute("data-theme")) || getSavedOrPreferredTheme();
    return setTheme(current === "dark" ? "light" : "dark", { persist: true });
  }

  function renderThemeToggleHtml(id) {
    var current = getSavedOrPreferredTheme();
    var isDark = current === "dark";
    var nextLabel = isDark ? "Light" : "Dark";
    var ariaText = isDark ? "Switch to light mode" : "Switch to dark mode";
    return (
      '<button type="button"' +
      (id ? ' id="' + escapeHtml(id) + '"' : "") +
      ' class="theme-toggle" data-theme-toggle="1" aria-pressed="' + (isDark ? "true" : "false") +
      '" aria-label="' + ariaText + '" title="' + ariaText + '">' +
      (isDark ? ICONS.sun : ICONS.moon) +
      '<span class="theme-toggle-label">' + nextLabel + "</span>" +
      "</button>"
    );
  }

  function mountThemeToggle(container, options) {
    if (!container) return null;
    var existing = container.querySelector("[data-theme-toggle]");
    if (!existing) {
      var temp = document.createElement("div");
      temp.innerHTML = renderThemeToggleHtml((options && options.id) || "hpg-theme-toggle");
      existing = temp.firstChild;
      if (options && options.prepend && container.firstChild) {
        container.insertBefore(existing, container.firstChild);
      } else {
        container.appendChild(existing);
      }
    }
    if (!existing.dataset.themeBound) {
      existing.dataset.themeBound = "1";
      existing.addEventListener("click", function () {
        toggleTheme();
      });
    }
    refreshThemeToggleButtons(getSavedOrPreferredTheme());
    return existing;
  }

  // Apply initial theme immediately when ui.js evaluates
  setTheme(getSavedOrPreferredTheme(), { persist: false });
  if (typeof window !== "undefined") {
    window.addEventListener("storage", function (ev) {
      if (ev && ev.key === THEME_STORAGE_KEY && (ev.newValue === "dark" || ev.newValue === "light")) {
        setTheme(ev.newValue, { persist: false });
      }
    });
  }

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatIstTimestamp(isoString) {
    if (!isoString) return "—";
    var date = new Date(isoString);
    if (isNaN(date.getTime())) return String(isoString);
    try {
      return new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true
      }).format(date).replace(/\b(am|pm)\b/gi, function (m) { return m.toUpperCase(); }) + " IST";
    } catch (err) {
      return String(isoString);
    }
  }

  function getTodayIstDateKey() {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).format(new Date());
    } catch (err) {
      return new Date().toISOString().slice(0, 10);
    }
  }

  var midnightWatcherStarted = false;
  function startIstMidnightWatcher() {
    if (midnightWatcherStarted || typeof window === "undefined") return;
    midnightWatcherStarted = true;
    var loadedIstDate = getTodayIstDateKey();
    var notifiedPending = false;
    window.setInterval(function () {
      var nowIstDate = getTodayIstDateKey();
      if (nowIstDate === loadedIstDate) return;
      var activeEl = document.activeElement;
      var tag = activeEl && activeEl.tagName ? activeEl.tagName.toUpperCase() : "";
      var editingForm = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (editingForm) {
        if (!notifiedPending) {
          notifiedPending = true;
          showToast("Past 12:00 AM IST — finish your entry to roll over to " + nowIstDate + ".", false);
        }
        return;
      }
      window.location.reload();
    }, 15000);
  }

  function formatTodayIst() {
    try {
      return new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric"
      }).format(new Date());
    } catch (err) {
      return "Today (IST)";
    }
  }

  function formatIstTime(isoString) {
    if (!isoString) return "—";
    var date = new Date(isoString);
    if (isNaN(date.getTime())) return "—";
    try {
      return new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true
      }).format(date).replace(/\b(am|pm)\b/gi, function (m) { return m.toUpperCase(); }) + " IST";
    } catch (err) {
      return String(isoString);
    }
  }

  function formatDuration(minutes) {
    if (minutes === null || minutes === undefined || isNaN(minutes)) return "—";
    var mins = Math.max(0, Math.round(Number(minutes)));
    var hrs = Math.floor(mins / 60);
    var rem = mins % 60;
    return hrs + "h " + String(rem).padStart(2, "0") + "m";
  }

  function ensureToastRegion() {
    var region = document.getElementById("hpg-toast-region");
    if (!region) {
      region = document.createElement("div");
      region.id = "hpg-toast-region";
      region.className = "toast-region";
      region.setAttribute("aria-live", "polite");
      document.body.appendChild(region);
    }
    return region;
  }

  function showToast(message, isError) {
    var region = ensureToastRegion();
    var toast = document.createElement("div");
    toast.className = isError ? "toast toast-error" : "toast";
    toast.setAttribute("role", "status");

    var text = document.createElement("span");
    text.textContent = message;

    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "btn btn-quiet";
    closeBtn.textContent = "Dismiss";
    closeBtn.addEventListener("click", function () {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    });

    toast.appendChild(text);
    toast.appendChild(closeBtn);
    region.appendChild(toast);

    if (!isError) {
      window.setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 5000);
    }
  }

  function showConfirmDialog(options) {
    var backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";

    var dialog = document.createElement("div");
    dialog.className = "dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "hpg-dialog-title");

    var confirmClass = options.isDanger ? "btn btn-danger-confirm" : "btn btn-primary";

    dialog.innerHTML =
      '<h2 id="hpg-dialog-title" class="type-subheading">' + escapeHtml(options.title) + "</h2>" +
      '<p class="type-table muted" style="margin-top: var(--space-2);">' + escapeHtml(options.message) + "</p>" +
      '<div class="dialog-actions">' +
      '<button type="button" class="btn btn-secondary" data-dialog-cancel>' + escapeHtml(options.cancelLabel || "Cancel") + "</button>" +
      '<button type="button" class="' + confirmClass + '" data-dialog-confirm>' + escapeHtml(options.confirmLabel || "Confirm") + "</button>" +
      "</div>";

    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);

    var cancelBtn = dialog.querySelector("[data-dialog-cancel]");
    var confirmBtn = dialog.querySelector("[data-dialog-confirm]");
    cancelBtn.focus();

    function close() {
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    }

    cancelBtn.addEventListener("click", close);
    backdrop.addEventListener("click", function (event) {
      if (event.target === backdrop) close();
    });
    confirmBtn.addEventListener("click", function () {
      close();
      if (typeof options.onConfirm === "function") options.onConfirm();
    });
  }

  function renderPrototypeStrip(isAdmin, onReset) {
    var root = document.getElementById("app-proto-strip");
    if (!root) return;

    if (window.HPG_API.isServerMode()) {
      root.innerHTML = "";
      return;
    }

    var resetMarkup = isAdmin
      ? '<button type="button" id="hpg-reset-data-btn" class="btn btn-quiet">Reset sample data</button>'
      : "";

    root.innerHTML =
      '<div class="proto-strip proto-only" role="region" aria-label="Prototype notice">' +
      '<div class="proto-strip-inner">' +
      '<div class="proto-strip-msg">' +
      ICONS.info +
      "<span>Prototype. Data is sample data saved in this browser, and fingerprint scans are simulated.</span>" +
      "</div>" +
      '<div class="cluster">' +
      resetMarkup +
      '<a class="btn btn-quiet" href="../index.html">Phase launcher</a>' +
      "</div>" +
      "</div>" +
      "</div>";

    if (isAdmin) {
      var resetBtn = document.getElementById("hpg-reset-data-btn");
      if (resetBtn) {
        resetBtn.addEventListener("click", function () {
          showConfirmDialog({
            title: "Reset sample data?",
            message: "This restores the starting sample staff accounts and audit log in this browser.",
            cancelLabel: "Keep current data",
            confirmLabel: "Reset sample data",
            isDanger: false,
            onConfirm: function () {
              window.HPG_API.resetSampleData().then(function () {
                showToast("Sample data restored.", false);
                if (typeof onReset === "function") {
                  onReset();
                } else {
                  window.location.reload();
                }
              });
            }
          });
        });
      }
    }
  }

  function renderBottomTabs(roleKey, pageKey) {
    var existing = document.getElementById("app-bottom-tabs");
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
    var tabs = null;
    if (roleKey === "godown" || roleKey === "godown_manager") {
      tabs = [
        { pageKey: "dispatch", label: "Dispatch", href: "dispatch.html" },
        { pageKey: "return", label: "Return", href: "return.html" },
        { pageKey: "trips", label: "Trips", href: "trips.html" },
        { pageKey: "stock", label: "Stock", href: "stock.html" }
      ];
    } else if (roleKey === "delivery") {
      tabs = [
        { pageKey: "trips", label: "My trips", href: "trips.html" },
        { pageKey: "attendance", label: "Attendance", href: "attendance.html" },
        { pageKey: "staff-profile", label: "Profile", href: "staff-profile.html" },
        { pageKey: "dashboard", label: "Overview", href: "dashboard.html" }
      ];
    }
    if (!tabs) return;
    var nav = document.createElement("nav");
    nav.id = "app-bottom-tabs";
    nav.className = "bottom-tabs";
    nav.setAttribute("aria-label", "Quick navigation");
    nav.innerHTML = tabs
      .map(function (t) {
        var active = t.pageKey === pageKey || (pageKey === "trip-detail" && t.pageKey === "trips");
        return (
          '<a class="bottom-tab' + (active ? " is-active" : "") + '" href="' + escapeHtml(t.href) + '">' +
          (ICONS[t.pageKey] || "") +
          "<span>" + escapeHtml(t.label) + "</span>" +
          "</a>"
        );
      })
      .join("");
    document.body.appendChild(nav);
  }

  function renderFooter() {
    var root = document.getElementById("app-footer");
    if (!root) return;
    var dealership = window.HPG_API.getDealership();
    root.innerHTML =
      '<footer class="site-footer">' +
      '<div class="site-footer-inner">' +
      "Internal operations system for " +
      escapeHtml(dealership.name) +
      ", HP Gas dealer, " +
      escapeHtml(dealership.city) +
      ". Not an official HPCL application." +
      "</div>" +
      "</footer>";
  }

  function renderNoAccess(container, pageTitle, context) {
    var roleLabel = window.HPG_AUTH.getRoleLabel(context.effectiveRole);
    container.innerHTML =
      '<div class="page-header">' +
      "<div>" +
      "<h1>" + escapeHtml(pageTitle) + "</h1>" +
      '<p class="page-subtitle">Restricted page</p>' +
      "</div>" +
      "</div>" +
      '<div class="panel no-access-panel stack-4" role="region" aria-label="Access denied">' +
      '<div class="cluster">' +
      ICONS.lock +
      "<div>" +
      '<h2 class="type-section">No access</h2>' +
      '<p class="type-table muted" style="margin-top: var(--space-1);">Signed in role: ' + escapeHtml(roleLabel) + "</p>" +
      "</div>" +
      "</div>" +
      "<p>You do not have permission to open this page under the " +
      escapeHtml(roleLabel) +
      " role.</p>" +
      '<div class="cluster">' +
      '<a class="btn btn-primary" href="dashboard.html">Go to daily overview</a>' +
      '<a class="btn btn-secondary" href="login.html">Switch account on login page</a>' +
      "</div>" +
      "</div>";
  }

  function renderSignedOut(container, pageTitle) {
    container.innerHTML =
      '<div class="page-header">' +
      "<div>" +
      "<h1>" + escapeHtml(pageTitle) + "</h1>" +
      '<p class="page-subtitle">Sign in required</p>' +
      "</div>" +
      "</div>" +
      '<div class="panel no-access-panel stack-4">' +
      "<h2>You are signed out</h2>" +
      "<p>Sign in with a dealership account to view operational pages.</p>" +
      '<div class="cluster">' +
      '<a class="btn btn-primary" href="login.html">Go to sign in</a>' +
      "</div>" +
      "</div>";
  }

  function initShell(options) {
    var pageKey = options.pageKey;
    var pageTitle = options.pageTitle || "Operations";
    var serverMode = window.HPG_API.isServerMode();

    var portalSetup = Promise.resolve();
    try {
      var curUrl = new URL(window.location.href);
      var openPortalTarget = curUrl.searchParams.get("openPortal");
      if (openPortalTarget) {
        curUrl.searchParams.delete("openPortal");
        if (window.history && window.history.replaceState) {
          window.history.replaceState({}, document.title, curUrl.pathname + curUrl.search + curUrl.hash);
        }
        portalSetup = window.HPG_API.impersonateUser(openPortalTarget, { tabScoped: true });
      }
    } catch (err) {
      portalSetup = Promise.resolve();
    }

    return portalSetup.then(function () { return window.HPG_AUTH.getActiveContext(); }).then(function (context) {
      var dealership = window.HPG_API.getDealership();
      var isAdmin = context.isSignedIn && context.effectiveRole === "admin";

      renderPrototypeStrip(isAdmin, function () {
        window.location.reload();
      });

      var brandRoot = document.getElementById("app-brand-rule");
      if (brandRoot) {
        brandRoot.innerHTML =
          '<div class="brand-rule" aria-hidden="true">' +
          '<div class="brand-rule-blue"></div>' +
          '<div class="brand-rule-red"></div>' +
          "</div>";
      }

      var topbarRoot = document.getElementById("app-topbar");
      if (topbarRoot) {
        var roleSwitcherMarkup = "";
        if (!serverMode) {
          var roleOptions = ["admin", "office", "godown", "godown_manager", "delivery", "driver"]
            .map(function (key) {
              var selected = context.effectiveRole === key ? " selected" : "";
              return (
                '<option value="' +
                key +
                '"' +
                selected +
                ">" +
                escapeHtml(window.HPG_AUTH.getRoleLabel(key)) +
                "</option>"
              );
            })
            .join("");

          roleSwitcherMarkup =
            '<div class="cluster proto-only" style="padding: 4px 10px;">' +
            '<label class="type-caption" for="hpg-role-switcher" style="color: var(--blue-700); font-weight: 600;">Viewing as</label>' +
            '<select id="hpg-role-switcher" class="field-control field-control-compact">' +
            roleOptions +
            "</select>" +
            "</div>";
        }

        var userSummary = context.isSignedIn
          ? '<span class="type-table"><strong>' +
            escapeHtml(context.effectiveUser.initials) +
            "</strong> (" +
            escapeHtml(context.effectiveUser.name) +
            ")</span>" +
            '<button type="button" id="hpg-signout-btn" class="btn btn-quiet">Sign out</button>'
          : '<a class="btn btn-secondary" href="login.html">Sign in</a>';

        var menuButton = context.isSignedIn
          ? '<button type="button" id="hpg-mobile-menu-btn" class="mobile-menu-btn" aria-label="Open navigation menu" aria-expanded="false">' +
            ICONS.menu +
            "</button>"
          : "";

        var portalBanner =
          context.isSignedIn && context.effectiveUser && context.effectiveUser.impersonatedBy
            ? '<div style="background: var(--amber-50); border-bottom: 1px solid var(--amber-300); padding: var(--space-2) var(--space-4);">' +
              '<div style="display:flex;align-items:center;justify-content:space-between;gap:var(--space-3);flex-wrap:wrap;font-size:0.875rem;color:var(--ink);">' +
              '<span><strong>Staff portal view:</strong> Operating as <strong>' +
              escapeHtml(context.effectiveUser.name) +
              "</strong> (" +
              escapeHtml(window.HPG_AUTH.getRoleLabel(context.effectiveRole)) +
              " · " +
              escapeHtml(context.effectiveUser.employeeCode || context.effectiveUser.id) +
              ") · Signed in as Admin " +
              escapeHtml(context.effectiveUser.impersonatedBy.name || "") +
              "</span>" +
              '<button type="button" id="hpg-exit-portal-btn" class="btn btn-secondary" style="min-height:36px;padding:0 12px;font-size:0.875rem;">Return to Admin portal</button>' +
              "</div>" +
              "</div>"
            : "";

        var assetVersionSuffix =
          typeof window !== "undefined" && window.__HPG_ASSET_V__
            ? "?v=" + encodeURIComponent(window.__HPG_ASSET_V__)
            : "";

        topbarRoot.innerHTML =
          '<header class="topbar">' +
          '<div class="topbar-inner">' +
          '<div class="topbar-brand">' +
          menuButton +
          '<a class="dealership-name" href="dashboard.html">' +
          '<img class="dealership-logo" src="../assets/img/hp-gas-logo.png' +
          assetVersionSuffix +
          '" alt="HP Gas logo" width="43" height="58" decoding="async">' +
          "<span>" +
          escapeHtml(dealership.name) +
          "</span>" +
          "</a>" +
          "</div>" +
          '<div class="topbar-actions">' +
          renderThemeToggleHtml("hpg-theme-toggle") +
          roleSwitcherMarkup +
          userSummary +
          "</div>" +
          "</div>" +
          "</header>" +
          portalBanner;

        var themeBtn = document.getElementById("hpg-theme-toggle");
        if (themeBtn && !themeBtn.dataset.themeBound) {
          themeBtn.dataset.themeBound = "1";
          themeBtn.addEventListener("click", function () {
            toggleTheme();
          });
        }

        var exitPortalBtn = document.getElementById("hpg-exit-portal-btn");
        if (exitPortalBtn) {
          exitPortalBtn.addEventListener("click", function () {
            window.HPG_API.stopImpersonating().then(function (res) {
              if (!res.ok) {
                showToast(res.error || "Could not return to Admin portal.", true);
                return;
              }
              window.location.href = "staff.html";
            });
          });
        }

        var switcher = document.getElementById("hpg-role-switcher");
        if (switcher) {
          switcher.addEventListener("change", function () {
            window.HPG_AUTH.switchRolePreview(switcher.value).then(function () {
              window.location.reload();
            });
          });
        }

        var signOutBtn = document.getElementById("hpg-signout-btn");
        if (signOutBtn) {
          signOutBtn.addEventListener("click", function () {
            window.HPG_AUTH.signOut().then(function () {
              window.location.href = "login.html";
            });
          });
        }
      }

      var sidebarRoot = document.getElementById("app-sidebar");
      var backdropRoot = document.getElementById("app-sidebar-backdrop");
      if (sidebarRoot) {
        if (!context.isSignedIn) {
          sidebarRoot.classList.add("is-hidden");
        } else {
          var groups = typeof window.HPG_AUTH.getMenuGroupsForRole === "function"
            ? window.HPG_AUTH.getMenuGroupsForRole(context.effectiveRole)
            : [];

          var navHtml = groups
            .map(function (grp) {
              var sectionClass = grp.separate ? " sidebar-group-separate" : "";
              if (grp.items.length === 1) {
                var single = grp.items[0];
                var activeClass = single.pageKey === pageKey ? " is-active" : "";
                var ariaCurrent = single.pageKey === pageKey ? ' aria-current="page"' : "";
                return (
                  '<li class="sidebar-group' + sectionClass + '">' +
                  '<a class="sidebar-link' + activeClass + '" href="' + escapeHtml(single.href) + '"' + ariaCurrent + ' title="' + escapeHtml(single.label) + '">' +
                  (ICONS[single.pageKey] || ICONS[grp.icon] || "") +
                  '<span class="sidebar-label">' + escapeHtml(single.label) + "</span>" +
                  "</a></li>"
                );
              }

              var hasActive = grp.items.some(function (it) {
                return it.pageKey === pageKey || (pageKey === "trip-detail" && it.pageKey === "trips");
              });
              var subLinks = grp.items
                .map(function (item) {
                  var isItemActive = item.pageKey === pageKey || (pageKey === "trip-detail" && item.pageKey === "trips");
                  var subActiveClass = isItemActive ? " is-active" : "";
                  var subAria = isItemActive ? ' aria-current="page"' : "";
                  return (
                    '<li><a class="sidebar-sublink' + subActiveClass + '" href="' + escapeHtml(item.href) + '"' + subAria + ' title="' + escapeHtml(item.label) + '">' +
                    (ICONS[item.pageKey] || "") +
                    '<span class="sidebar-label">' + escapeHtml(item.label) + "</span>" +
                    "</a></li>"
                  );
                })
                .join("");

              return (
                '<li class="sidebar-group' + sectionClass + (hasActive ? " is-open" : "") + '" data-sidebar-group="' + escapeHtml(grp.key) + '">' +
                '<button type="button" class="sidebar-group-btn' + (hasActive ? " is-group-active" : "") + '" aria-expanded="' + (hasActive ? "true" : "false") + '" title="' + escapeHtml(grp.label) + '">' +
                '<span class="sidebar-group-title">' +
                (ICONS[grp.icon] || "") +
                '<span class="sidebar-label">' + escapeHtml(grp.label) + "</span>" +
                "</span>" +
                ICONS.chevronDown +
                "</button>" +
                '<ul class="sidebar-subnav' + (hasActive ? "" : " is-hidden") + '">' +
                subLinks +
                "</ul>" +
                "</li>"
              );
            })
            .join("");

          sidebarRoot.innerHTML =
            '<nav aria-label="Main navigation">' +
            '<ul class="sidebar-nav">' +
            navHtml +
            "</ul>" +
            "</nav>";

          sidebarRoot.querySelectorAll(".sidebar-group-btn").forEach(function (groupBtn) {
            groupBtn.addEventListener("click", function () {
              var parentLi = groupBtn.closest("[data-sidebar-group]");
              var subList = parentLi ? parentLi.querySelector(".sidebar-subnav") : null;
              if (!parentLi || !subList) return;
              var willOpen = subList.classList.contains("is-hidden");
              if (willOpen) {
                parentLi.classList.add("is-open");
                subList.classList.remove("is-hidden");
                groupBtn.setAttribute("aria-expanded", "true");
              } else {
                parentLi.classList.remove("is-open");
                subList.classList.add("is-hidden");
                groupBtn.setAttribute("aria-expanded", "false");
              }
            });
          });

          var mobileBtn = document.getElementById("hpg-mobile-menu-btn");
          if (mobileBtn) {
            var closeMenu = function () {
              sidebarRoot.classList.remove("is-open");
              if (backdropRoot) backdropRoot.classList.remove("is-open");
              mobileBtn.setAttribute("aria-expanded", "false");
            };

            mobileBtn.addEventListener("click", function () {
              var opening = !sidebarRoot.classList.contains("is-open");
              if (opening) {
                sidebarRoot.classList.add("is-open");
                if (backdropRoot) backdropRoot.classList.add("is-open");
                mobileBtn.setAttribute("aria-expanded", "true");
              } else {
                closeMenu();
              }
            });

            if (backdropRoot) {
              backdropRoot.addEventListener("click", closeMenu);
            }
          }
        }
      }

      renderFooter();
      if (context.isSignedIn) {
        renderBottomTabs(context.effectiveRole, pageKey);
      }

      var pageBody = document.getElementById("app-page-content");
      if (!context.isSignedIn) {
        if (pageBody) renderSignedOut(pageBody, pageTitle);
        return { allowed: false, context: context };
      }

      if (!window.HPG_AUTH.canAccessPage(context.effectiveRole, pageKey)) {
        if (pageBody) renderNoAccess(pageBody, pageTitle, context);
        return { allowed: false, context: context };
      }

      startIstMidnightWatcher();

      return { allowed: true, context: context };
    });
  }

  function renderCylinderChip(category, customLabel) {
    var cfg = {
      full: { cls: "chip chip-full", icon: ICONS.fullChipIcon, label: "Full" },
      empty: { cls: "chip chip-empty", icon: ICONS.emptyChipIcon, label: "Empty" },
      damaged: { cls: "chip chip-damaged", icon: ICONS.warning, label: "Damaged" },
      missing_disputed: { cls: "chip chip-disputed", icon: ICONS.disputedChipIcon, label: "Missing or disputed" },
      at_filling_plant: { cls: "chip chip-empty", icon: ICONS.emptyChipIcon, label: "At filling plant" },
      with_agents: { cls: "chip chip-full", icon: ICONS.fullChipIcon, label: "With agents" }
    }[category] || { cls: "chip chip-empty", icon: ICONS.emptyChipIcon, label: category || "Unknown" };

    return '<span class="' + cfg.cls + '">' + cfg.icon + escapeHtml(customLabel || cfg.label) + "</span>";
  }

  window.HPG_UI = {
    ICONS: ICONS,
    escapeHtml: escapeHtml,
    formatIstTimestamp: formatIstTimestamp,
    formatIstTime: formatIstTime,
    formatTodayIst: formatTodayIst,
    getTodayIstDateKey: getTodayIstDateKey,
    formatDuration: formatDuration,
    renderCylinderChip: renderCylinderChip,
    showToast: showToast,
    showConfirmDialog: showConfirmDialog,
    renderPrototypeStrip: renderPrototypeStrip,
    renderFooter: renderFooter,
    getTheme: getSavedOrPreferredTheme,
    setTheme: setTheme,
    toggleTheme: toggleTheme,
    mountThemeToggle: mountThemeToggle,
    initShell: initShell
  };
})();
