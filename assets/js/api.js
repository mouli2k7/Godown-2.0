/* ==========================================================================
   Data Gateway (assets/js/api.js)
   Talks to the Express/PostgreSQL backend when served over http(s)://
   and falls back to localStorage sample data when opened as file://.
   ========================================================================== */

(function () {
  var KEYS = {
    employees: "hpg_employees",
    auditLog: "hpg_audit_log",
    session: "hpg_session",
    roleOverride: "hpg_role_override"
  };

  var memoryStore = {};

  function isServerMode() {
    if (typeof window === "undefined" || !window.location) {
      return false;
    }
    return window.location.protocol === "http:" || window.location.protocol === "https:";
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function readStorage(key) {
    try {
      var raw = window.localStorage.getItem(key);
      if (raw === null) {
        return undefined;
      }
      return JSON.parse(raw);
    } catch (err) {
      return Object.prototype.hasOwnProperty.call(memoryStore, key)
        ? clone(memoryStore[key])
        : undefined;
    }
  }

  function writeStorage(key, value) {
    var copy = clone(value);
    memoryStore[key] = copy;
    try {
      window.localStorage.setItem(key, JSON.stringify(copy));
    } catch (err) {
      // Fallback to in-memory store when storage is unavailable.
    }
  }

  function removeStorage(key) {
    delete memoryStore[key];
    try {
      window.localStorage.removeItem(key);
    } catch (err) {
      // Ignore storage removal errors in restricted environments.
    }
  }

  function ensureSeeded() {
    var seed = window.HPG_SEED || { employees: [], auditLog: [], dealership: {} };
    if (readStorage(KEYS.employees) === undefined) {
      writeStorage(KEYS.employees, seed.employees || []);
    }
    if (readStorage(KEYS.auditLog) === undefined) {
      writeStorage(KEYS.auditLog, seed.auditLog || []);
    }
  }

  function makeInitials(name) {
    var parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return "ST";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function nextEmployeeId(list) {
    var maxNum = 0;
    list.forEach(function (emp) {
      var match = /^EMP-(\d+)$/.exec(emp.id || "");
      if (match) {
        var n = parseInt(match[1], 10);
        if (n > maxNum) maxNum = n;
      }
    });
    return "EMP-" + String(maxNum + 1).padStart(3, "0");
  }

  function nextAuditId(list) {
    var maxNum = 0;
    list.forEach(function (entry) {
      var match = /^AUD-(\d+)$/.exec(entry.id || "");
      if (match) {
        var n = parseInt(match[1], 10);
        if (n > maxNum) maxNum = n;
      }
    });
    return "AUD-" + String(maxNum + 1).padStart(4, "0");
  }

  function nowIsoIst() {
    var now = new Date();
    var utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
    var istDate = new Date(utcMs + 330 * 60000);
    var pad = function (n) { return String(n).padStart(2, "0"); };
    return (
      istDate.getFullYear() + "-" +
      pad(istDate.getMonth() + 1) + "-" +
      pad(istDate.getDate()) + "T" +
      pad(istDate.getHours()) + ":" +
      pad(istDate.getMinutes()) + ":" +
      pad(istDate.getSeconds()) + "+05:30"
    );
  }

  var ROLE_LABELS = {
    admin: "Admin",
    office: "Office staff",
    godown: "Godown staff",
    delivery: "Delivery staff",
    driver: "Driver"
  };

  function roleLabel(role) {
    return ROLE_LABELS[role] || role;
  }

  function appendAuditEntry(entry) {
    ensureSeeded();
    var logs = readStorage(KEYS.auditLog) || [];
    var record = {
      id: nextAuditId(logs),
      timestamp: entry.timestamp || nowIsoIst(),
      actorId: entry.actorId || "EMP-001",
      actorName: entry.actorName || "Administrator",
      actorRole: entry.actorRole || "admin",
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      oldValue: entry.oldValue || "None",
      newValue: entry.newValue || "None",
      summary: entry.summary || ""
    };
    logs.unshift(record);
    writeStorage(KEYS.auditLog, logs);
    return clone(record);
  }

  function apiFetch(url, options) {
    var opts = Object.assign({ credentials: "same-origin" }, options || {});
    opts.headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    return window.fetch(url, opts).then(function (response) {
      return response.json().catch(function () {
        return {};
      }).then(function (data) {
        return { status: response.status, ok: response.ok, data: data };
      });
    });
  }

  window.HPG_API = {
    isServerMode: isServerMode,

    getDealership: function () {
      var seed = window.HPG_SEED || {};
      return clone(seed.dealership || {
        name: "[Dealership name]",
        city: "Rajahmundry",
        timezone: "Asia/Kolkata"
      });
    },

    getCurrentUser: function () {
      if (isServerMode()) {
        return apiFetch("/api/auth/me", { method: "GET" }).then(function (res) {
          if (!res.ok) return null;
          return res.data.user || null;
        });
      }
      var session = readStorage(KEYS.session);
      if (session && session.signedOut) {
        return Promise.resolve(null);
      }
      var targetId = (session && session.employeeId) || "EMP-001";
      return this.getEmployeeById(targetId).then(function (emp) {
        return emp && emp.active ? emp : null;
      });
    },

    login: function (identifier, password) {
      if (isServerMode()) {
        return apiFetch("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ username: identifier, password: password })
        }).then(function (res) {
          if (!res.ok) {
            return { ok: false, status: res.status, error: res.data.error || "Sign in failed." };
          }
          return { ok: true, employee: res.data.user };
        });
      }

      var cleanId = String(identifier || "").trim().toLowerCase();
      var cleanPin = String(password || "").trim();
      if (!cleanId) return Promise.resolve({ ok: false, error: "Enter your username, employee ID, or phone number." });
      if (!cleanPin) return Promise.resolve({ ok: false, error: "Enter your passcode." });

      ensureSeeded();
      var list = readStorage(KEYS.employees) || [];
      var found = null;
      for (var i = 0; i < list.length; i++) {
        var emp = list[i];
        if (
          emp.id.toLowerCase() === cleanId ||
          (emp.username && emp.username.toLowerCase() === cleanId) ||
          (emp.phone && emp.phone.toLowerCase() === cleanId)
        ) {
          found = emp;
          break;
        }
      }
      if (!found) return Promise.resolve({ ok: false, error: "No staff account matches that username or ID." });
      if (!found.active) return Promise.resolve({ ok: false, error: "This account is inactive. Ask the administrator to reactivate it." });
      if ((found.passcode || "1234") !== cleanPin) {
        return Promise.resolve({ ok: false, error: "Passcode is incorrect. Sample accounts use 1234." });
      }
      removeStorage(KEYS.roleOverride);
      writeStorage(KEYS.session, { employeeId: found.id, signedOut: false });
      return Promise.resolve({ ok: true, employee: clone(found) });
    },

    logout: function () {
      if (isServerMode()) {
        return apiFetch("/api/auth/logout", { method: "POST" }).then(function () {
          return true;
        });
      }
      removeStorage(KEYS.roleOverride);
      writeStorage(KEYS.session, { employeeId: null, signedOut: true });
      return Promise.resolve(true);
    },

    getDashboardSummary: function () {
      if (isServerMode()) {
        return apiFetch("/api/dashboard", { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error };
          return { ok: true, summary: res.data };
        });
      }

      ensureSeeded();
      var employees = readStorage(KEYS.employees) || [];
      var logs = readStorage(KEYS.auditLog) || [];
      var activeCount = employees.filter(function (e) { return e.active; }).length;
      return Promise.resolve({
        ok: true,
        summary: {
          stats: {
            activeStaffCount: activeCount,
            inactiveStaffCount: employees.length - activeCount,
            auditEntryCount: logs.length,
            definedRolesCount: 5
          }
        }
      });
    },

    getEmployees: function () {
      if (isServerMode()) {
        return apiFetch("/api/users", { method: "GET" }).then(function (res) {
          if (!res.ok) return [];
          return res.data.employees || [];
        });
      }
      ensureSeeded();
      return Promise.resolve(clone(readStorage(KEYS.employees) || []));
    },

    getEmployeeById: function (id) {
      return this.getEmployees().then(function (list) {
        for (var i = 0; i < list.length; i++) {
          if (list[i].id === id || list[i].employeeCode === id) {
            return list[i];
          }
        }
        return null;
      });
    },

    createEmployee: function (input, actor) {
      if (isServerMode()) {
        return apiFetch("/api/users", {
          method: "POST",
          body: JSON.stringify(input)
        }).then(function (res) {
          if (!res.ok) return { ok: false, error: res.data.error || "Could not create staff account." };
          return { ok: true, employee: res.data.employee };
        });
      }

      ensureSeeded();
      var list = readStorage(KEYS.employees) || [];
      var cleanName = String(input.name || "").trim();
      var cleanUsername = String(input.username || "").trim().toLowerCase();
      var cleanPhone = String(input.phone || "").trim();
      var role = input.role;
      var active = input.active !== false;

      if (!cleanName) return Promise.resolve({ ok: false, error: "Enter the employee full name." });
      if (!cleanUsername || cleanUsername.length < 3 || /\s/.test(cleanUsername)) {
        return Promise.resolve({ ok: false, error: "Enter a username (at least 3 characters, no spaces)." });
      }
      if (!ROLE_LABELS[role]) return Promise.resolve({ ok: false, error: "Select a valid role." });

      for (var i = 0; i < list.length; i++) {
        if ((list[i].username || "").toLowerCase() === cleanUsername) {
          return Promise.resolve({ ok: false, error: "That username is already in use." });
        }
      }

      var newId = nextEmployeeId(list);
      var employee = {
        id: newId,
        employeeCode: newId,
        name: cleanName,
        username: cleanUsername,
        initials: makeInitials(cleanName),
        role: role,
        phone: cleanPhone,
        passcode: input.password || "1234",
        active: active,
        createdAt: nowIsoIst()
      };

      list.push(employee);
      writeStorage(KEYS.employees, list);

      appendAuditEntry({
        actorId: actor && actor.id,
        actorName: actor && actor.name,
        actorRole: actor && actor.role,
        action: "staff_created",
        targetType: "employee",
        targetId: employee.id,
        oldValue: "None",
        newValue: employee.name + " (" + employee.username + ", " + roleLabel(employee.role) + ")",
        summary: "Added staff account " + employee.id + " for " + employee.name + "."
      });

      return Promise.resolve({ ok: true, employee: clone(employee) });
    },

    updateEmployee: function (id, input, actor) {
      if (isServerMode()) {
        return apiFetch("/api/users/" + encodeURIComponent(id), {
          method: "PUT",
          body: JSON.stringify(input)
        }).then(function (res) {
          if (!res.ok) return { ok: false, error: res.data.error || "Could not update staff account." };
          return { ok: true, employee: res.data.employee };
        });
      }

      ensureSeeded();
      var list = readStorage(KEYS.employees) || [];
      var idx = -1;
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === id) {
          idx = i;
          break;
        }
      }
      if (idx === -1) return Promise.resolve({ ok: false, error: "Staff record was not found." });

      var current = list[idx];
      var nextName = String(input.name !== undefined ? input.name : current.name).trim();
      var nextUsername = String(input.username !== undefined ? input.username : current.username).trim().toLowerCase();
      var nextPhone = String(input.phone !== undefined ? input.phone : (current.phone || "")).trim();
      var nextRole = input.role || current.role;
      var nextActive = typeof input.active === "boolean" ? input.active : current.active;

      if (!nextName) return Promise.resolve({ ok: false, error: "Enter the employee full name." });
      if (!nextUsername || nextUsername.length < 3 || /\s/.test(nextUsername)) {
        return Promise.resolve({ ok: false, error: "Enter a username (at least 3 characters, no spaces)." });
      }
      if (!ROLE_LABELS[nextRole]) return Promise.resolve({ ok: false, error: "Select a valid role." });

      var oldChanges = [];
      var newChanges = [];
      var action = "staff_updated";

      if (current.name !== nextName) {
        oldChanges.push("Name: " + current.name);
        newChanges.push("Name: " + nextName);
      }
      if ((current.username || "") !== nextUsername) {
        oldChanges.push("Username: " + (current.username || "None"));
        newChanges.push("Username: " + nextUsername);
      }
      if (current.role !== nextRole) {
        oldChanges.push("Role: " + roleLabel(current.role));
        newChanges.push("Role: " + roleLabel(nextRole));
        action = "role_changed";
      }
      if ((current.phone || "") !== nextPhone) {
        oldChanges.push("Phone: " + (current.phone || "None"));
        newChanges.push("Phone: " + (nextPhone || "None"));
      }
      if (current.active !== nextActive) {
        oldChanges.push("Status: " + (current.active ? "Active" : "Inactive"));
        newChanges.push("Status: " + (nextActive ? "Active" : "Inactive"));
        if (oldChanges.length === 1) {
          action = nextActive ? "staff_reactivated" : "staff_deactivated";
        }
      }

      var updated = {
        id: current.id,
        employeeCode: current.employeeCode || current.id,
        name: nextName,
        username: nextUsername,
        initials: makeInitials(nextName),
        role: nextRole,
        phone: nextPhone,
        passcode: input.password || current.passcode || "1234",
        active: nextActive,
        createdAt: current.createdAt
      };

      list[idx] = updated;
      writeStorage(KEYS.employees, list);

      if (oldChanges.length > 0) {
        appendAuditEntry({
          actorId: actor && actor.id,
          actorName: actor && actor.name,
          actorRole: actor && actor.role,
          action: action,
          targetType: "employee",
          targetId: updated.id,
          oldValue: oldChanges.join("; "),
          newValue: newChanges.join("; "),
          summary: "Updated " + updated.name + " (" + updated.id + ")."
        });
      }

      return Promise.resolve({ ok: true, employee: clone(updated) });
    },

    getAuditLog: function () {
      if (isServerMode()) {
        return apiFetch("/api/audit-log", { method: "GET" }).then(function (res) {
          if (!res.ok) return [];
          return res.data.entries || [];
        });
      }
      ensureSeeded();
      return Promise.resolve(clone(readStorage(KEYS.auditLog) || []));
    },

    getSession: function () {
      var session = readStorage(KEYS.session);
      return session === undefined ? null : clone(session);
    },

    setSession: function (session) {
      if (!session) {
        removeStorage(KEYS.session);
        return;
      }
      writeStorage(KEYS.session, session);
    },

    getRoleOverride: function () {
      if (isServerMode()) return null;
      return readStorage(KEYS.roleOverride) || null;
    },

    setRoleOverride: function (role) {
      if (isServerMode()) return;
      if (!role) {
        removeStorage(KEYS.roleOverride);
        return;
      }
      writeStorage(KEYS.roleOverride, role);
    },

    resetSampleData: function () {
      if (isServerMode()) return Promise.resolve(false);
      var seed = window.HPG_SEED || { employees: [], auditLog: [] };
      writeStorage(KEYS.employees, seed.employees || []);
      writeStorage(KEYS.auditLog, seed.auditLog || []);
      removeStorage(KEYS.roleOverride);
      writeStorage(KEYS.session, { employeeId: "EMP-001", signedOut: false });
      return Promise.resolve(true);
    }
  };
})();
