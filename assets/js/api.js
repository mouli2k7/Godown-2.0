/* ==========================================================================
   Data Gateway (assets/js/api.js)
   Talks to the Express/PostgreSQL backend when served over http(s)://
   and falls back to localStorage sample data when opened as file://.
   ========================================================================== */

(function () {
  var KEYS = {
    employees: "hpg_employees",
    auditLog: "hpg_audit_log",
    fingers: "hpg_fingers",
    attendance: "hpg_attendance",
    stockLedger: "hpg_stock_ledger",
    physicalCounts: "hpg_physical_counts",
    trips: "hpg_trips",
    corrections: "hpg_corrections",
    tripRevisions: "hpg_trip_revisions",
    session: "hpg_session",
    roleOverride: "hpg_role_override"
  };

  var FINGER_POSITIONS = ["thumb", "index", "middle"];
  var REPEAT_WINDOW_MS = 60 * 1000;
  var memoryStore = {};

  function isServerMode() {
    if (typeof window === "undefined" || !window.location) return false;
    return window.location.protocol === "http:" || window.location.protocol === "https:";
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function readStorage(key) {
    try {
      var raw = window.localStorage.getItem(key);
      if (raw === null) return undefined;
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
      // Ignore storage removal errors.
    }
  }

  function ensureSeeded() {
    var seed = window.HPG_SEED || { employees: [], auditLog: [], fingers: {}, attendance: [], stockLedger: [], physicalCounts: [], trips: [], correctionRequests: [], tripRevisions: [], dealership: {} };
    if (readStorage(KEYS.employees) === undefined) writeStorage(KEYS.employees, seed.employees || []);
    if (readStorage(KEYS.auditLog) === undefined) writeStorage(KEYS.auditLog, seed.auditLog || []);
    if (readStorage(KEYS.fingers) === undefined) writeStorage(KEYS.fingers, seed.fingers || {});
    if (readStorage(KEYS.attendance) === undefined) writeStorage(KEYS.attendance, seed.attendance || []);
    if (readStorage(KEYS.stockLedger) === undefined) writeStorage(KEYS.stockLedger, seed.stockLedger || []);
    if (readStorage(KEYS.physicalCounts) === undefined) writeStorage(KEYS.physicalCounts, seed.physicalCounts || []);
    if (readStorage(KEYS.trips) === undefined) writeStorage(KEYS.trips, seed.trips || []);
    if (readStorage(KEYS.corrections) === undefined) writeStorage(KEYS.corrections, seed.correctionRequests || []);
    if (readStorage(KEYS.tripRevisions) === undefined) writeStorage(KEYS.tripRevisions, seed.tripRevisions || []);
  }

  function computeProtoStockBalances(entries) {
    var b = { full: 0, empty: 0, damaged: 0, missing_disputed: 0, at_filling_plant: 0, with_agents: 0, totalTracked: 0 };
    (entries || []).forEach(function (row) {
      if (row.confirmationStatus !== "confirmed") return;
      var q = Number(row.quantity || 0);
      if (row.fromCategory && Object.prototype.hasOwnProperty.call(b, row.fromCategory)) b[row.fromCategory] -= q;
      if (row.toCategory && Object.prototype.hasOwnProperty.call(b, row.toCategory)) b[row.toCategory] += q;
    });
    b.totalTracked = b.full + b.empty + b.damaged + b.missing_disputed + b.at_filling_plant + b.with_agents;
    return b;
  }

  function computeProtoAgentBreakdown(entries, dateStr) {
    var target = dateStr || getIstDateString();
    var map = {};
    (entries || []).forEach(function (row) {
      if (row.confirmationStatus !== "confirmed" || !row.relatedEmployeeCode) return;
      var rowDate = row.occurredDateIst || getIstDateString(row.occurredAt);
      if (rowDate !== target) return;
      if (["dispatch_out", "return_full_undelivered", "return_empty"].indexOf(row.movementType) === -1) return;
      if (!map[row.relatedEmployeeCode]) {
        map[row.relatedEmployeeCode] = {
          employeeCode: row.relatedEmployeeCode,
          employeeName: row.relatedEmployeeName || row.relatedEmployeeCode,
          dispatched: 0,
          returnedUndelivered: 0,
          delivered: 0,
          emptiesReturned: 0,
          openDifference: 0
        };
      }
      var q = Number(row.quantity || 0);
      if (row.movementType === "dispatch_out") map[row.relatedEmployeeCode].dispatched += q;
      if (row.movementType === "return_full_undelivered") map[row.relatedEmployeeCode].returnedUndelivered += q;
      if (row.movementType === "return_empty") map[row.relatedEmployeeCode].emptiesReturned += q;
    });
    var agents = [];
    var totals = { dispatched: 0, returnedUndelivered: 0, delivered: 0, emptiesReturned: 0, openDifference: 0 };
    Object.keys(map).forEach(function (code) {
      var a = map[code];
      a.delivered = a.dispatched - a.returnedUndelivered;
      a.openDifference = a.delivered - a.emptiesReturned;
      agents.push(a);
      totals.dispatched += a.dispatched;
      totals.returnedUndelivered += a.returnedUndelivered;
      totals.delivered += a.delivered;
      totals.emptiesReturned += a.emptiesReturned;
      totals.openDifference += a.openDifference;
    });
    return { date: target, agents: agents, totals: totals };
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

  function getIstDateString(dateInput) {
    var d = dateInput ? new Date(dateInput) : new Date();
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).format(d);
    } catch (err) {
      return d.toISOString().slice(0, 10);
    }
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
    godown_manager: "Godown manager",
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

  function formatFingerListFromArray(positions) {
    var set = {};
    (positions || []).forEach(function (p) { set[p] = true; });
    return FINGER_POSITIONS.map(function (pos) {
      return {
        fingerPosition: pos,
        enrolled: Boolean(set[pos]),
        enrolledAt: set[pos] ? "2026-12-12T04:00:00Z" : null
      };
    });
  }

  function summarizeAttendance(records) {
    var presentCount = 0;
    var incompleteCount = 0;
    var pendingCount = 0;
    var rejectedCount = 0;
    var totalApprovedMinutes = 0;
    records.forEach(function (r) {
      if (r.approvalStatus === "pending") { pendingCount += 1; return; }
      if (r.approvalStatus === "rejected") { rejectedCount += 1; return; }
      if (r.status === "present") {
        presentCount += 1;
        if (typeof r.durationMinutes === "number" && r.durationMinutes >= 0) {
          totalApprovedMinutes += r.durationMinutes;
        }
      } else if (r.status === "incomplete") {
        incompleteCount += 1;
      }
    });
    return {
      presentCount: presentCount,
      incompleteCount: incompleteCount,
      pendingCount: pendingCount,
      rejectedCount: rejectedCount,
      totalApprovedMinutes: totalApprovedMinutes
    };
  }

  function apiFetch(url, options) {
    var opts = Object.assign({ credentials: "same-origin" }, options || {});
    opts.headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
    return window.fetch(url, opts).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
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
          return res.ok ? (res.data.user || null) : null;
        });
      }
      var session = readStorage(KEYS.session);
      if (session && session.signedOut) return Promise.resolve(null);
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
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Sign in failed." };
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
        return apiFetch("/api/auth/logout", { method: "POST" }).then(function () { return true; });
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
            definedRolesCount: 6
          }
        }
      });
    },

    getEmployees: function () {
      if (isServerMode()) {
        return apiFetch("/api/users", { method: "GET" }).then(function (res) {
          return res.ok ? (res.data.employees || []) : [];
        });
      }
      ensureSeeded();
      return Promise.resolve(clone(readStorage(KEYS.employees) || []));
    },

    getEmployeeById: function (id) {
      return this.getEmployees().then(function (list) {
        for (var i = 0; i < list.length; i++) {
          if (list[i].id === id || list[i].employeeCode === id) return list[i];
        }
        return null;
      });
    },

    createEmployee: function (input, actor) {
      if (isServerMode()) {
        return apiFetch("/api/users", { method: "POST", body: JSON.stringify(input) }).then(function (res) {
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
      var joinedDate = input.joinedDate || getIstDateString();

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
        joinedDate: joinedDate,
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
        if (list[i].id === id) { idx = i; break; }
      }
      if (idx === -1) return Promise.resolve({ ok: false, error: "Staff record was not found." });

      var current = list[idx];
      var nextName = String(input.name !== undefined ? input.name : current.name).trim();
      var nextUsername = String(input.username !== undefined ? input.username : current.username).trim().toLowerCase();
      var nextPhone = String(input.phone !== undefined ? input.phone : (current.phone || "")).trim();
      var nextRole = input.role || current.role;
      var nextActive = typeof input.active === "boolean" ? input.active : current.active;
      var nextJoined = input.joinedDate || current.joinedDate || getIstDateString();

      if (!nextName) return Promise.resolve({ ok: false, error: "Enter the employee full name." });
      if (!nextUsername || nextUsername.length < 3 || /\s/.test(nextUsername)) {
        return Promise.resolve({ ok: false, error: "Enter a username (at least 3 characters, no spaces)." });
      }
      if (!ROLE_LABELS[nextRole]) return Promise.resolve({ ok: false, error: "Select a valid role." });

      var oldChanges = [];
      var newChanges = [];
      var action = "staff_updated";
      if (current.name !== nextName) { oldChanges.push("Name: " + current.name); newChanges.push("Name: " + nextName); }
      if ((current.username || "") !== nextUsername) { oldChanges.push("Username: " + (current.username || "None")); newChanges.push("Username: " + nextUsername); }
      if (current.role !== nextRole) { oldChanges.push("Role: " + roleLabel(current.role)); newChanges.push("Role: " + roleLabel(nextRole)); action = "role_changed"; }
      if ((current.phone || "") !== nextPhone) { oldChanges.push("Phone: " + (current.phone || "None")); newChanges.push("Phone: " + (nextPhone || "None")); }
      if ((current.joinedDate || "") !== nextJoined) { oldChanges.push("Joined: " + (current.joinedDate || "None")); newChanges.push("Joined: " + nextJoined); }
      if (current.active !== nextActive) {
        oldChanges.push("Status: " + (current.active ? "Active" : "Inactive"));
        newChanges.push("Status: " + (nextActive ? "Active" : "Inactive"));
        if (oldChanges.length === 1) action = nextActive ? "staff_reactivated" : "staff_deactivated";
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
        joinedDate: nextJoined,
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

    // Phase 2: Scanner status, Profiles, Fingers, Kiosk, and Attendance
    getScannerStatus: function () {
      if (isServerMode()) {
        return apiFetch("/api/scanner/status", { method: "GET" }).then(function (res) {
          if (!res.ok) {
            return {
              ok: false,
              status: {
                mode: "none",
                available: false,
                isSimulated: false,
                message: "Fingerprint scanner not available. Check that the scanner is plugged in and its program is running, then try again."
              }
            };
          }
          return { ok: true, status: res.data };
        });
      }
      var mode = window.HPG_SCANNER ? window.HPG_SCANNER.getMode() : "none";
      return Promise.resolve({
        ok: true,
        status: {
          mode: mode,
          available: mode === "simulator",
          isSimulated: mode === "simulator",
          message: mode === "simulator"
            ? "Simulated scanner. Not real fingerprints."
            : (mode === "device"
              ? "Real fingerprint scanner device mode is not implemented yet."
              : "Fingerprint scanner not available. Check that the scanner is plugged in and its program is running, then try again.")
        }
      });
    },

    getKioskDirectory: function () {
      if (isServerMode()) {
        return apiFetch("/api/employees/kiosk-directory", { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, employees: [] };
          return { ok: true, employees: res.data.employees || [] };
        });
      }
      ensureSeeded();
      var employees = (readStorage(KEYS.employees) || []).filter(function (e) { return e.active; });
      var fingers = readStorage(KEYS.fingers) || {};
      return Promise.resolve({
        ok: true,
        employees: employees.map(function (e) {
          return {
            id: e.id,
            employeeCode: e.id,
            name: e.name,
            role: e.role,
            active: e.active,
            enrolledFingers: fingers[e.id] || []
          };
        })
      });
    },

    getEmployeeProfile: function (id) {
      if (isServerMode()) {
        return apiFetch("/api/employees/" + encodeURIComponent(id) + "/profile", { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not load profile." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      return this.getEmployeeById(id).then(function (emp) {
        if (!emp) return { ok: false, status: 404, error: "Employee profile was not found." };
        var fingers = readStorage(KEYS.fingers) || {};
        var attendance = (readStorage(KEYS.attendance) || []).filter(function (a) {
          return a.employeeCode === emp.id;
        });
        return {
          ok: true,
          data: {
            employee: emp,
            fingers: formatFingerListFromArray(fingers[emp.id] || []),
            recentAttendance: attendance
          }
        };
      });
    },

    getEmployeeFingers: function (id) {
      if (isServerMode()) {
        return apiFetch("/api/employees/" + encodeURIComponent(id) + "/fingers", { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not load finger enrollment." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      return this.getEmployeeById(id).then(function (emp) {
        if (!emp) return { ok: false, status: 404, error: "Employee was not found." };
        var fingers = readStorage(KEYS.fingers) || {};
        return {
          ok: true,
          data: {
            employee: emp,
            fingers: formatFingerListFromArray(fingers[emp.id] || [])
          }
        };
      });
    },

    enrollEmployeeFinger: function (id, fingerPosition, protectedTemplate, actor) {
      if (isServerMode()) {
        return apiFetch("/api/employees/" + encodeURIComponent(id) + "/fingers", {
          method: "POST",
          body: JSON.stringify({ fingerPosition: fingerPosition, protectedTemplate: protectedTemplate })
        }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not enroll finger." };
          return { ok: true, data: res.data };
        });
      }
      if (!window.HPG_SCANNER || window.HPG_SCANNER.getMode() !== "simulator") {
        return Promise.resolve({
          ok: false,
          error: "Fingerprint scanner not available. Check that the scanner is plugged in and its program is running, then try again."
        });
      }
      ensureSeeded();
      return this.getEmployeeById(id).then(function (emp) {
        if (!emp) return { ok: false, error: "Employee was not found." };
        var fingers = readStorage(KEYS.fingers) || {};
        var list = fingers[emp.id] || [];
        var already = list.indexOf(fingerPosition) !== -1;
        if (!already) list.push(fingerPosition);
        fingers[emp.id] = list;
        writeStorage(KEYS.fingers, fingers);

        appendAuditEntry({
          actorId: actor && actor.id,
          actorName: actor && actor.name,
          actorRole: actor && actor.role,
          action: "finger_enrolled",
          targetType: "employee",
          targetId: emp.id,
          oldValue: already ? fingerPosition + ": Enrolled" : fingerPosition + ": Not enrolled",
          newValue: fingerPosition + ": Protected template stored",
          summary: "Enrolled " + fingerPosition + " finger for " + emp.name + " (" + emp.id + ")."
        });

        return { ok: true, data: { employee: emp, fingers: formatFingerListFromArray(list) } };
      });
    },

    getAttendanceHistory: function (filters) {
      if (isServerMode()) {
        var params = new URLSearchParams();
        Object.keys(filters || {}).forEach(function (k) {
          if (filters[k]) params.set(k, filters[k]);
        });
        var qs = params.toString();
        return apiFetch("/api/attendance" + (qs ? "?" + qs : ""), { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not load attendance." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var rows = clone(readStorage(KEYS.attendance) || []);
      var f = filters || {};
      var filtered = rows.filter(function (r) {
        if (f.employeeId && f.employeeId !== "all" && r.employeeCode !== f.employeeId) return false;
        if (f.category && f.category !== "all" && r.role !== f.category) return false;
        if (f.status && f.status !== "all" && r.status !== f.status) return false;
        if (f.dateFrom && r.attendanceDate < f.dateFrom) return false;
        if (f.dateTo && r.attendanceDate > f.dateTo) return false;
        return true;
      });
      return Promise.resolve({
        ok: true,
        data: { records: filtered, summary: summarizeAttendance(filtered) }
      });
    },

    getTodayAttendance: function () {
      if (isServerMode()) {
        return apiFetch("/api/attendance/today", { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, records: [] };
          return { ok: true, attendanceDate: res.data.attendanceDate, records: res.data.records || [] };
        });
      }
      ensureSeeded();
      var today = getIstDateString();
      var rows = (readStorage(KEYS.attendance) || []).filter(function (r) {
        return r.attendanceDate === today;
      });
      return Promise.resolve({ ok: true, attendanceDate: today, records: clone(rows) });
    },

    recordAttendanceScan: function (employeeId, fingerPosition) {
      if (isServerMode()) {
        return apiFetch("/api/attendance/scan", {
          method: "POST",
          body: JSON.stringify({ employeeId: employeeId, fingerPosition: fingerPosition })
        }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Scan failed." };
          return Object.assign({ ok: true }, res.data);
        });
      }

      if (!window.HPG_SCANNER || window.HPG_SCANNER.getMode() !== "simulator") {
        return Promise.resolve({
          ok: false,
          error: "Fingerprint scanner not available. Check that the scanner is plugged in and its program is running, then try again."
        });
      }
      ensureSeeded();
      var self = this;
      return self.getEmployeeById(employeeId).then(function (emp) {
        if (!emp || !emp.active) return { ok: false, error: "No active employee matched this scan." };
        var fingers = (readStorage(KEYS.fingers) || {})[emp.id] || [];
        if (fingers.length === 0) return { ok: false, error: emp.name + " has no enrolled fingerprints." };

        var rows = readStorage(KEYS.attendance) || [];
        var today = getIstDateString();
        var now = new Date();
        var nowIso = now.toISOString();
        var found = null;
        for (var i = 0; i < rows.length; i++) {
          if (rows[i].employeeCode === emp.id && rows[i].attendanceDate === today) {
            found = rows[i];
            break;
          }
        }

        if (!found) {
          var nextId = rows.reduce(function (m, r) { return Math.max(m, r.id || 0); }, 0) + 1;
          var created = {
            id: nextId,
            employeeCode: emp.id,
            employeeName: emp.name,
            role: emp.role,
            attendanceDate: today,
            checkInAt: nowIso,
            checkOutAt: null,
            durationMinutes: null,
            method: "scanner",
            checkOutMethod: null,
            verificationResult: "matched",
            approvalStatus: "approved",
            status: "incomplete",
            enteredByAdmin: false,
            lastScanAt: nowIso
          };
          rows.unshift(created);
          writeStorage(KEYS.attendance, rows);
          return { ok: true, action: "checked_in", ignored: false, message: emp.name + " checked in.", record: created };
        }

        var lastScan = found.lastScanAt || found.checkOutAt || found.checkInAt;
        if (lastScan && now.getTime() - new Date(lastScan).getTime() < REPEAT_WINDOW_MS) {
          return {
            ok: true,
            action: "already_scanned",
            ignored: true,
            message: "Already scanned for " + emp.name + ". Repeated scan within one minute was ignored.",
            record: found
          };
        }

        if (found.checkOutAt) {
          return {
            ok: true,
            action: "already_completed",
            ignored: true,
            message: emp.name + " already checked in and checked out today.",
            record: found
          };
        }

        var duration = Math.max(0, Math.round((now.getTime() - new Date(found.checkInAt).getTime()) / 60000));
        found.checkOutAt = nowIso;
        found.checkOutMethod = "scanner";
        found.durationMinutes = duration;
        found.status = "present";
        found.lastScanAt = nowIso;
        writeStorage(KEYS.attendance, rows);
        return { ok: true, action: "checked_out", ignored: false, message: emp.name + " checked out.", record: found };
      });
    },

    createManualAttendance: function (payload, actor) {
      if (isServerMode()) {
        return apiFetch("/api/attendance/manual", {
          method: "POST",
          body: JSON.stringify(payload)
        }).then(function (res) {
          if (!res.ok) return { ok: false, error: res.data.error || "Could not save manual attendance." };
          return { ok: true, record: res.data.record };
        });
      }
      ensureSeeded();
      return this.getEmployeeById(payload.employeeId).then(function (emp) {
        if (!emp) return { ok: false, error: "Employee was not found." };
        var rows = readStorage(KEYS.attendance) || [];
        var isAdmin = actor && actor.role === "admin";
        var checkIn = new Date(payload.checkInAt);
        var checkOut = payload.checkOutAt ? new Date(payload.checkOutAt) : null;
        var dur = checkOut ? Math.round((checkOut.getTime() - checkIn.getTime()) / 60000) : null;
        var nextId = rows.reduce(function (m, r) { return Math.max(m, r.id || 0); }, 0) + 1;
        var record = {
          id: nextId,
          employeeCode: emp.id,
          employeeName: emp.name,
          role: emp.role,
          attendanceDate: payload.attendanceDate,
          checkInAt: checkIn.toISOString(),
          checkOutAt: checkOut ? checkOut.toISOString() : null,
          durationMinutes: dur,
          method: "manual",
          checkOutMethod: checkOut ? "manual" : null,
          verificationResult: "manual_entry",
          approvalStatus: isAdmin ? "approved" : "pending",
          status: isAdmin ? (checkOut ? "present" : "incomplete") : "pending",
          enteredByName: actor ? actor.name : "Staff",
          enteredAt: new Date().toISOString(),
          entryReason: payload.reason,
          enteredByAdmin: isAdmin
        };
        rows.unshift(record);
        writeStorage(KEYS.attendance, rows);
        appendAuditEntry({
          actorId: actor && actor.id,
          actorName: actor && actor.name,
          actorRole: actor && actor.role,
          action: "attendance_manual_entered",
          targetType: "attendance",
          targetId: emp.id + ":" + payload.attendanceDate,
          oldValue: "None",
          newValue: "Manual entry (" + record.approvalStatus + "); Reason: " + payload.reason,
          summary: "Manual attendance entered for " + emp.name + "."
        });
        return { ok: true, record: record };
      });
    },

    enterManualCheckout: function (recordId, checkOutAt, reason, actor) {
      if (isServerMode()) {
        return apiFetch("/api/attendance/" + encodeURIComponent(recordId) + "/checkout", {
          method: "POST",
          body: JSON.stringify({ checkOutAt: checkOutAt, reason: reason })
        }).then(function (res) {
          if (!res.ok) return { ok: false, error: res.data.error || "Could not save check-out." };
          return { ok: true, record: res.data.record };
        });
      }
      ensureSeeded();
      var rows = readStorage(KEYS.attendance) || [];
      var target = null;
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i].id) === String(recordId)) { target = rows[i]; break; }
      }
      if (!target) return Promise.resolve({ ok: false, error: "Record not found." });
      var coDate = new Date(checkOutAt);
      target.checkOutAt = coDate.toISOString();
      target.checkOutMethod = "manual";
      target.durationMinutes = Math.round((coDate.getTime() - new Date(target.checkInAt).getTime()) / 60000);
      target.status = "present";
      target.checkOutReason = reason;
      target.enteredByAdmin = true;
      writeStorage(KEYS.attendance, rows);
      appendAuditEntry({
        actorId: actor && actor.id,
        actorName: actor && actor.name,
        actorRole: actor && actor.role,
        action: "attendance_manual_checkout",
        targetType: "attendance",
        targetId: target.employeeCode + ":" + target.attendanceDate,
        oldValue: "Check-out: Incomplete (none)",
        newValue: "Check-out entered by admin (" + reason + ")",
        summary: "Admin entered forgotten check-out for " + target.employeeName + "."
      });
      return Promise.resolve({ ok: true, record: target });
    },

    approveManualAttendance: function (recordId, note, actor) {
      if (isServerMode()) {
        return apiFetch("/api/attendance/" + encodeURIComponent(recordId) + "/approve", {
          method: "POST",
          body: JSON.stringify({ note: note || "" })
        }).then(function (res) {
          if (!res.ok) return { ok: false, error: res.data.error || "Could not approve entry." };
          return { ok: true, record: res.data.record };
        });
      }
      ensureSeeded();
      var rows = readStorage(KEYS.attendance) || [];
      var target = null;
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i].id) === String(recordId)) { target = rows[i]; break; }
      }
      if (!target) return Promise.resolve({ ok: false, error: "Record not found." });
      target.approvalStatus = "approved";
      target.status = target.checkOutAt ? "present" : "incomplete";
      target.reviewNote = note || "";
      writeStorage(KEYS.attendance, rows);
      appendAuditEntry({
        actorId: actor && actor.id,
        actorName: actor && actor.name,
        actorRole: actor && actor.role,
        action: "attendance_manual_approved",
        targetType: "attendance",
        targetId: target.employeeCode + ":" + target.attendanceDate,
        oldValue: "Pending",
        newValue: "Approved",
        summary: "Approved manual attendance for " + target.employeeName + "."
      });
      return Promise.resolve({ ok: true, record: target });
    },

    rejectManualAttendance: function (recordId, note, actor) {
      if (isServerMode()) {
        return apiFetch("/api/attendance/" + encodeURIComponent(recordId) + "/reject", {
          method: "POST",
          body: JSON.stringify({ note: note || "" })
        }).then(function (res) {
          if (!res.ok) return { ok: false, error: res.data.error || "Could not reject entry." };
          return { ok: true, record: res.data.record };
        });
      }
      ensureSeeded();
      var rows = readStorage(KEYS.attendance) || [];
      var target = null;
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i].id) === String(recordId)) { target = rows[i]; break; }
      }
      if (!target) return Promise.resolve({ ok: false, error: "Record not found." });
      target.approvalStatus = "rejected";
      target.status = "rejected";
      target.reviewNote = note || "";
      writeStorage(KEYS.attendance, rows);
      appendAuditEntry({
        actorId: actor && actor.id,
        actorName: actor && actor.name,
        actorRole: actor && actor.role,
        action: "attendance_manual_rejected",
        targetType: "attendance",
        targetId: target.employeeCode + ":" + target.attendanceDate,
        oldValue: "Pending",
        newValue: "Rejected",
        summary: "Rejected manual attendance for " + target.employeeName + "."
      });
      return Promise.resolve({ ok: true, record: target });
    },

    getAuditLog: function (filters) {
      if (isServerMode()) {
        var params = new URLSearchParams();
        Object.keys(filters || {}).forEach(function (k) {
          if (filters[k] && filters[k] !== "all") params.set(k, filters[k]);
        });
        var qs = params.toString();
        return apiFetch("/api/audit-log" + (qs ? "?" + qs : ""), { method: "GET" }).then(function (res) {
          return res.ok ? (res.data.entries || []) : [];
        });
      }
      ensureSeeded();
      return Promise.resolve(clone(readStorage(KEYS.auditLog) || []));
    },

    getStockBalances: function () {
      if (isServerMode()) {
        return apiFetch("/api/stock/balances", { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not load stock balances." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var entries = readStorage(KEYS.stockLedger) || [];
      var today = getIstDateString();
      var todaySummary = { date: today, movementsCount: 0, plantFullReceived: 0, sentToPlant: 0, dispatched: 0, returnedUndelivered: 0, emptiesReturned: 0, damagedMarked: 0, missingMarked: 0 };
      entries.forEach(function (r) {
        if ((r.occurredDateIst || getIstDateString(r.occurredAt)) !== today) return;
        var q = Number(r.quantity || 0);
        todaySummary.movementsCount += 1;
        if (r.movementType === "plant_full_receipt" || r.movementType === "plant_refill_return") todaySummary.plantFullReceived += q;
        if (r.movementType === "plant_empty_out") todaySummary.sentToPlant += q;
        if (r.movementType === "dispatch_out") todaySummary.dispatched += q;
        if (r.movementType === "return_full_undelivered") todaySummary.returnedUndelivered += q;
        if (r.movementType === "return_empty") todaySummary.emptiesReturned += q;
        if (r.movementType === "damaged_marked") todaySummary.damagedMarked += q;
        if (r.movementType === "missing_disputed") todaySummary.missingMarked += q;
      });
      return Promise.resolve({
        ok: true,
        data: { balances: computeProtoStockBalances(entries), todaySummary: todaySummary }
      });
    },

    getStockLedger: function (filters) {
      if (isServerMode()) {
        var params = new URLSearchParams();
        Object.keys(filters || {}).forEach(function (k) {
          if (filters[k]) params.set(k, filters[k]);
        });
        var qs = params.toString();
        return apiFetch("/api/stock/ledger" + (qs ? "?" + qs : ""), { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not load stock ledger." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var entries = clone(readStorage(KEYS.stockLedger) || []);
      var balances = computeProtoStockBalances(entries);
      var f = filters || {};
      var filtered = entries.filter(function (e) {
        if (f.movementType && f.movementType !== "all" && e.movementType !== f.movementType) return false;
        if (f.cylinderStatus && f.cylinderStatus !== "all" && e.cylinderStatus !== f.cylinderStatus && e.fromCategory !== f.cylinderStatus && e.toCategory !== f.cylinderStatus) return false;
        if (f.employeeId && f.employeeId !== "all" && e.relatedEmployeeCode !== f.employeeId) return false;
        if (f.dateFrom && e.occurredDateIst < f.dateFrom) return false;
        if (f.dateTo && e.occurredDateIst > f.dateTo) return false;
        if (f.search) {
          var q = f.search.toLowerCase();
          var hay = (e.transactionId + " " + e.movementLabel + " " + (e.relatedEmployeeName || "") + " " + (e.notes || "")).toLowerCase();
          if (hay.indexOf(q) === -1) return false;
        }
        return true;
      });
      var emps = (readStorage(KEYS.employees) || []).filter(function (u) { return u.active; }).map(function (u) {
        return { id: u.id, employeeCode: u.id, name: u.name, role: u.role };
      });
      return Promise.resolve({ ok: true, data: { entries: filtered, balances: balances, employees: emps } });
    },

    createStockMovement: function (payload, actor) {
      if (isServerMode()) {
        return apiFetch("/api/stock/movements", {
          method: "POST",
          body: JSON.stringify(payload)
        }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not record movement." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var entries = readStorage(KEYS.stockLedger) || [];
      if (payload.idempotencyKey) {
        for (var k = 0; k < entries.length; k++) {
          if (entries[k].idempotencyKey === payload.idempotencyKey) {
            return Promise.resolve({ ok: true, data: { entry: entries[k], balances: computeProtoStockBalances(entries), duplicate: true } });
          }
        }
      }
      var qty = Number(payload.quantity);
      if (!Number.isInteger(qty) || qty <= 0) return Promise.resolve({ ok: false, error: "Quantity must be a whole number greater than 0." });
      var balances = computeProtoStockBalances(entries);
      var fromCat = payload.fromCategory || null;
      var toCat = payload.toCategory || null;
      if (fromCat && balances[fromCat] - qty < 0) {
        return Promise.resolve({ ok: false, error: "Insufficient balance in " + fromCat + " (available: " + balances[fromCat] + ")." });
      }
      var nextId = entries.reduce(function (m, r) { return Math.max(m, r.id || 0); }, 0) + 1;
      var emps = readStorage(KEYS.employees) || [];
      var emp = null;
      if (payload.relatedEmployeeId) {
        for (var i = 0; i < emps.length; i++) {
          if (emps[i].id === payload.relatedEmployeeId) { emp = emps[i]; break; }
        }
      }
      var nowIso = new Date().toISOString();
      var entry = {
        id: nextId,
        transactionId: "L-" + String(nextId).padStart(4, "0"),
        movementType: payload.movementType,
        movementLabel: payload.movementType,
        cylinderStatus: (toCat && toCat !== "at_filling_plant" && toCat !== "with_agents") ? toCat : (fromCat || toCat),
        fromCategory: fromCat,
        toCategory: toCat,
        quantity: qty,
        occurredAt: nowIso,
        occurredDateIst: getIstDateString(nowIso),
        relatedEmployeeCode: emp ? emp.id : null,
        relatedEmployeeName: emp ? emp.name : null,
        relatedTripId: null,
        confirmationStatus: "confirmed",
        recordedByName: actor ? actor.name : "Staff",
        auditRef: "AUD-PROTO",
        notes: payload.notes || "",
        idempotencyKey: payload.idempotencyKey || null
      };
      entries.unshift(entry);
      writeStorage(KEYS.stockLedger, entries);
      if (payload.countId) {
        var counts = readStorage(KEYS.physicalCounts) || [];
        counts.forEach(function (c) {
          if (String(c.id) === String(payload.countId)) {
            c.status = "resolved";
            c.resolvedByName = actor ? actor.name : "Admin";
            c.resolvedAt = nowIso;
            c.resolutionNote = payload.notes || "";
          }
        });
        writeStorage(KEYS.physicalCounts, counts);
      }
      return Promise.resolve({ ok: true, data: { entry: entry, balances: computeProtoStockBalances(entries), duplicate: false } });
    },

    getPhysicalCounts: function (dateStr) {
      if (isServerMode()) {
        var qs = dateStr ? "?date=" + encodeURIComponent(dateStr) : "";
        return apiFetch("/api/stock/counts" + qs, { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not load physical counts." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var counts = clone(readStorage(KEYS.physicalCounts) || []);
      var entries = readStorage(KEYS.stockLedger) || [];
      var targetDate = dateStr || getIstDateString();
      return Promise.resolve({
        ok: true,
        data: {
          counts: counts,
          balances: computeProtoStockBalances(entries),
          agentBreakdown: computeProtoAgentBreakdown(entries, targetDate)
        }
      });
    },

    recordPhysicalCount: function (payload, actor) {
      if (isServerMode()) {
        return apiFetch("/api/stock/counts", {
          method: "POST",
          body: JSON.stringify(payload)
        }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not save physical count." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var counts = readStorage(KEYS.physicalCounts) || [];
      var entries = readStorage(KEYS.stockLedger) || [];
      var sys = computeProtoStockBalances(entries);
      var pf = Number(payload.physicalFull);
      var pe = Number(payload.physicalEmpty);
      var pd = Number(payload.physicalDamaged);
      var df = pf - sys.full;
      var de = pe - sys.empty;
      var dd = pd - sys.damaged;
      var matched = df === 0 && de === 0 && dd === 0;
      var nextId = counts.reduce(function (m, r) { return Math.max(m, r.id || 0); }, 0) + 1;
      var countDate = payload.countDate || getIstDateString();
      var count = {
        id: nextId,
        countCode: "CNT-" + String(nextId).padStart(4, "0"),
        countType: payload.countType || "closing",
        countDate: countDate,
        countedAt: new Date().toISOString(),
        countedByName: actor ? actor.name : "Godown manager",
        systemFull: sys.full,
        systemEmpty: sys.empty,
        systemDamaged: sys.damaged,
        physicalFull: pf,
        physicalEmpty: pe,
        physicalDamaged: pd,
        discrepancyFull: df,
        discrepancyEmpty: de,
        discrepancyDamaged: dd,
        status: matched ? "matched" : "discrepancy_flagged",
        notes: payload.notes || ""
      };
      counts.unshift(count);
      writeStorage(KEYS.physicalCounts, counts);
      return Promise.resolve({ ok: true, data: { count: count, agentBreakdown: computeProtoAgentBreakdown(entries, countDate) } });
    },

    getDiscrepancyBreakdown: function (dateStr) {
      if (isServerMode()) {
        var qs = dateStr ? "?date=" + encodeURIComponent(dateStr) : "";
        return apiFetch("/api/stock/discrepancy-breakdown" + qs, { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not load breakdown." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var entries = readStorage(KEYS.stockLedger) || [];
      return Promise.resolve({ ok: true, data: computeProtoAgentBreakdown(entries, dateStr) });
    },

    getTripAgents: function () {
      if (isServerMode()) {
        return apiFetch("/api/trips/agents", { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not load delivery agents." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var emps = readStorage(KEYS.employees) || [];
      var fingers = readStorage(KEYS.fingers) || {};
      var trips = readStorage(KEYS.trips) || [];
      var agents = emps
        .filter(function (e) { return e.active && e.role === "delivery"; })
        .map(function (e) {
          var activeTrip = null;
          for (var i = 0; i < trips.length; i++) {
            if ((trips[i].deliveryAgentCode === e.id || trips[i].deliveryAgentId === e.id) && (trips[i].status === "pending" || trips[i].status === "open")) {
              activeTrip = { id: trips[i].id, tripCode: trips[i].tripCode, status: trips[i].status, fullDispatched: trips[i].fullDispatched };
              break;
            }
          }
          var fList = fingers[e.id] || [];
          return { id: e.id, employeeCode: e.id, name: e.name, enrolledFingers: fList, hasEnrolledFingers: fList.length > 0, activeTrip: activeTrip };
        });
      return Promise.resolve({ ok: true, data: { agents: agents } });
    },

    getTrips: function (filters) {
      if (isServerMode()) {
        var params = new URLSearchParams();
        Object.keys(filters || {}).forEach(function (k) {
          if (filters[k]) params.set(k, filters[k]);
        });
        var qs = params.toString();
        return apiFetch("/api/trips" + (qs ? "?" + qs : ""), { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not load trips." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var trips = clone(readStorage(KEYS.trips) || []);
      var f = filters || {};
      var today = getIstDateString();
      var filtered = trips.filter(function (t) {
        if (f.status && f.status !== "all" && t.status !== f.status) return false;
        if (f.agentId && f.agentId !== "all" && t.deliveryAgentCode !== f.agentId && String(t.deliveryAgentId) !== String(f.agentId)) return false;
        if (f.dateFrom && t.dispatchDateIst < f.dateFrom) return false;
        if (f.dateTo && t.dispatchDateIst > f.dateTo) return false;
        return true;
      });
      var summary = {
        openCount: trips.filter(function (t) { return t.status === "open"; }).length,
        pendingCount: trips.filter(function (t) { return t.status === "pending"; }).length,
        returnedTodayCount: trips.filter(function (t) { return (t.status === "returned" || t.status === "returned_with_exception") && getIstDateString(t.returnAt || t.createdAt) === today; }).length,
        deliveredTodayCount: trips.reduce(function (acc, t) {
          if ((t.status === "returned" || t.status === "returned_with_exception") && getIstDateString(t.returnAt || t.createdAt) === today && typeof t.deliveredCount === "number") return acc + t.deliveredCount;
          return acc;
        }, 0),
        exceptionsCount: trips.filter(function (t) { return t.status === "returned_with_exception"; }).length
      };
      var agents = (readStorage(KEYS.employees) || []).filter(function (e) { return e.role === "delivery"; }).map(function (e) {
        return { id: e.id, employeeCode: e.id, name: e.name, active: e.active };
      });
      return Promise.resolve({ ok: true, data: { trips: filtered, summary: summary, agents: agents } });
    },

    getTripDetail: function (idParam) {
      if (isServerMode()) {
        return apiFetch("/api/trips/" + encodeURIComponent(idParam), { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not load trip." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var trips = readStorage(KEYS.trips) || [];
      var target = null;
      for (var i = 0; i < trips.length; i++) {
        if (String(trips[i].id) === String(idParam) || String(trips[i].tripCode).toLowerCase() === String(idParam).toLowerCase()) {
          target = clone(trips[i]);
          break;
        }
      }
      if (!target) return Promise.resolve({ ok: false, status: 404, error: "Trip was not found." });
      var ledger = (readStorage(KEYS.stockLedger) || []).filter(function (l) {
        return l.relatedTripId === target.tripCode;
      });
      var revs = (readStorage(KEYS.tripRevisions) || []).filter(function (r) {
        return String(r.tripId) === String(target.id);
      });
      var pending = (readStorage(KEYS.corrections) || []).filter(function (c) {
        return c.targetType === "trip" && String(c.targetId) === String(target.id) && c.status === "pending";
      })[0] || null;
      return Promise.resolve({ ok: true, data: { trip: target, ledgerEntries: ledger, revisions: revs, pendingCorrection: pending } });
    },

    createPendingDispatch: function (payload, actor) {
      if (isServerMode()) {
        return apiFetch("/api/trips/dispatch-pending", {
          method: "POST",
          body: JSON.stringify(payload)
        }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not prepare dispatch." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var trips = readStorage(KEYS.trips) || [];
      var emps = readStorage(KEYS.employees) || [];
      var agent = null;
      for (var i = 0; i < emps.length; i++) {
        if (emps[i].id === payload.deliveryAgentId) { agent = emps[i]; break; }
      }
      if (!agent) return Promise.resolve({ ok: false, error: "Select a valid delivery agent." });
      for (var j = 0; j < trips.length; j++) {
        if (trips[j].deliveryAgentCode === agent.id && (trips[j].status === "pending" || trips[j].status === "open")) {
          return Promise.resolve({ ok: false, error: agent.name + " already has an active trip (" + trips[j].tripCode + ")." });
        }
      }
      var nextId = trips.reduce(function (m, r) { return Math.max(m, r.id || 0); }, 0) + 1;
      var trip = {
        id: nextId,
        tripCode: "T-" + String(nextId).padStart(4, "0"),
        deliveryAgentId: agent.id,
        deliveryAgentCode: agent.id,
        deliveryAgentName: agent.name,
        dispatchAt: null,
        dispatchDateIst: getIstDateString(),
        fullDispatched: Number(payload.fullDispatched),
        dispatchRecordedById: actor ? actor.id : "EMP-008",
        dispatchRecordedByName: actor ? actor.name : "Godown",
        dispatchConfirmationStatus: "pending",
        status: "pending",
        createdAt: new Date().toISOString()
      };
      trips.unshift(trip);
      writeStorage(KEYS.trips, trips);
      return Promise.resolve({ ok: true, data: { trip: trip, duplicate: false } });
    },

    confirmDispatch: function (tripId, payload, actor) {
      if (isServerMode()) {
        return apiFetch("/api/trips/" + encodeURIComponent(tripId) + "/confirm-dispatch", {
          method: "POST",
          body: JSON.stringify(payload)
        }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Not confirmed. Nothing was saved." };
          return { ok: true, data: res.data };
        });
      }
      if (!payload.manualConfirm && (!window.HPG_SCANNER || window.HPG_SCANNER.getMode() !== "simulator")) {
        return Promise.resolve({ ok: false, error: "Not confirmed. Fingerprint scanner not available. Nothing was saved." });
      }
      ensureSeeded();
      var trips = readStorage(KEYS.trips) || [];
      var trip = null;
      for (var i = 0; i < trips.length; i++) {
        if (String(trips[i].id) === String(tripId) || trips[i].tripCode === tripId) { trip = trips[i]; break; }
      }
      if (!trip) return Promise.resolve({ ok: false, error: "Trip not found." });
      if (!payload.manualConfirm && payload.scannedEmployeeId !== trip.deliveryAgentCode) {
        return Promise.resolve({ ok: false, error: "Not confirmed. Fingerprint does not match this agent. Nothing was saved." });
      }
      var self = this;
      return self.createStockMovement({
        movementType: "dispatch_out",
        fromCategory: "full",
        toCategory: "with_agents",
        quantity: trip.fullDispatched,
        relatedEmployeeId: trip.deliveryAgentCode,
        notes: "Trip " + trip.tripCode + " dispatch",
        idempotencyKey: payload.idempotencyKey ? payload.idempotencyKey + ":dispatch" : null
      }, actor).then(function (movRes) {
        if (!movRes.ok) return { ok: false, error: movRes.error };
        trip.status = "open";
        trip.dispatchConfirmationStatus = "confirmed";
        trip.dispatchAt = new Date().toISOString();
        trip.dispatchConfirmedAt = trip.dispatchAt;
        trip.dispatchConfirmedByName = payload.manualConfirm ? (actor ? actor.name : "Admin") : trip.deliveryAgentName;
        trip.dispatchVerificationMethod = payload.manualConfirm ? "admin_manual" : "simulated_fingerprint";
        writeStorage(KEYS.trips, trips);
        return { ok: true, data: { trip: trip, balances: movRes.data.balances, duplicate: false } };
      });
    },

    cancelPendingDispatch: function (tripId) {
      if (isServerMode()) {
        return apiFetch("/api/trips/" + encodeURIComponent(tripId) + "/cancel", {
          method: "POST",
          body: JSON.stringify({})
        }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not cancel pending dispatch." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var trips = readStorage(KEYS.trips) || [];
      for (var i = 0; i < trips.length; i++) {
        if (String(trips[i].id) === String(tripId) || trips[i].tripCode === tripId) {
          trips[i].status = "cancelled";
          trips[i].dispatchConfirmationStatus = "cancelled";
          writeStorage(KEYS.trips, trips);
          return Promise.resolve({ ok: true, data: { trip: trips[i] } });
        }
      }
      return Promise.resolve({ ok: false, error: "Trip not found." });
    },

    confirmReturn: function (tripId, payload, actor) {
      if (isServerMode()) {
        return apiFetch("/api/trips/" + encodeURIComponent(tripId) + "/confirm-return", {
          method: "POST",
          body: JSON.stringify(payload)
        }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Not confirmed. Nothing was saved." };
          return { ok: true, data: res.data };
        });
      }
      if (!payload.manualConfirm && (!window.HPG_SCANNER || window.HPG_SCANNER.getMode() !== "simulator")) {
        return Promise.resolve({ ok: false, error: "Not confirmed. Fingerprint scanner not available. Nothing was saved." });
      }
      ensureSeeded();
      var trips = readStorage(KEYS.trips) || [];
      var trip = null;
      for (var i = 0; i < trips.length; i++) {
        if (String(trips[i].id) === String(tripId) || trips[i].tripCode === tripId) { trip = trips[i]; break; }
      }
      if (!trip) return Promise.resolve({ ok: false, error: "Trip not found." });
      var fullBack = Number(payload.fullReturnedUndelivered || 0);
      var emptyBack = Number(payload.emptyReturned || 0);
      if (fullBack > trip.fullDispatched) {
        return Promise.resolve({ ok: false, error: "Full returned undelivered cannot exceed dispatched quantity." });
      }
      var delivered = trip.fullDispatched - fullBack;
      var isExc = emptyBack !== delivered;
      if (isExc && (!payload.returnExceptionNote || payload.returnExceptionNote.trim().length < 3)) {
        return Promise.resolve({ ok: false, error: "Enter a short exception note." });
      }
      if (!payload.manualConfirm && payload.scannedEmployeeId !== trip.deliveryAgentCode) {
        return Promise.resolve({ ok: false, error: "Not confirmed. Fingerprint does not match this agent. Nothing was saved." });
      }
      trip.status = isExc ? "returned_with_exception" : "returned";
      trip.returnAt = new Date().toISOString();
      trip.fullReturnedUndelivered = fullBack;
      trip.emptyReturned = emptyBack;
      trip.deliveredCount = delivered;
      trip.tripDurationMinutes = Math.max(0, Math.round((new Date(trip.returnAt).getTime() - new Date(trip.dispatchAt).getTime()) / 60000));
      trip.returnExceptionNote = payload.returnExceptionNote || "";
      trip.undeliveredReason = fullBack > 0 ? (payload.undeliveredReason || "") : "";
      trip.returnConfirmationStatus = "confirmed";
      trip.returnConfirmedAt = trip.returnAt;
      trip.returnConfirmedByName = payload.manualConfirm ? (actor ? actor.name : "Admin") : trip.deliveryAgentName;
      writeStorage(KEYS.trips, trips);
      return Promise.resolve({ ok: true, data: { trip: trip, duplicate: false } });
    },

    getSession: function () {
      var session = readStorage(KEYS.session);
      return session === undefined ? null : clone(session);
    },

    setSession: function (session) {
      if (!session) { removeStorage(KEYS.session); return; }
      writeStorage(KEYS.session, session);
    },

    getRoleOverride: function () {
      if (isServerMode()) return null;
      return readStorage(KEYS.roleOverride) || null;
    },

    setRoleOverride: function (role) {
      if (isServerMode()) return;
      if (!role) { removeStorage(KEYS.roleOverride); return; }
      writeStorage(KEYS.roleOverride, role);
    },

    getCorrectionTargets: function () {
      if (isServerMode()) {
        return apiFetch("/api/corrections/targets", { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not load records." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var trips = (readStorage(KEYS.trips) || []).filter(function (t) {
        return t.status === "open" || t.status === "returned" || t.status === "returned_with_exception";
      });
      var entries = (readStorage(KEYS.stockLedger) || []).filter(function (e) {
        return !e.entryKind || e.entryKind === "normal";
      });
      return Promise.resolve({ ok: true, data: { trips: trips, ledgerEntries: entries } });
    },

    getCorrections: function (filters) {
      if (isServerMode()) {
        var params = new URLSearchParams();
        if (filters && filters.status && filters.status !== "all") params.set("status", filters.status);
        var qs = params.toString();
        return apiFetch("/api/corrections" + (qs ? "?" + qs : ""), { method: "GET" }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not load correction requests." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var list = clone(readStorage(KEYS.corrections) || []);
      var pendingCount = list.filter(function (r) { return r.status === "pending"; }).length;
      if (filters && filters.status && filters.status !== "all") {
        list = list.filter(function (r) { return r.status === filters.status; });
      }
      return Promise.resolve({ ok: true, data: { requests: list, pendingCount: pendingCount } });
    },

    createCorrectionRequest: function (payload, actor) {
      if (isServerMode()) {
        return apiFetch("/api/corrections", {
          method: "POST",
          body: JSON.stringify(payload)
        }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not submit correction request." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var list = readStorage(KEYS.corrections) || [];
      var existing = list.filter(function (r) {
        return r.targetType === payload.targetType && String(r.targetId) === String(payload.targetId) && r.status === "pending";
      });
      if (existing.length > 0) {
        return Promise.resolve({ ok: false, status: 409, error: "A pending correction request already exists for this record." });
      }
      var nextId = list.reduce(function (m, r) { return Math.max(m, r.id || 0); }, 0) + 1;
      var code = "COR-" + String(nextId).padStart(4, "0");
      var reqItem = {
        id: nextId,
        requestCode: code,
        targetType: payload.targetType,
        targetId: Number(payload.targetId),
        targetCode: payload.targetCode || (payload.targetType === "trip" ? "T-" + String(payload.targetId).padStart(4, "0") : "L-" + String(payload.targetId).padStart(4, "0")),
        fieldName: payload.fieldName || "quantity",
        fieldLabel: payload.fieldName || "Quantity",
        originalValue: Number(payload.originalValue || 0),
        proposedValue: Number(payload.proposedValue || 0),
        reason: payload.reason || "",
        status: payload.approveImmediately && actor && actor.role === "admin" ? "approved" : "pending",
        requestedByName: actor ? actor.name : "Staff",
        requestedByRole: actor ? actor.role : "godown",
        requestedAt: new Date().toISOString(),
        reviewedByName: payload.approveImmediately && actor && actor.role === "admin" ? actor.name : null,
        reviewedAt: payload.approveImmediately && actor && actor.role === "admin" ? new Date().toISOString() : null,
        reviewComment: payload.reviewComment || "",
        reversingTransactionId: null,
        replacementTransactionId: null
      };
      list.unshift(reqItem);
      writeStorage(KEYS.corrections, list);
      return Promise.resolve({ ok: true, data: { request: reqItem, status: reqItem.status } });
    },

    approveCorrectionRequest: function (id, comment, actor) {
      if (isServerMode()) {
        return apiFetch("/api/corrections/" + encodeURIComponent(id) + "/approve", {
          method: "POST",
          body: JSON.stringify({ comment: comment || "" })
        }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not approve correction request." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var list = readStorage(KEYS.corrections) || [];
      var target = list.filter(function (r) { return String(r.id) === String(id); })[0];
      if (!target || target.status !== "pending") return Promise.resolve({ ok: false, error: "Pending request not found." });
      target.status = "approved";
      target.reviewedByName = actor ? actor.name : "Admin";
      target.reviewedAt = new Date().toISOString();
      target.reviewComment = comment || "";
      writeStorage(KEYS.corrections, list);
      return Promise.resolve({ ok: true, data: { request: target } });
    },

    rejectCorrectionRequest: function (id, comment, actor) {
      if (isServerMode()) {
        return apiFetch("/api/corrections/" + encodeURIComponent(id) + "/reject", {
          method: "POST",
          body: JSON.stringify({ comment: comment || "" })
        }).then(function (res) {
          if (!res.ok) return { ok: false, status: res.status, error: res.data.error || "Could not reject correction request." };
          return { ok: true, data: res.data };
        });
      }
      ensureSeeded();
      var list = readStorage(KEYS.corrections) || [];
      var target = list.filter(function (r) { return String(r.id) === String(id); })[0];
      if (!target || target.status !== "pending") return Promise.resolve({ ok: false, error: "Pending request not found." });
      target.status = "rejected";
      target.reviewedByName = actor ? actor.name : "Admin";
      target.reviewedAt = new Date().toISOString();
      target.reviewComment = comment || "";
      writeStorage(KEYS.corrections, list);
      return Promise.resolve({ ok: true, data: { request: target } });
    },

    resetSampleData: function () {
      if (isServerMode()) return Promise.resolve(false);
      var seed = window.HPG_SEED || { employees: [], auditLog: [], fingers: {}, attendance: [], stockLedger: [], physicalCounts: [], trips: [], correctionRequests: [], tripRevisions: [] };
      writeStorage(KEYS.employees, seed.employees || []);
      writeStorage(KEYS.auditLog, seed.auditLog || []);
      writeStorage(KEYS.fingers, seed.fingers || {});
      writeStorage(KEYS.attendance, seed.attendance || []);
      writeStorage(KEYS.stockLedger, seed.stockLedger || []);
      writeStorage(KEYS.physicalCounts, seed.physicalCounts || []);
      writeStorage(KEYS.trips, seed.trips || []);
      writeStorage(KEYS.corrections, seed.correctionRequests || []);
      writeStorage(KEYS.tripRevisions, seed.tripRevisions || []);
      removeStorage(KEYS.roleOverride);
      writeStorage(KEYS.session, { employeeId: "EMP-001", signedOut: false });
      return Promise.resolve(true);
    }
  };
})();
