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
      href: "stock.html",
      actionLabel: "Open stock",
      secondaryHref: "stock-ledger.html",
      secondaryLabel: "Open ledger",
      status: "Ready",
      desc: "Track full, empty, damaged, and missing cylinders with balances derived strictly from ledger entries."
    },
    {
      title: "Delivery trips and fingerprint confirmation",
      phase: "Phase 4",
      href: "dispatch.html",
      actionLabel: "Open dispatch",
      secondaryHref: "trips.html",
      secondaryLabel: "View trips",
      status: "Ready",
      desc: "Confirm godown dispatches and returns with delivery agent fingerprints and track trip durations."
    },
    {
      title: "Correction requests",
      phase: "Phase 5",
      href: "corrections.html",
      actionLabel: "Review queue",
      secondaryHref: "audit-log.html",
      secondaryLabel: "Audit history",
      status: "Ready",
      desc: "Review godown correction requests side by side and approve or reject changes with full audit history."
    },
    {
      title: "Daily report and stock planning",
      phase: "Phase 6",
      href: "daily-report.html",
      actionLabel: "Open daily report",
      secondaryHref: "planning.html",
      secondaryLabel: "Stock planning",
      status: "Ready",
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
    },
    {
      title: "Cylinder stock & trips (read-only)",
      phase: "Phase 5",
      href: "trips.html",
      actionLabel: "View trips",
      secondaryHref: "stock-ledger.html",
      secondaryLabel: "View ledger",
      status: "Ready",
      desc: "Read-only access to confirmed delivery trips and ledger entries so you can spot mistakes and file correction requests."
    },
    {
      title: "Correction requests",
      phase: "Phase 5",
      href: "corrections.html",
      actionLabel: "Open corrections",
      status: "Ready",
      desc: "Submit correction requests with a written reason for confirmed trips or stock ledger entries (pending admin approval)."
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
      href: "stock.html",
      actionLabel: "Open stock",
      secondaryHref: "stock-ledger.html",
      secondaryLabel: "Open ledger",
      status: "Ready",
      desc: "View cylinder balances, ledger movements, and physical counts at the godown (view-only)."
    },
    {
      title: "Dispatch and return confirmation",
      phase: "Phase 4",
      href: "dispatch.html",
      actionLabel: "Open dispatch",
      secondaryHref: "return.html",
      secondaryLabel: "Open return",
      status: "Ready",
      desc: "Record outgoing full cylinders and returned empties/undelivered cylinders verified by the delivery agent's fingerprint."
    },
    {
      title: "Correction requests",
      phase: "Phase 5",
      href: "corrections.html",
      actionLabel: "Open corrections",
      status: "Ready",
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
      href: "stock.html",
      actionLabel: "Open stock",
      secondaryHref: "stock-count.html",
      secondaryLabel: "Physical count",
      status: "Ready",
      desc: "Record stock movements, classify damaged or missing cylinders, and take start/end-of-day physical counts."
    },
    {
      title: "Dispatch and return confirmation",
      phase: "Phase 4",
      href: "dispatch.html",
      actionLabel: "Open dispatch",
      secondaryHref: "return.html",
      secondaryLabel: "Open return",
      status: "Ready",
      desc: "Record outgoing full cylinders and returned empties/undelivered cylinders verified by the delivery agent's fingerprint."
    },
    {
      title: "Correction requests",
      phase: "Phase 5",
      href: "corrections.html",
      actionLabel: "Open corrections",
      status: "Ready",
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
      href: "trips.html",
      actionLabel: "View my trips",
      secondaryHref: "corrections.html",
      secondaryLabel: "Report mistake",
      status: "Ready",
      desc: "View your own dispatch quantities, returned undelivered cylinders, completed deliveries, and report mistakes on your own trips."
    },
    {
      title: "Correction requests",
      phase: "Phase 5",
      href: "corrections.html",
      actionLabel: "My correction requests",
      status: "Ready",
      desc: "Report a mistake on one of your own confirmed trips with a reason (pending admin approval)."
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
