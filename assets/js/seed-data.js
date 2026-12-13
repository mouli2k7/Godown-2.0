/* ==========================================================================
   Sample Seed Data (Prototype file:// fallback only)
   Loaded as a plain global script so pages work via file:// double-click.
   ========================================================================== */

window.HPG_SEED = {
  dealership: {
    name: "[Dealership name]",
    city: "Rajahmundry",
    state: "Andhra Pradesh",
    timezone: "Asia/Kolkata"
  },

  employees: [
    {
      id: "EMP-001",
      employeeCode: "EMP-001",
      name: "Rajesh Kumar",
      username: "admin",
      initials: "RK",
      role: "admin",
      phone: "9848011001",
      passcode: "1234",
      active: true,
      createdAt: "2026-10-15T09:00:00+05:30"
    },
    {
      id: "EMP-002",
      employeeCode: "EMP-002",
      name: "Lakshmi Narayana",
      username: "office1",
      initials: "LN",
      role: "office",
      phone: "9848011002",
      passcode: "1234",
      active: true,
      createdAt: "2026-10-15T09:15:00+05:30"
    },
    {
      id: "EMP-003",
      employeeCode: "EMP-003",
      name: "Mohan Rao",
      username: "godown1",
      initials: "MR",
      role: "godown",
      phone: "9848011003",
      passcode: "1234",
      active: true,
      createdAt: "2026-10-16T08:30:00+05:30"
    },
    {
      id: "EMP-004",
      employeeCode: "EMP-004",
      name: "Ramesh Kumar",
      username: "delivery1",
      initials: "RK",
      role: "delivery",
      phone: "9848011004",
      passcode: "1234",
      active: true,
      createdAt: "2026-10-16T08:45:00+05:30"
    },
    {
      id: "EMP-005",
      employeeCode: "EMP-005",
      name: "Suresh Babu",
      username: "delivery2",
      initials: "SB",
      role: "delivery",
      phone: "9848011005",
      passcode: "1234",
      active: true,
      createdAt: "2026-10-18T09:00:00+05:30"
    },
    {
      id: "EMP-006",
      employeeCode: "EMP-006",
      name: "Venkatesh Rao",
      username: "delivery3",
      initials: "VR",
      role: "delivery",
      phone: "9848011006",
      passcode: "1234",
      active: true,
      createdAt: "2026-10-20T09:00:00+05:30"
    },
    {
      id: "EMP-007",
      employeeCode: "EMP-007",
      name: "Srinivasulu G",
      username: "driver1",
      initials: "SG",
      role: "driver",
      phone: "9848011007",
      passcode: "1234",
      active: true,
      createdAt: "2026-10-22T07:30:00+05:30"
    },
    {
      id: "EMP-008",
      employeeCode: "EMP-008",
      name: "Prakash Reddy",
      username: "godown2",
      initials: "PR",
      role: "godown",
      phone: "9848011008",
      passcode: "1234",
      active: true,
      createdAt: "2026-11-01T08:00:00+05:30"
    },
    {
      id: "EMP-009",
      employeeCode: "EMP-009",
      name: "Kiran Varma",
      username: "delivery4",
      initials: "KV",
      role: "delivery",
      phone: "9848011009",
      passcode: "1234",
      active: false,
      createdAt: "2026-10-18T10:00:00+05:30"
    }
  ],

  auditLog: [
    {
      id: "AUD-0005",
      timestamp: "2026-12-12T09:15:00+05:30",
      actorId: "EMP-001",
      actorName: "Rajesh Kumar",
      actorRole: "admin",
      action: "staff_deactivated",
      targetType: "employee",
      targetId: "EMP-009",
      oldValue: "Status: Active",
      newValue: "Status: Inactive",
      summary: "Deactivated staff account for Kiran Varma (Delivery staff)."
    },
    {
      id: "AUD-0004",
      timestamp: "2026-12-11T17:40:00+05:30",
      actorId: "EMP-001",
      actorName: "Rajesh Kumar",
      actorRole: "admin",
      action: "role_changed",
      targetType: "employee",
      targetId: "EMP-008",
      oldValue: "Role: Delivery staff",
      newValue: "Role: Godown staff",
      summary: "Changed role for Prakash Reddy from Delivery staff to Godown staff."
    },
    {
      id: "AUD-0003",
      timestamp: "2026-12-10T11:20:00+05:30",
      actorId: "EMP-001",
      actorName: "Rajesh Kumar",
      actorRole: "admin",
      action: "staff_updated",
      targetType: "employee",
      targetId: "EMP-003",
      oldValue: "Phone: 9848011099",
      newValue: "Phone: 9848011003",
      summary: "Updated contact phone number for Mohan Rao (Godown staff)."
    },
    {
      id: "AUD-0002",
      timestamp: "2026-11-01T08:05:00+05:30",
      actorId: "EMP-001",
      actorName: "Rajesh Kumar",
      actorRole: "admin",
      action: "staff_created",
      targetType: "employee",
      targetId: "EMP-008",
      oldValue: "None",
      newValue: "Prakash Reddy (godown2, Delivery staff)",
      summary: "Created staff account EMP-008 for Prakash Reddy."
    },
    {
      id: "AUD-0001",
      timestamp: "2026-10-15T09:05:00+05:30",
      actorId: "EMP-001",
      actorName: "Rajesh Kumar",
      actorRole: "admin",
      action: "system_initialized",
      targetType: "system",
      targetId: "SYS-01",
      oldValue: "None",
      newValue: "Initial staff roster (8 active accounts)",
      summary: "Initialized dealership accounts and role assignments."
    }
  ]
};
