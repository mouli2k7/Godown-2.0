const VALID_ROLES = ["admin", "office", "godown", "godown_manager", "delivery", "driver"];

const ROLE_LABELS = {
  admin: "Admin",
  office: "Office staff",
  godown: "Godown staff",
  godown_manager: "Godown manager",
  delivery: "Delivery staff",
  driver: "Driver"
};

const ROLE_MODULES = {
  admin: [
    {
      title: "Staff management and attendance",
      phase: "Phase 2",
      href: "attendance.html",
      actionLabel: "Open attendance",
      status: "Ready",
      desc: "Enroll three fingers per employee, run the entrance kiosk, approve manual entries, and review working hours."
    },
    {
      title: "Cylinder stock ledger",
      phase: "Phase 3",
      desc: "Track full, empty, damaged, and missing cylinders with balances derived strictly from ledger entries."
    },
    {
      title: "Delivery trips and fingerprint confirmation",
      phase: "Phase 4",
      desc: "Confirm godown dispatches and returns with delivery agent fingerprints and track trip durations."
    },
    {
      title: "Correction requests",
      phase: "Phase 5",
      desc: "Review godown correction requests side by side and approve or reject changes with full audit history."
    },
    {
      title: "Daily report and stock planning",
      phase: "Phase 6",
      desc: "Review opening/closing stock, per-agent statistics, pending orders, and next-day shortfall readiness."
    }
  ],
  office: [
    {
      title: "My attendance",
      phase: "Phase 2",
      href: "attendance.html",
      actionLabel: "Open attendance",
      status: "Ready",
      desc: "View your own attendance history and enter manual attendance when the scanner fails (pending admin approval)."
    }
  ],
  godown: [
    {
      title: "My attendance",
      phase: "Phase 2",
      href: "attendance.html",
      actionLabel: "Open my attendance",
      status: "Ready",
      desc: "View your own check-in, check-out, and working hours."
    },
    {
      title: "Cylinder stock movements",
      phase: "Phase 3",
      desc: "View relevant cylinder movements and balances at the godown without directly editing confirmed entries."
    },
    {
      title: "Dispatch and return confirmation",
      phase: "Phase 4",
      desc: "Record outgoing full cylinders and returned empties/undelivered cylinders verified by the delivery agent's fingerprint."
    },
    {
      title: "Correction requests",
      phase: "Phase 5",
      desc: "Submit correction requests with a reason when a confirmed record needs administrator review."
    }
  ],
  godown_manager: [
    {
      title: "My attendance",
      phase: "Phase 2",
      href: "attendance.html",
      actionLabel: "Open my attendance",
      status: "Ready",
      desc: "View your own check-in, check-out, and working hours."
    },
    {
      title: "Cylinder stock ledger and physical counts",
      phase: "Phase 3",
      desc: "Manage stock movements, record start/end-of-day physical counts, and classify damaged or missing cylinders."
    },
    {
      title: "Dispatch and return confirmation",
      phase: "Phase 4",
      desc: "Record outgoing full cylinders and returned empties/undelivered cylinders verified by the delivery agent's fingerprint."
    },
    {
      title: "Correction requests",
      phase: "Phase 5",
      desc: "Submit correction requests with a reason when a confirmed record needs administrator review."
    }
  ],
  delivery: [
    {
      title: "My attendance",
      phase: "Phase 2",
      href: "attendance.html",
      actionLabel: "Open my attendance",
      status: "Ready",
      desc: "View your own check-in, check-out, and working hours."
    },
    {
      title: "My trips and deliveries",
      phase: "Phase 4",
      desc: "View your own dispatch quantities, returned undelivered cylinders, completed deliveries, and trip durations."
    }
  ],
  driver: [
    {
      title: "My attendance",
      phase: "Phase 2",
      href: "attendance.html",
      actionLabel: "Open my attendance",
      status: "Ready",
      desc: "View your own check-in, check-out, and working hours."
    }
  ]
};

function isValidRole(role) {
  return VALID_ROLES.includes(role);
}

function getRoleLabel(role) {
  return ROLE_LABELS[role] || role;
}

function getModulesForRole(role) {
  return ROLE_MODULES[role] || [];
}

module.exports = {
  VALID_ROLES,
  ROLE_LABELS,
  ROLE_MODULES,
  isValidRole,
  getRoleLabel,
  getModulesForRole
};
