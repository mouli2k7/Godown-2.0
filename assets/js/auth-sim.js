/* ==========================================================================
   Authentication & Role Context (assets/js/auth-sim.js)
   Uses real server session when served over http(s)://, and prototype sample
   accounts + role switcher when opened as file://.
   ========================================================================== */

(function () {
  var ROLE_META = {
    admin: {
      key: "admin",
      label: "Admin",
      sampleEmployeeId: "EMP-001",
      description: "Full access to staff profiles, finger enrollment, attendance approvals, and audit log."
    },
    office: {
      key: "office",
      label: "Office staff",
      sampleEmployeeId: "EMP-002",
      description: "Own attendance, kiosk operation, and manual attendance entry on scanner failure (pending admin approval)."
    },
    godown: {
      key: "godown",
      label: "Godown staff",
      sampleEmployeeId: "EMP-003",
      description: "Own attendance, cylinder movements, dispatches/returns, and correction requests."
    },
    godown_manager: {
      key: "godown_manager",
      label: "Godown manager",
      sampleEmployeeId: "EMP-008",
      description: "Own attendance, godown stock management, physical counts, and damaged/missing classification."
    },
    delivery: {
      key: "delivery",
      label: "Delivery staff",
      sampleEmployeeId: "EMP-004",
      description: "Own attendance, personal trip history, and personal delivery totals only."
    },
    driver: {
      key: "driver",
      label: "Driver",
      sampleEmployeeId: "EMP-007",
      description: "Own attendance tracking only."
    }
  };

  var PAGE_PERMISSIONS = {
    dashboard: ["admin", "office", "godown", "godown_manager", "delivery", "driver"],
    staff: ["admin"],
    "staff-profile": ["admin", "office", "godown", "godown_manager", "delivery", "driver"],
    "finger-enrollment": ["admin"],
    "attendance-kiosk": ["admin", "office"],
    attendance: ["admin", "office", "godown", "godown_manager", "delivery", "driver"],
    stock: ["admin", "godown_manager", "godown", "office"],
    "stock-ledger": ["admin", "godown_manager", "godown", "office"],
    "stock-count": ["admin", "godown_manager", "godown"],
    dispatch: ["admin", "godown_manager", "godown"],
    "return": ["admin", "godown_manager", "godown"],
    trips: ["admin", "godown_manager", "godown", "office", "delivery"],
    "trip-detail": ["admin", "godown_manager", "godown", "office", "delivery"],
    corrections: ["admin", "godown_manager", "godown", "office", "delivery"],
    "daily-report": ["admin"],
    "agent-performance": ["admin"],
    planning: ["admin"],
    "audit-log": ["admin"]
  };

  var MENU_ITEMS = [
    {
      pageKey: "dashboard",
      group: "overview",
      label: "Daily overview",
      href: "dashboard.html",
      roles: ["admin", "office", "godown", "godown_manager", "delivery", "driver"]
    },
    {
      pageKey: "attendance",
      group: "attendance",
      label: "Attendance",
      href: "attendance.html",
      roles: ["admin", "office", "godown", "godown_manager", "delivery", "driver"]
    },
    {
      pageKey: "attendance-kiosk",
      group: "attendance",
      label: "Attendance kiosk",
      href: "attendance-kiosk.html",
      roles: ["admin", "office"]
    },
    {
      pageKey: "finger-enrollment",
      group: "attendance",
      label: "Finger enrollment",
      href: "finger-enrollment.html",
      roles: ["admin"]
    },
    {
      pageKey: "stock",
      group: "stock",
      label: "Stock balances",
      href: "stock.html",
      roles: ["admin", "godown_manager", "godown", "office"]
    },
    {
      pageKey: "stock-ledger",
      group: "stock",
      label: "Stock ledger",
      href: "stock-ledger.html",
      roles: ["admin", "godown_manager", "godown", "office"]
    },
    {
      pageKey: "stock-count",
      group: "stock",
      label: "Physical count",
      href: "stock-count.html",
      roles: ["admin", "godown_manager", "godown"]
    },
    {
      pageKey: "trips",
      group: "trips",
      label: "Trips",
      href: "trips.html",
      roles: ["admin", "godown_manager", "godown", "office", "delivery"]
    },
    {
      pageKey: "dispatch",
      group: "trips",
      label: "Dispatch",
      href: "dispatch.html",
      roles: ["admin", "godown_manager", "godown"]
    },
    {
      pageKey: "return",
      group: "trips",
      label: "Return",
      href: "return.html",
      roles: ["admin", "godown_manager", "godown"]
    },
    {
      pageKey: "corrections",
      group: "trips",
      label: "Corrections",
      href: "corrections.html",
      roles: ["admin", "godown_manager", "godown", "office", "delivery"]
    },
    {
      pageKey: "staff",
      group: "staff",
      label: "Staff accounts",
      href: "staff.html",
      roles: ["admin"]
    },
    {
      pageKey: "staff-profile",
      group: "staff",
      label: "My profile",
      href: "staff-profile.html",
      roles: ["admin", "office", "godown", "godown_manager", "delivery", "driver"]
    },
    {
      pageKey: "daily-report",
      group: "progress",
      label: "Daily report",
      href: "daily-report.html",
      roles: ["admin"]
    },
    {
      pageKey: "agent-performance",
      group: "progress",
      label: "Agent performance",
      href: "agent-performance.html",
      roles: ["admin"]
    },
    {
      pageKey: "planning",
      group: "progress",
      label: "Stock planning",
      href: "planning.html",
      roles: ["admin"]
    },
    {
      pageKey: "audit-log",
      group: "audit",
      label: "Audit log",
      href: "audit-log.html",
      roles: ["admin"]
    }
  ];

  var MENU_GROUPS = [
    { key: "overview", label: "Daily overview", icon: "dashboard", separate: false },
    { key: "attendance", label: "Attendance", icon: "attendance", separate: false },
    { key: "stock", label: "Stock", icon: "stock", separate: false },
    { key: "trips", label: "Trips", icon: "trips", separate: false },
    { key: "staff", label: "Staff", icon: "staff", separate: false },
    { key: "progress", label: "Progress", icon: "daily-report", separate: false },
    { key: "audit", label: "Audit log", icon: "audit-log", separate: true }
  ];

  window.HPG_AUTH = {
    ROLES: ROLE_META,

    getRoleLabel: function (roleKey) {
      return ROLE_META[roleKey] ? ROLE_META[roleKey].label : roleKey;
    },

    getActiveContext: function () {
      return window.HPG_API.getCurrentUser().then(function (signedIn) {
        if (!signedIn) {
          return {
            isSignedIn: false,
            signedInUser: null,
            effectiveUser: null,
            effectiveRole: null,
            isRoleSwitched: false
          };
        }

        if (window.HPG_API.isServerMode()) {
          return {
            isSignedIn: true,
            signedInUser: signedIn,
            effectiveUser: signedIn,
            effectiveRole: signedIn.role,
            isRoleSwitched: Boolean(signedIn.impersonatedBy)
          };
        }

        var portalEmpId = window.HPG_API.getPortalOverride();
        if (portalEmpId && signedIn.role === "admin" && portalEmpId !== signedIn.id) {
          return window.HPG_API.getEmployeeById(portalEmpId).then(function (portalUser) {
            if (portalUser && portalUser.active) {
              var imp = Object.assign({}, portalUser, {
                impersonatedBy: {
                  id: signedIn.id,
                  employeeCode: signedIn.employeeCode || signedIn.id,
                  name: signedIn.name,
                  username: signedIn.username,
                  role: "admin"
                }
              });
              return {
                isSignedIn: true,
                signedInUser: signedIn,
                effectiveUser: imp,
                effectiveRole: portalUser.role,
                isRoleSwitched: true
              };
            }
            return {
              isSignedIn: true,
              signedInUser: signedIn,
              effectiveUser: signedIn,
              effectiveRole: signedIn.role,
              isRoleSwitched: false
            };
          });
        }

        var overrideRole = window.HPG_API.getRoleOverride();
        var effectiveRole = overrideRole && ROLE_META[overrideRole] ? overrideRole : signedIn.role;

        if (effectiveRole === signedIn.role) {
          return {
            isSignedIn: true,
            signedInUser: signedIn,
            effectiveUser: signedIn,
            effectiveRole: effectiveRole,
            isRoleSwitched: false
          };
        }

        var sampleId = ROLE_META[effectiveRole].sampleEmployeeId;
        return window.HPG_API.getEmployeeById(sampleId).then(function (sampleUser) {
          return {
            isSignedIn: true,
            signedInUser: signedIn,
            effectiveUser: sampleUser || signedIn,
            effectiveRole: effectiveRole,
            isRoleSwitched: true
          };
        });
      });
    },

    canAccessPage: function (roleKey, pageKey) {
      var allowed = PAGE_PERMISSIONS[pageKey];
      if (!allowed) return false;
      return allowed.indexOf(roleKey) !== -1;
    },

    getMenuItemsForRole: function (roleKey) {
      return MENU_ITEMS.filter(function (item) {
        return item.roles.indexOf(roleKey) !== -1;
      });
    },

    getMenuGroupsForRole: function (roleKey) {
      var allowed = this.getMenuItemsForRole(roleKey);
      return MENU_GROUPS.map(function (grp) {
        var items = allowed.filter(function (it) { return it.group === grp.key; });
        return {
          key: grp.key,
          label: grp.label,
          icon: grp.icon,
          separate: grp.separate,
          items: items
        };
      }).filter(function (grp) {
        return grp.items.length > 0;
      });
    },

    signInWithCredentials: function (identifier, password) {
      return window.HPG_API.login(identifier, password);
    },

    signInAsSampleAccount: function (employeeId) {
      if (window.HPG_API.isServerMode()) {
        return Promise.resolve({ ok: false, error: "Sample sign-in is disabled in server mode." });
      }
      return window.HPG_API.getEmployeeById(employeeId).then(function (emp) {
        if (!emp) return { ok: false, error: "Sample account was not found." };
        if (!emp.active) return { ok: false, error: "This account is inactive." };
        window.HPG_API.setRoleOverride(null);
        window.HPG_API.setSession({ employeeId: emp.id, signedOut: false });
        return { ok: true, employee: emp };
      });
    },

    switchRolePreview: function (roleKey) {
      if (window.HPG_API.isServerMode() || !ROLE_META[roleKey]) {
        return Promise.resolve();
      }
      return window.HPG_API.getCurrentUser().then(function (signedIn) {
        if (!signedIn) {
          var sampleId = ROLE_META[roleKey].sampleEmployeeId;
          window.HPG_API.setSession({ employeeId: sampleId, signedOut: false });
          window.HPG_API.setRoleOverride(null);
          return;
        }
        if (signedIn.role === roleKey) {
          window.HPG_API.setRoleOverride(null);
        } else {
          window.HPG_API.setRoleOverride(roleKey);
        }
      });
    },

    signOut: function () {
      return window.HPG_API.logout();
    }
  };
})();
