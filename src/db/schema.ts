// ERAM Meeting Planner — Phase 1 schema (Drizzle ORM, PostgreSQL)
// Users, roles, branches, business units, groups, client master, auth tokens, audit log.
import { relations, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

// SUPER_ADMIN: the parent company (Eram Holding), sees everything. ADMIN: manages the business units they belong to.
export const roleEnum = pgEnum("role", ["SUPER_ADMIN", "ADMIN", "USER"]);
export const userStatusEnum = pgEnum("user_status", ["ACTIVE", "INACTIVE"]);
export const groupTypeEnum = pgEnum("group_type", ["DEPARTMENT", "BRANCH", "PROJECT", "CLIENT_ACCOUNT", "OTHER"]);
export const groupStatusEnum = pgEnum("group_status", ["ACTIVE", "ARCHIVED"]);
export const clientTypeEnum = pgEnum("client_type", ["CLIENT", "PROSPECT", "PARTNER", "VENDOR"]);
export const clientStatusEnum = pgEnum("client_status", ["ACTIVE", "INACTIVE", "PENDING_REVIEW"]);
/** Where the relationship with a client stands (BD status): not started, phases 1–4, or lost / on hold. */
export const bdStageEnum = pgEnum("bd_stage", ["NOT_STARTED", "INTRODUCTION", "QUALIFIED", "TENDERING", "AWARDED", "LOST_ON_HOLD"]);
export const tokenTypeEnum = pgEnum("token_type", ["SET_PASSWORD", "RESET_PASSWORD"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date());

export const branches = pgTable("branches", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 100 }).notNull().unique(),
  active: boolean("active").default(true).notNull(),
  createdAt: createdAt(),
});

export const businessUnits = pgTable("business_units", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 100 }).notNull().unique(),
  /** Short code (e.g. ENG) used in client codes; set by the Super Admin. */
  code: varchar("code", { length: 6 }).notNull().unique(),
  active: boolean("active").default(true).notNull(),
  /** Listed on the public vendor registration portal. Off for a new unit until its Admins switch it on. */
  acceptsVendorApps: boolean("accepts_vendor_apps").default(false).notNull(),
  createdAt: createdAt(),
});

export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    fullName: varchar("full_name", { length: 100 }).notNull(),
    username: varchar("username", { length: 50 }).notNull().unique(),
    email: varchar("email", { length: 150 }).notNull().unique(),
    employeeId: varchar("employee_id", { length: 20 }).unique(),
    role: roleEnum("role").default("USER").notNull(),
    branchId: integer("branch_id")
      .notNull()
      .references(() => branches.id),
    /** Primary (home) business unit. Access covers every unit in user_business_units, which always includes this one. */
    businessUnitId: integer("business_unit_id")
      .notNull()
      .references(() => businessUnits.id),
    designation: varchar("designation", { length: 100 }),
    mobile: varchar("mobile", { length: 20 }),
    status: userStatusEnum("status").default("ACTIVE").notNull(),
    passwordHash: text("password_hash"),
    failedLogins: integer("failed_logins").default(0).notNull(),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
    /** The person's folder name in file storage (e.g. U12_jane-doe), fixed at their first upload. */
    storageFolder: varchar("storage_folder", { length: 80 }),
    /** Storage key of the person's signature image (PNG), stamped into documents they approve. */
    signatureKey: varchar("signature_key", { length: 300 }),
    createdById: integer("created_by_id"),
    updatedById: integer("updated_by_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("users_branch_idx").on(t.branchId), index("users_status_idx").on(t.status)],
);

/** Business units a user (or admin) has access to. Users see clients and meetings of these units. */
export const userBusinessUnits = pgTable(
  "user_business_units",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    businessUnitId: integer("business_unit_id")
      .notNull()
      .references(() => businessUnits.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.businessUnitId] }), index("user_business_units_bu_idx").on(t.businessUnitId)],
);

/**
 * Reporting lines: a user can have several managers. Managers see the tasks and meetings of everyone under
 * them (reportees' reportees too). No separate role: anyone with reportees is a manager.
 */
export const userManagers = pgTable(
  "user_managers",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    managerId: integer("manager_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.managerId] }), index("user_managers_manager_idx").on(t.managerId)],
);

export const groups = pgTable("groups", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 100 }).notNull().unique(),
  description: varchar("description", { length: 500 }),
  type: groupTypeEnum("type").notNull(),
  leadUserId: integer("lead_user_id").references(() => users.id),
  status: groupStatusEnum("status").default("ACTIVE").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const groupMembers = pgTable(
  "group_members",
  {
    groupId: integer("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    addedAt: timestamp("added_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.userId] }), index("group_members_user_idx").on(t.userId)],
);

export const clients = pgTable(
  "clients",
  {
    id: serial("id").primaryKey(),
    name: varchar("name", { length: 150 }).notNull(),
    shortCode: varchar("short_code", { length: 10 }),
    /**
     * System code such as CL-ENG-0007, for reports shared without client details. Assigned by a database
     * trigger when the client is added (its business unit's code + one company-wide running number) and
     * never changed afterwards, even if the client moves to another unit.
     */
    clientCode: varchar("client_code", { length: 20 }).unique(),
    /** The client's folder name in file storage (e.g. CL-ENG-0007_acme-oil), fixed at the first upload so renames don't split it. */
    storageFolder: varchar("storage_folder", { length: 80 }),
    /** The one business unit the client belongs to. Decides who sees the client and which unit's reports it's in. */
    businessUnitId: integer("business_unit_id")
      .notNull()
      .references(() => businessUnits.id),
    type: clientTypeEnum("type").default("PROSPECT").notNull(),
    industry: varchar("industry", { length: 100 }),
    country: varchar("country", { length: 100 }).notNull(),
    city: varchar("city", { length: 100 }),
    website: varchar("website", { length: 200 }),
    accountOwnerId: integer("account_owner_id").references(() => users.id),
    accountGroupId: integer("account_group_id").references(() => groups.id),
    bdStage: bdStageEnum("bd_stage"),
    targetBatch: varchar("target_batch", { length: 50 }), // e.g. "Batch 1" on the BD Target Schedule
    /** Sales territory, for grouping and filtering clients (free text, e.g. "Eastern Province"). */
    territory: varchar("territory", { length: 100 }),
    status: clientStatusEnum("status").default("ACTIVE").notNull(),
    notes: text("notes"),
    createdById: integer("created_by_id").references(() => users.id),
    /** The bulk upload that created the client, if any (see clientImports). */
    importId: integer("import_id").references((): AnyPgColumn => clientImports.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  // One client per name and business unit, ignoring case. The same company can be a client of several units
  // (each with its own record, bids and vendor registration); Super Admins see those as competing units.
  (t) => [
    index("clients_status_idx").on(t.status),
    index("clients_bu_idx").on(t.businessUnitId),
    index("clients_territory_idx").on(sql`lower(${t.territory})`),
    index("clients_import_idx").on(t.importId),
    uniqueIndex("clients_name_bu_lower_idx").on(sql`lower(${t.name})`, t.businessUnitId),
  ],
);

export const clientContacts = pgTable(
  "client_contacts",
  {
    id: serial("id").primaryKey(),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    designation: varchar("designation", { length: 100 }),
    email: varchar("email", { length: 150 }),
    phone: varchar("phone", { length: 30 }),
    isPrimary: boolean("is_primary").default(false).notNull(),
    /** Who added the contact. Private contacts are seen only by the owner, people they share them with, and Super Admins. */
    ownerId: integer("owner_id").references(() => users.id, { onDelete: "set null" }),
    /** Shared: everyone who can see the client sees the contact. */
    shared: boolean("shared").default(false).notNull(),
    /** Deleting only flags the contact; Super Admins can still see and restore it. */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedById: integer("deleted_by_id").references(() => users.id, { onDelete: "set null" }),
    /** The bulk upload that added the contact, if any. */
    importId: integer("import_id").references((): AnyPgColumn => clientImports.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("client_contacts_client_idx").on(t.clientId), index("client_contacts_import_idx").on(t.importId)],
);

/**
 * One bulk upload of clients (a real one, not "Check only"). Clients and contacts it adds carry its id, and the
 * values it overwrote on existing clients are kept in clientImportChanges, so an upload can be traced and undone.
 */
export const clientImports = pgTable("client_imports", {
  id: serial("id").primaryKey(),
  /** What was uploaded: CLIENTS (client upload), VENDOR_REGS (vendor registration upload) or CONTACTS. */
  kind: varchar("kind", { length: 20 }).default("CLIENTS").notNull(),
  fileName: varchar("file_name", { length: 255 }).notNull(),
  createdById: integer("created_by_id").references(() => users.id, { onDelete: "set null" }),
  created: integer("created").default(0).notNull(),
  updated: integer("updated").default(0).notNull(),
  contactsAdded: integer("contacts_added").default(0).notNull(),
  skipped: integer("skipped").default(0).notNull(),
  createdAt: createdAt(),
});

/**
 * A record an upload (vendor registrations, contacts) changed: the fields it set, with their values before and
 * after. Client uploads keep theirs in clientImportChanges.
 */
export const importChanges = pgTable(
  "import_changes",
  {
    id: serial("id").primaryKey(),
    importId: integer("import_id")
      .notNull()
      .references(() => clientImports.id, { onDelete: "cascade" }),
    /** vendor_reg or contact */
    entity: varchar("entity", { length: 20 }).notNull(),
    recordId: integer("record_id").notNull(),
    before: jsonb("before").$type<Record<string, unknown>>().notNull(),
    after: jsonb("after").$type<Record<string, unknown>>().notNull(),
  },
  (t) => [index("import_changes_import_idx").on(t.importId), index("import_changes_record_idx").on(t.entity, t.recordId)],
);

/** An existing client an upload changed: the fields it set, with their values before and after. */
export const clientImportChanges = pgTable(
  "client_import_changes",
  {
    id: serial("id").primaryKey(),
    importId: integer("import_id")
      .notNull()
      .references(() => clientImports.id, { onDelete: "cascade" }),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    before: jsonb("before").$type<Record<string, unknown>>().notNull(),
    after: jsonb("after").$type<Record<string, unknown>>().notNull(),
  },
  (t) => [index("client_import_changes_import_idx").on(t.importId), index("client_import_changes_client_idx").on(t.clientId)],
);

/** People a contact is shared with individually ("Selected people"); `shared` = everyone who can see the client. */
/** The last time each person opened each client's page: one row per person and client, for "Recent clients". */
export const clientViews = pgTable(
  "client_views",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    viewedAt: timestamp("viewed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.clientId] }), index("client_views_user_idx").on(t.userId, t.viewedAt)],
);

export const contactShares = pgTable(
  "contact_shares",
  {
    contactId: integer("contact_id")
      .notNull()
      .references(() => clientContacts.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.contactId, t.userId] }), index("contact_shares_user_idx").on(t.userId)],
);

export const authTokens = pgTable("auth_tokens", {
  id: serial("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  type: tokenTypeEnum("type").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: createdAt(),
});

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").references(() => users.id),
    action: varchar("action", { length: 50 }).notNull(),
    entity: varchar("entity", { length: 50 }).notNull(),
    entityId: integer("entity_id"),
    details: jsonb("details"),
    ip: varchar("ip", { length: 64 }),
    createdAt: createdAt(),
  },
  (t) => [index("audit_entity_idx").on(t.entity, t.entityId), index("audit_created_idx").on(t.createdAt), index("audit_user_created_idx").on(t.userId, t.createdAt)],
);

// ---------- relations (for db.query.* with nested reads) ----------
export const branchesRelations = relations(branches, ({ many }) => ({ users: many(users) }));
export const businessUnitsRelations = relations(businessUnits, ({ many }) => ({
  users: many(users),
  members: many(userBusinessUnits),
  clients: many(clients),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  branch: one(branches, { fields: [users.branchId], references: [branches.id] }),
  businessUnit: one(businessUnits, { fields: [users.businessUnitId], references: [businessUnits.id] }),
  memberships: many(groupMembers),
  businessUnits: many(userBusinessUnits),
}));

export const userBusinessUnitsRelations = relations(userBusinessUnits, ({ one }) => ({
  user: one(users, { fields: [userBusinessUnits.userId], references: [users.id] }),
  businessUnit: one(businessUnits, { fields: [userBusinessUnits.businessUnitId], references: [businessUnits.id] }),
}));

export const groupsRelations = relations(groups, ({ one, many }) => ({
  lead: one(users, { fields: [groups.leadUserId], references: [users.id] }),
  members: many(groupMembers),
  clients: many(clients),
}));

export const groupMembersRelations = relations(groupMembers, ({ one }) => ({
  group: one(groups, { fields: [groupMembers.groupId], references: [groups.id] }),
  user: one(users, { fields: [groupMembers.userId], references: [users.id] }),
}));

export const clientsRelations = relations(clients, ({ one, many }) => ({
  accountOwner: one(users, { fields: [clients.accountOwnerId], references: [users.id] }),
  accountGroup: one(groups, { fields: [clients.accountGroupId], references: [groups.id] }),
  createdBy: one(users, { fields: [clients.createdById], references: [users.id] }),
  businessUnit: one(businessUnits, { fields: [clients.businessUnitId], references: [businessUnits.id] }),
  contacts: many(clientContacts),
  meetings: many(meetings),
  tasks: many(tasks),
}));

export const clientContactsRelations = relations(clientContacts, ({ one, many }) => ({
  client: one(clients, { fields: [clientContacts.clientId], references: [clients.id] }),
  owner: one(users, { fields: [clientContacts.ownerId], references: [users.id] }),
  shares: many(contactShares),
}));

export const contactSharesRelations = relations(contactShares, ({ one }) => ({
  contact: one(clientContacts, { fields: [contactShares.contactId], references: [clientContacts.id] }),
  user: one(users, { fields: [contactShares.userId], references: [users.id] }),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  user: one(users, { fields: [auditLogs.userId], references: [users.id] }),
}));

// =====================================================================
// Phase 2 — Meetings (fields follow the ERAM Holdings Client Meeting Planner sheet)
// =====================================================================
export const priorityEnum = pgEnum("priority", ["HIGH", "MEDIUM", "LOW"]);
export const meetingStatusEnum = pgEnum("meeting_status", [
  "TO_BE_SCHEDULED",
  "SCHEDULED",
  "CONFIRMED",
  "COMPLETED",
  "POSTPONED",
  "CANCELLED",
]);
export const meetingTypeEnum = pgEnum("meeting_type", ["CLIENT_MEETING", "INTERNAL", "FOLLOW_UP", "PRESENTATION", "SITE_VISIT"]);
export const meetingModeEnum = pgEnum("meeting_mode", ["IN_PERSON", "TEAMS", "ZOOM", "PHONE"]);
export const briefStatusEnum = pgEnum("brief_status", ["DRAFT", "SUBMITTED"]);

export const meetings = pgTable(
  "meetings",
  {
    id: serial("id").primaryKey(),
    title: varchar("title", { length: 200 }).notNull(),
    priority: priorityEnum("priority").default("MEDIUM").notNull(),
    clientId: integer("client_id").references(() => clients.id),
    location: varchar("location", { length: 150 }), // Country / Location
    mode: meetingModeEnum("mode").default("IN_PERSON").notNull(), // Location / Platform
    venue: varchar("venue", { length: 300 }), // address or meeting link
    clientContactsText: varchar("client_contacts_text", { length: 500 }), // contacts not in the client master
    type: meetingTypeEnum("type").default("CLIENT_MEETING").notNull(),
    startAt: timestamp("start_at", { withTimezone: true }), // blank while To Be Scheduled
    endAt: timestamp("end_at", { withTimezone: true }),
    status: meetingStatusEnum("status").default("TO_BE_SCHEDULED").notNull(),
    objective: text("objective").notNull(), // Meeting Objective / Agenda
    documents: text("documents"), // Presentation / Documents
    nextAction: text("next_action"),
    followUpDate: timestamp("follow_up_date", { mode: "string", withTimezone: false }),
    notes: text("notes"),
    organiserId: integer("organiser_id")
      .notNull()
      .references(() => users.id),
    parentMeetingId: integer("parent_meeting_id").references((): AnyPgColumn => meetings.id), // follow-up of
    icsSequence: integer("ics_sequence").default(0).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("meetings_start_idx").on(t.startAt), index("meetings_client_idx").on(t.clientId), index("meetings_status_idx").on(t.status)],
);

/** ERAM attendees. Group members are copied in at save time (viaGroupId set); past meetings keep their list. */
export const meetingAttendees = pgTable(
  "meeting_attendees",
  {
    meetingId: integer("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    viaGroupId: integer("via_group_id").references(() => groups.id, { onDelete: "set null" }),
    attended: boolean("attended"),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.userId] }), index("meeting_attendees_user_idx").on(t.userId)],
);

export const meetingGroups = pgTable(
  "meeting_groups",
  {
    meetingId: integer("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    groupId: integer("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.groupId] })],
);

export const meetingContacts = pgTable(
  "meeting_contacts",
  {
    meetingId: integer("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    contactId: integer("contact_id")
      .notNull()
      .references(() => clientContacts.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.contactId] })],
);

export const meetingBusinessUnits = pgTable(
  "meeting_business_units",
  {
    meetingId: integer("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    businessUnitId: integer("business_unit_id")
      .notNull()
      .references(() => businessUnits.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.businessUnitId] })],
);

/** Action owner(s) for the meeting's Next Action. */
export const meetingActionOwners = pgTable(
  "meeting_action_owners",
  {
    meetingId: integer("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.userId] }), index("meeting_action_owners_user_idx").on(t.userId)],
);

/** Meeting Brief — one per meeting, fields from the ERAM Holdings Meeting Brief sheet. */
export const meetingBriefs = pgTable("meeting_briefs", {
  id: serial("id").primaryKey(),
  meetingId: integer("meeting_id")
    .notNull()
    .unique()
    .references(() => meetings.id, { onDelete: "cascade" }),
  clientAttendees: text("client_attendees"),
  discussionPoints: text("discussion_points"),
  outcomes: text("outcomes"), // Key Outcomes / Opportunities
  documentsUsed: text("documents_used"),
  nextFollowUpDate: timestamp("next_follow_up_date", { mode: "string", withTimezone: false }),
  status: briefStatusEnum("status").default("DRAFT").notNull(),
  version: integer("version").default(1).notNull(),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  submittedById: integer("submitted_by_id").references(() => users.id),
  followUpMeetingId: integer("follow_up_meeting_id").references(() => meetings.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Agreed Actions rows on the brief (action, owner, deadline). Become tasks in Phase 3. */
export const briefActions = pgTable("brief_actions", {
  id: serial("id").primaryKey(),
  briefId: integer("brief_id")
    .notNull()
    .references(() => meetingBriefs.id, { onDelete: "cascade" }),
  position: integer("position").default(0).notNull(),
  action: text("action").notNull(),
  ownerUserId: integer("owner_user_id").references(() => users.id),
  ownerGroupId: integer("owner_group_id").references(() => groups.id),
  deadline: timestamp("deadline", { mode: "string", withTimezone: false }),
});

/** Everything that happens to a meeting: created, rescheduled, attendees changed, status, brief… */
export const meetingActivity = pgTable(
  "meeting_activity",
  {
    id: serial("id").primaryKey(),
    meetingId: integer("meeting_id")
      .notNull()
      .references(() => meetings.id, { onDelete: "cascade" }),
    userId: integer("user_id").references(() => users.id),
    action: varchar("action", { length: 50 }).notNull(),
    details: jsonb("details"),
    createdAt: createdAt(),
  },
  (t) => [index("meeting_activity_idx").on(t.meetingId, t.createdAt)],
);

export const meetingsRelations = relations(meetings, ({ one, many }) => ({
  client: one(clients, { fields: [meetings.clientId], references: [clients.id] }),
  organiser: one(users, { fields: [meetings.organiserId], references: [users.id] }),
  attendees: many(meetingAttendees),
  groups: many(meetingGroups),
  contacts: many(meetingContacts),
  businessUnits: many(meetingBusinessUnits),
  actionOwners: many(meetingActionOwners),
  brief: one(meetingBriefs, { fields: [meetings.id], references: [meetingBriefs.meetingId] }),
}));
export const meetingAttendeesRelations = relations(meetingAttendees, ({ one }) => ({
  meeting: one(meetings, { fields: [meetingAttendees.meetingId], references: [meetings.id] }),
  user: one(users, { fields: [meetingAttendees.userId], references: [users.id] }),
  viaGroup: one(groups, { fields: [meetingAttendees.viaGroupId], references: [groups.id] }),
}));
export const meetingGroupsRelations = relations(meetingGroups, ({ one }) => ({
  meeting: one(meetings, { fields: [meetingGroups.meetingId], references: [meetings.id] }),
  group: one(groups, { fields: [meetingGroups.groupId], references: [groups.id] }),
}));
export const meetingContactsRelations = relations(meetingContacts, ({ one }) => ({
  meeting: one(meetings, { fields: [meetingContacts.meetingId], references: [meetings.id] }),
  contact: one(clientContacts, { fields: [meetingContacts.contactId], references: [clientContacts.id] }),
}));
export const meetingBusinessUnitsRelations = relations(meetingBusinessUnits, ({ one }) => ({
  meeting: one(meetings, { fields: [meetingBusinessUnits.meetingId], references: [meetings.id] }),
  businessUnit: one(businessUnits, { fields: [meetingBusinessUnits.businessUnitId], references: [businessUnits.id] }),
}));
export const meetingActionOwnersRelations = relations(meetingActionOwners, ({ one }) => ({
  meeting: one(meetings, { fields: [meetingActionOwners.meetingId], references: [meetings.id] }),
  user: one(users, { fields: [meetingActionOwners.userId], references: [users.id] }),
}));
export const meetingBriefsRelations = relations(meetingBriefs, ({ one, many }) => ({
  meeting: one(meetings, { fields: [meetingBriefs.meetingId], references: [meetings.id] }),
  actions: many(briefActions),
  submittedBy: one(users, { fields: [meetingBriefs.submittedById], references: [users.id] }),
}));
export const briefActionsRelations = relations(briefActions, ({ one }) => ({
  brief: one(meetingBriefs, { fields: [briefActions.briefId], references: [meetingBriefs.id] }),
  owner: one(users, { fields: [briefActions.ownerUserId], references: [users.id] }),
  ownerGroup: one(groups, { fields: [briefActions.ownerGroupId], references: [groups.id] }),
}));
export const meetingActivityRelations = relations(meetingActivity, ({ one }) => ({
  meeting: one(meetings, { fields: [meetingActivity.meetingId], references: [meetings.id] }),
  user: one(users, { fields: [meetingActivity.userId], references: [users.id] }),
}));

// =====================================================================
// Phase 3 — Task planner
// =====================================================================
export const taskStatusEnum = pgEnum("task_status", ["NOT_STARTED", "STARTED", "IN_PROGRESS", "ON_HOLD", "COMPLETED", "CANCELLED"]);
export const taskCategoryEnum = pgEnum("task_category", ["MARKET_RESEARCH", "MIR_REPORT", "APPROACH", "FOLLOW_UP", "PRESENTATION", "GENERAL"]);

export const tasks = pgTable(
  "tasks",
  {
    id: serial("id").primaryKey(),
    title: varchar("title", { length: 200 }).notNull(),
    description: text("description"),
    category: taskCategoryEnum("category").default("GENERAL").notNull(),
    meetingId: integer("meeting_id").references(() => meetings.id, { onDelete: "set null" }),
    clientId: integer("client_id").references(() => clients.id, { onDelete: "set null" }),
    /** Set on a subtask: the task it belongs to (one level only). Deleting the task deletes its subtasks. */
    parentTaskId: integer("parent_task_id").references((): AnyPgColumn => tasks.id, { onDelete: "cascade" }),
    /** The one business unit the task belongs to: drives BU filters, dashboards and BU Admin visibility. */
    businessUnitId: integer("business_unit_id")
      .notNull()
      .references(() => businessUnits.id),
    priority: priorityEnum("priority").default("MEDIUM").notNull(),
    startDate: timestamp("start_date", { mode: "string", withTimezone: false }),
    dueDate: timestamp("due_date", { mode: "string", withTimezone: false }),
    status: taskStatusEnum("status").default("NOT_STARTED").notNull(),
    percent: integer("percent").default(0).notNull(),
    /** Set when the task came from an agreed action on a Meeting Brief (brief + row position). */
    sourceBriefId: integer("source_brief_id").references(() => meetingBriefs.id, { onDelete: "set null" }),
    sourcePosition: integer("source_position"),
    /** The brief_actions row this task came from — stays the same when the brief is edited. */
    sourceActionId: integer("source_action_id").references(() => briefActions.id, { onDelete: "set null" }),
    /** Set when the task is the meeting's own Next action / Follow-up date (kept in step when the meeting is edited). */
    fromMeetingFollowUp: boolean("from_meeting_follow_up").default(false).notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdById: integer("created_by_id").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("tasks_due_idx").on(t.dueDate),
    index("tasks_status_idx").on(t.status),
    index("tasks_client_idx").on(t.clientId),
    index("tasks_source_idx").on(t.sourceBriefId, t.sourcePosition),
    index("tasks_parent_idx").on(t.parentTaskId),
    index("tasks_bu_idx").on(t.businessUnitId),
  ],
);

/** People on a task. Group members are copied in when the task is saved (viaGroupId set). */
export const taskAssignees = pgTable(
  "task_assignees",
  {
    taskId: integer("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    viaGroupId: integer("via_group_id").references(() => groups.id, { onDelete: "set null" }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("task_assignees_user_idx").on(t.userId)],
);

export const taskGroups = pgTable(
  "task_groups",
  {
    taskId: integer("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    groupId: integer("group_id")
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.groupId] })],
);

/** People following a task without working on it: they see it (and its subtasks), comment, and get updates. */
export const taskWatchers = pgTable(
  "task_watchers",
  {
    taskId: integer("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    addedById: integer("added_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.userId] }), index("task_watchers_user_idx").on(t.userId)],
);

export const taskComments = pgTable(
  "task_comments",
  {
    id: serial("id").primaryKey(),
    taskId: integer("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("task_comments_task_idx").on(t.taskId)],
);

export const taskActivity = pgTable(
  "task_activity",
  {
    id: serial("id").primaryKey(),
    taskId: integer("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: integer("user_id").references(() => users.id),
    action: varchar("action", { length: 50 }).notNull(),
    details: jsonb("details"),
    createdAt: createdAt(),
  },
  (t) => [index("task_activity_idx").on(t.taskId, t.createdAt)],
);

export const tasksRelations = relations(tasks, ({ one, many }) => ({
  meeting: one(meetings, { fields: [tasks.meetingId], references: [meetings.id] }),
  client: one(clients, { fields: [tasks.clientId], references: [clients.id] }),
  createdBy: one(users, { fields: [tasks.createdById], references: [users.id] }),
  assignees: many(taskAssignees),
  watchers: many(taskWatchers),
  groups: many(taskGroups),
  parent: one(tasks, { fields: [tasks.parentTaskId], references: [tasks.id], relationName: "subtasks" }),
  businessUnit: one(businessUnits, { fields: [tasks.businessUnitId], references: [businessUnits.id] }),
  subtasks: many(tasks, { relationName: "subtasks" }),
  comments: many(taskComments),
}));
export const taskAssigneesRelations = relations(taskAssignees, ({ one }) => ({
  task: one(tasks, { fields: [taskAssignees.taskId], references: [tasks.id] }),
  user: one(users, { fields: [taskAssignees.userId], references: [users.id] }),
  viaGroup: one(groups, { fields: [taskAssignees.viaGroupId], references: [groups.id] }),
}));
export const taskWatchersRelations = relations(taskWatchers, ({ one }) => ({
  task: one(tasks, { fields: [taskWatchers.taskId], references: [tasks.id] }),
  user: one(users, { fields: [taskWatchers.userId], references: [users.id] }),
}));
export const taskGroupsRelations = relations(taskGroups, ({ one }) => ({
  task: one(tasks, { fields: [taskGroups.taskId], references: [tasks.id] }),
  group: one(groups, { fields: [taskGroups.groupId], references: [groups.id] }),
}));
export const taskCommentsRelations = relations(taskComments, ({ one }) => ({
  task: one(tasks, { fields: [taskComments.taskId], references: [tasks.id] }),
  user: one(users, { fields: [taskComments.userId], references: [users.id] }),
}));
export const taskActivityRelations = relations(taskActivity, ({ one }) => ({
  task: one(tasks, { fields: [taskActivity.taskId], references: [tasks.id] }),
  user: one(users, { fields: [taskActivity.userId], references: [users.id] }),
}));

export type Task = typeof tasks.$inferSelect;
export type Meeting = typeof meetings.$inferSelect;
export type User = typeof users.$inferSelect;
export type Group = typeof groups.$inferSelect;
export type Client = typeof clients.$inferSelect;
export type Bid = typeof bids.$inferSelect;
export type Contract = typeof contracts.$inferSelect;

/** In-app notifications: saved for every event that also emails a user, so nothing depends on SMTP. */
export const notifications = pgTable(
  "notifications",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: varchar("kind", { length: 40 }).notNull(), // e.g. MEETING_INVITE, TASK_ASSIGNED, MENTION
    title: varchar("title", { length: 200 }).notNull(),
    body: text("body"),
    href: varchar("href", { length: 300 }), // where clicking it goes
    actorId: integer("actor_id").references(() => users.id, { onDelete: "set null" }), // who caused it
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.createdAt), index("notifications_unread_idx").on(t.userId, t.readAt)],
);

/** Devices (browser or Home Screen app) that turned on push notifications. One row per device subscription. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(), // the push service's address for this device
    p256dh: varchar("p256dh", { length: 200 }).notNull(),
    auth: varchar("auth", { length: 100 }).notNull(),
    userAgent: varchar("user_agent", { length: 300 }),
    createdAt: createdAt(),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);

// =====================================================================
// Daily log — what people did, in their own words (calls, visits, research…)
// =====================================================================
export const activityTypeEnum = pgEnum("activity_type", [
  "CLIENT_CALL",
  "EMAIL_FOLLOW_UP",
  "SITE_VISIT",
  "RESEARCH",
  "PROPOSAL",
  "INTERNAL_MEETING",
  "ADMIN",
  "OTHER",
  // added by the system from what people do in the planner
  "MEETING",
  "TASK",
  "CLIENT_ADDED",
  "CLIENT_STAGE",
]);

/** One entry in a person's daily log. Owner-only edits for 7 days after it was written; then it's locked. */
export const dailyLogs = pgTable(
  "daily_logs",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    logDate: date("log_date", { mode: "string" }).notNull(),
    type: activityTypeEnum("type").notNull(),
    description: text("description").notNull(),
    /** Time spent, optional. */
    minutes: integer("minutes"),
    clientId: integer("client_id").references(() => clients.id, { onDelete: "set null" }),
    taskId: integer("task_id").references(() => tasks.id, { onDelete: "set null" }),
    meetingId: integer("meeting_id").references(() => meetings.id, { onDelete: "set null" }),
    /** Drives BU Admin visibility: the client's / meeting's unit, else the person's primary unit. */
    businessUnitId: integer("business_unit_id")
      .notNull()
      .references(() => businessUnits.id),
    /** Added by the system (meeting created, task completed…), not written by the person. Never editable. */
    system: boolean("system").default(false).notNull(),
    /** What a system entry records, e.g. "task:12:COMPLETED:2026-11-05": the same thing is logged once. */
    systemKey: varchar("system_key", { length: 100 }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("daily_logs_system_key_idx").on(t.userId, t.systemKey),
    index("daily_logs_user_date_idx").on(t.userId, t.logDate),
    index("daily_logs_client_idx").on(t.clientId),
    index("daily_logs_task_idx").on(t.taskId),
    index("daily_logs_bu_idx").on(t.businessUnitId),
  ],
);

export const dailyLogsRelations = relations(dailyLogs, ({ one }) => ({
  user: one(users, { fields: [dailyLogs.userId], references: [users.id] }),
  client: one(clients, { fields: [dailyLogs.clientId], references: [clients.id] }),
  task: one(tasks, { fields: [dailyLogs.taskId], references: [tasks.id] }),
  meeting: one(meetings, { fields: [dailyLogs.meetingId], references: [meetings.id] }),
  businessUnit: one(businessUnits, { fields: [dailyLogs.businessUnitId], references: [businessUnits.id] }),
}));

// =====================================================================
// Vendor registration — getting ERAM registered as a supplier with a client (often on the client's portal)
// =====================================================================
export const vendorRegStatusEnum = pgEnum("vendor_reg_status", [
  "NOT_STARTED",
  "IN_PROGRESS",
  "MAILED",
  "ON_HOLD",
  "SUBMITTED",
  "PORTAL_CREATED",
  "COMPLETED",
]);

/**
 * One registration with a client (a client can have more than one, e.g. separate portals or entities).
 * The portal password is stored encrypted (AES-256-GCM, key in CREDENTIALS_KEY) and only shown on request.
 */
export const vendorRegistrations = pgTable(
  "vendor_registrations",
  {
    id: serial("id").primaryKey(),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 150 }).default("Vendor registration").notNull(),
    assigneeId: integer("assignee_id").references(() => users.id, { onDelete: "set null" }),
    status: vendorRegStatusEnum("status").default("NOT_STARTED").notNull(),
    dueDate: date("due_date", { mode: "string" }),
    portalUrl: varchar("portal_url", { length: 500 }),
    portalUsername: varchar("portal_username", { length: 200 }),
    /** "iv.tag.ciphertext" in base64; never sent to the browser unless someone asks to see it. */
    portalPasswordEnc: text("portal_password_enc"),
    /** Vendor / supplier number the client gives once registered. */
    vendorCode: varchar("vendor_code", { length: 100 }),
    /** Where it stands in words, as the old system kept it, e.g. "Mailed to procurement"; the status above drives the steps. */
    registrationStatus: varchar("registration_status", { length: 1000 }),
    notes: text("notes"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdById: integer("created_by_id").references(() => users.id, { onDelete: "set null" }),
    /** The bulk upload that created the registration, if any. */
    importId: integer("import_id").references((): AnyPgColumn => clientImports.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("vendor_reg_client_idx").on(t.clientId), index("vendor_reg_assignee_idx").on(t.assigneeId, t.status), index("vendor_reg_import_idx").on(t.importId)],
);

/** Documents for a registration: a name and a link (SharePoint for now; S3 later via storage_key). */
export const vendorRegDocuments = pgTable(
  "vendor_reg_documents",
  {
    id: serial("id").primaryKey(),
    registrationId: integer("registration_id")
      .notNull()
      .references(() => vendorRegistrations.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 200 }).notNull(),
    /** A link (e.g. SharePoint), or null when the file is uploaded to storage. */
    url: varchar("url", { length: 1000 }),
    /** The uploaded file's key in storage, with its details. */
    storageKey: varchar("storage_key", { length: 500 }).unique(),
    fileName: varchar("file_name", { length: 255 }),
    mimeType: varchar("mime_type", { length: 100 }),
    sizeBytes: integer("size_bytes"),
    sha256: varchar("sha256", { length: 64 }),
    addedById: integer("added_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("vendor_reg_docs_reg_idx").on(t.registrationId), check("vendor_reg_docs_link_or_file", sql`${t.url} is not null or ${t.storageKey} is not null`)],
);

// ---------- Client projects: a client's larger project, grouping several bids ----------
export const clientProjects = pgTable(
  "client_projects",
  {
    id: serial("id").primaryKey(),
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 200 }).notNull(),
    location: varchar("location", { length: 150 }),
    description: text("description"),
    createdById: integer("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  // One project per name within a client, ignoring case
  (t) => [uniqueIndex("client_projects_client_name_idx").on(t.clientId, sql`lower(${t.name})`)],
);

// ---------- Bids (tenders and enquiries) ----------
export const bidStageEnum = pgEnum("bid_stage", ["ENQUIRY", "AWAITING_RFP", "RFP_RECEIVED", "IN_PROCESS", "PRE_BID", "SUBMITTED", "RFP_SUBMITTED", "UNDER_EVALUATION", "NEGOTIATION", "SIGNED_MOU", "ON_HOLD", "WON", "LOST", "CANCELLED", "DECLINED"]);
export const probabilityBandEnum = pgEnum("probability_band", ["P0_20", "P21_50", "P51_80", "P81_90", "P100"]);
export const bidTypeEnum = pgEnum("bid_type", ["LEAD", "RFI", "BID", "RFQ", "RFP"]);
export const tenderCategoryEnum = pgEnum("tender_category", ["GOVERNMENT", "SEMI_GOVERNMENT", "PRIVATE"]);
export const submissionModeEnum = pgEnum("submission_mode", ["PORTAL", "ENVELOPE", "EMAIL", "HAND"]);
const usdAmount = (name: string) => numeric(name, { precision: 14, scale: 2, mode: "number" });

/** One enquiry or tender, from enquiry to won / lost. All amounts are in USD. */
export const bids = pgTable(
  "bids",
  {
    id: serial("id").primaryKey(),
    // Identity
    businessUnitId: integer("business_unit_id")
      .notNull()
      .references(() => businessUnits.id),
    ownerId: integer("owner_id").references(() => users.id, { onDelete: "set null" }),
    /** The register's BU ID, kept so a re-import updates the same bid. */
    externalRef: varchar("external_ref", { length: 50 }).unique(),
    quotationRef: varchar("quotation_ref", { length: 100 }),
    clientTenderNo: varchar("client_tender_no", { length: 100 }),
    clientRefNo: varchar("client_ref_no", { length: 100 }),
    // Client
    clientId: integer("client_id")
      .notNull()
      .references(() => clients.id),
    /** The client's larger project this bid belongs to (several bids can share one). */
    projectId: integer("project_id").references((): AnyPgColumn => clientProjects.id, { onDelete: "set null" }),
    /** Earlier "End client" (a client record). No longer edited: Partner replaced it; kept for old bids. */
    endClientId: integer("end_client_id").references(() => clients.id),
    /** Partner: an approved vendor of the bid's business unit working on the bid with ERAM. */
    partnerVendorId: integer("partner_vendor_id").references((): AnyPgColumn => vendors.id, { onDelete: "set null" }),
    contactId: integer("contact_id").references(() => clientContacts.id, { onDelete: "set null" }),
    // Opportunity
    title: varchar("title", { length: 200 }).notNull(),
    scope: text("scope"),
    sector: varchar("sector", { length: 100 }),
    tenderCategory: tenderCategoryEnum("tender_category"),
    bidType: bidTypeEnum("bid_type").notNull(),
    submissionMode: submissionModeEnum("submission_mode"),
    country: varchar("country", { length: 100 }),
    location: varchar("location", { length: 100 }),
    site: varchar("site", { length: 200 }),
    // Dates
    /** When the client issued the enquiry / tender. */
    issueDate: date("issue_date", { mode: "string" }).notNull(),
    acknowledgedDate: date("acknowledged_date", { mode: "string" }),
    tenderPurchasedDate: date("tender_purchased_date", { mode: "string" }),
    reviewDeadline: date("review_deadline", { mode: "string" }),
    clarificationDeadline: date("clarification_deadline", { mode: "string" }),
    closingDate: date("closing_date", { mode: "string" }).notNull(),
    submittedDate: date("submitted_date", { mode: "string" }),
    expectedAwardDate: date("expected_award_date", { mode: "string" }),
    expectedStartDate: date("expected_start_date", { mode: "string" }),
    // Commercial (USD, excluding VAT)
    bidValue: usdAmount("bid_value"),
    manpowerEstimate: integer("manpower_estimate"),
    durationMonths: integer("duration_months"),
    optionMonths: integer("option_months"),
    monthlyBilling: usdAmount("monthly_billing"),
    profitPerHead: usdAmount("profit_per_head"),
    retentionPct: numeric("retention_pct", { precision: 5, scale: 2, mode: "number" }),
    advancePayment: varchar("advance_payment", { length: 200 }),
    paymentTerms: text("payment_terms"),
    invoicingSchedule: text("invoicing_schedule"),
    insuranceTerms: text("insurance_terms"),
    penaltyTerms: text("penalty_terms"),
    risks: text("risks"),
    // Outcome
    stage: bidStageEnum("stage").default("ENQUIRY").notNull(),
    probabilityBand: probabilityBandEnum("probability_band"),
    /** The owner's band just before the bid was won or lost: what probability accuracy is measured against. */
    decisionBand: probabilityBandEnum("decision_band"),
    /** Why it was lost, cancelled or declined. */
    closedReason: text("closed_reason"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    notes: text("notes"),
    /** When someone should next chase the bid, and what to do then (set from the bids list or the bid page). */
    nextFollowUpDate: date("next_follow_up_date", { mode: "string" }),
    nextFollowUpNote: text("next_follow_up_note"),
    /** Confidential: seen only by its creator, its owner, its bid team and Super Admins (see bidVisibleTo). */
    confidential: boolean("confidential").default(false).notNull(),
    createdById: integer("created_by_id").references(() => users.id, { onDelete: "set null" }),
    /** Who found the lead, and their unit at the time: BD credit, kept when the bid is handed to another unit. */
    originatedById: integer("originated_by_id").references(() => users.id, { onDelete: "set null" }),
    originBuId: integer("origin_bu_id").references(() => businessUnits.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("bids_bu_idx").on(t.businessUnitId),
    index("bids_originated_by_idx").on(t.originatedById),
    index("bids_client_idx").on(t.clientId),
    index("bids_project_idx").on(t.projectId),
    index("bids_owner_idx").on(t.ownerId),
    index("bids_stage_idx").on(t.stage, t.closingDate),
    index("bids_follow_up_idx").on(t.nextFollowUpDate),
    index("bids_partner_idx").on(t.partnerVendorId),
  ],
);

/** Quoted items on a bid (services, positions, rates). All optional; amounts in USD. */
export const bidItems = pgTable(
  "bid_items",
  {
    id: serial("id").primaryKey(),
    bidId: integer("bid_id")
      .notNull()
      .references(() => bids.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    description: varchar("description", { length: 300 }).notNull(),
    unit: varchar("unit", { length: 50 }),
    quantity: numeric("quantity", { precision: 12, scale: 2, mode: "number" }),
    unitPrice: usdAmount("unit_price"),
  },
  (t) => [index("bid_items_bid_idx").on(t.bidId, t.position)],
);

/** Documents for a bid: a name and a link (SharePoint). Seen by whoever can see the bid. */
/**
 * People working on a bid with its owner. They see and edit the bid while they're members of its business unit;
 * only the owner side (owner, owner's managers, unit Admins, Super Admins) adds or removes them, transfers or
 * deletes. Their own managers get no access through them.
 */
export const bidTeam = pgTable(
  "bid_team",
  {
    bidId: integer("bid_id")
      .notNull()
      .references(() => bids.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    addedById: integer("added_by_id").references(() => users.id, { onDelete: "set null" }),
    addedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.bidId, t.userId] }), index("bid_team_user_idx").on(t.userId)],
);

/** Comments on a bid, like a task's: anyone who can see the bid can read and add them; "@name" notifies a colleague. */
export const bidComments = pgTable(
  "bid_comments",
  {
    id: serial("id").primaryKey(),
    bidId: integer("bid_id")
      .notNull()
      .references(() => bids.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("bid_comments_bid_idx").on(t.bidId)],
);

export const bidHandoverStatusEnum = pgEnum("bid_handover_status", ["PENDING", "ACCEPTED", "DECLINED", "CANCELLED"]);

/**
 * A bid handed from one business unit to another (e.g. BD to the delivering unit). The receiving unit's Admin
 * accepts it, picks the client record in their unit (or has one created) and the new owner.
 */
export const bidHandovers = pgTable(
  "bid_handovers",
  {
    id: serial("id").primaryKey(),
    bidId: integer("bid_id")
      .notNull()
      .references(() => bids.id, { onDelete: "cascade" }),
    status: bidHandoverStatusEnum("status").default("PENDING").notNull(),
    fromBuId: integer("from_bu_id")
      .notNull()
      .references(() => businessUnits.id),
    fromOwnerId: integer("from_owner_id").references(() => users.id, { onDelete: "set null" }),
    fromClientId: integer("from_client_id")
      .notNull()
      .references(() => clients.id),
    toBuId: integer("to_bu_id")
      .notNull()
      .references(() => businessUnits.id),
    toClientId: integer("to_client_id").references(() => clients.id),
    toOwnerId: integer("to_owner_id").references(() => users.id, { onDelete: "set null" }),
    note: text("note"),
    decisionNote: text("decision_note"),
    requestedById: integer("requested_by_id").references(() => users.id, { onDelete: "set null" }),
    decidedById: integer("decided_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [
    index("bid_handovers_bid_idx").on(t.bidId),
    index("bid_handovers_to_bu_idx").on(t.toBuId, t.status),
    index("bid_handovers_from_client_idx").on(t.fromClientId),
    uniqueIndex("bid_handovers_one_pending_idx")
      .on(t.bidId)
      .where(sql`status = 'PENDING'`),
  ],
);

export const bidDocuments = pgTable(
  "bid_documents",
  {
    id: serial("id").primaryKey(),
    bidId: integer("bid_id")
      .notNull()
      .references(() => bids.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 200 }).notNull(),
    /** A link (e.g. SharePoint), or null when the file is uploaded to storage. */
    url: varchar("url", { length: 1000 }),
    /** The uploaded file's key in storage, with its details. */
    storageKey: varchar("storage_key", { length: 500 }).unique(),
    fileName: varchar("file_name", { length: 255 }),
    mimeType: varchar("mime_type", { length: 100 }),
    sizeBytes: integer("size_bytes"),
    sha256: varchar("sha256", { length: 64 }),
    addedById: integer("added_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("bid_documents_bid_idx").on(t.bidId), check("bid_documents_link_or_file", sql`${t.url} is not null or ${t.storageKey} is not null`)],
);

// ---------- contracts (awarded work, one per won bid) ----------

export const contractStatusEnum = pgEnum("contract_status", ["AWARDED", "MOBILISING", "ACTIVE", "SUSPENDED", "COMPLETED", "TERMINATED"]);
export const priceStructureEnum = pgEnum("price_structure", ["RATE_PER_HEAD", "LUMP_SUM", "UNIT_RATES", "COST_PLUS"]);
export const contractDocKindEnum = pgEnum("contract_doc_kind", ["CONTRACT", "AWARD_LETTER", "PO", "AMENDMENT", "OTHER"]);

/**
 * An awarded contract, created from a won bid. The client, business unit and who may see or edit it all come
 * from the bid (a contract has the same audience as its bid), so they aren't stored here. All amounts in USD.
 */
export const contracts = pgTable(
  "contracts",
  {
    id: serial("id").primaryKey(),
    bidId: integer("bid_id")
      .notNull()
      .unique()
      .references(() => bids.id),
    title: varchar("title", { length: 200 }).notNull(),
    contractNo: varchar("contract_no", { length: 100 }),
    poNo: varchar("po_no", { length: 100 }),
    status: contractStatusEnum("status").default("AWARDED").notNull(),
    awardedValue: usdAmount("awarded_value"),
    priceStructure: priceStructureEnum("price_structure"),
    retentionPct: numeric("retention_pct", { precision: 5, scale: 2, mode: "number" }),
    paymentTerms: text("payment_terms"),
    /** Date of the award letter or contract. */
    awardDate: date("award_date", { mode: "string" }),
    startDate: date("start_date", { mode: "string" }),
    endDate: date("end_date", { mode: "string" }),
    /** Optional extension the client may take up. */
    optionMonths: integer("option_months"),
    completedDate: date("completed_date", { mode: "string" }),
    plannedHeadcount: integer("planned_headcount"),
    rotation: boolean("rotation").default(false).notNull(),
    /** e.g. 28/28 */
    rotationPattern: varchar("rotation_pattern", { length: 20 }),
    notes: text("notes"),
    createdById: integer("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("contracts_status_idx").on(t.status, t.endDate)],
);

/** Files on a contract (the signed contract, award letter, PO, amendments…), kept in file storage. */
export const contractDocuments = pgTable(
  "contract_documents",
  {
    id: serial("id").primaryKey(),
    contractId: integer("contract_id")
      .notNull()
      .references(() => contracts.id, { onDelete: "cascade" }),
    kind: contractDocKindEnum("kind").notNull(),
    /** What it is, e.g. "Signed contract" or "Amendment 2". */
    name: varchar("name", { length: 200 }).notNull(),
    fileName: varchar("file_name", { length: 255 }).notNull(),
    storageKey: varchar("storage_key", { length: 300 }).notNull().unique(),
    mimeType: varchar("mime_type", { length: 100 }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    uploadedById: integer("uploaded_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("contract_documents_contract_idx").on(t.contractId)],
);

// =====================================================================
// Vendor applications — outside suppliers registering with ERAM through the public form.
// (Not the same as vendor_registrations above, which is ERAM registering with its clients.)
// Country-neutral: anything a particular country asks for lives in the configuration tables, never in code.
// =====================================================================
export const vendorAppStatusEnum = pgEnum("vendor_app_status", ["DRAFT", "SUBMITTED", "UNDER_REVIEW", "INFO_REQUESTED", "APPROVED", "REJECTED"]);
export const vendorDocRequirementEnum = pgEnum("vendor_doc_requirement", ["REQUIRED", "OPTIONAL", "IF_TAX_REGISTERED"]);
export const vendorDocReviewEnum = pgEnum("vendor_doc_review", ["PENDING", "OK", "NEEDS_REPLACEMENT", "REJECTED"]);
export const vendorCheckResultEnum = pgEnum("vendor_check_result", ["PASS", "FAIL", "NEEDS_INFO"]);
export const vendorStatusEnum = pgEnum("vendor_status", ["ACTIVE", "INACTIVE"]);

/** Supply categories a business unit buys; vendors pick at least one. */
export const vendorCategories = pgTable(
  "vendor_categories",
  {
    id: serial("id").primaryKey(),
    businessUnitId: integer("business_unit_id")
      .notNull()
      .references(() => businessUnits.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    active: boolean("active").default(true).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("vendor_categories_bu_name_idx").on(t.businessUnitId, sql`lower(${t.name})`)],
);

/**
 * Which documents a vendor uploads. A row applies to a business unit (null = all), a country (ISO 3166-1 alpha-2,
 * null = all) and a category (null = any). For each document type the most specific matching row decides;
 * an inactive row hides that document type in its scope.
 */
export const vendorDocRequirements = pgTable(
  "vendor_doc_requirements",
  {
    id: serial("id").primaryKey(),
    businessUnitId: integer("business_unit_id").references(() => businessUnits.id, { onDelete: "cascade" }),
    country: varchar("country", { length: 2 }),
    categoryId: integer("category_id").references(() => vendorCategories.id, { onDelete: "cascade" }),
    docTypeCode: varchar("doc_type_code", { length: 40 }).notNull(),
    label: varchar("label", { length: 150 }).notNull(),
    requirement: vendorDocRequirementEnum("requirement").default("OPTIONAL").notNull(),
    hasExpiry: boolean("has_expiry").default(false).notNull(),
    /** Several files allowed (e.g. certificates, other documents). */
    multiple: boolean("multiple").default(false).notNull(),
    helpText: varchar("help_text", { length: 300 }),
    active: boolean("active").default(true).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("vendor_doc_req_scope_idx").on(sql`coalesce(${t.businessUnitId}, 0)`, sql`coalesce(${t.country}, '')`, sql`coalesce(${t.categoryId}, 0)`, t.docTypeCode),
  ],
);

/** Country format checks for the registration number or tax ID. Non-blocking ones only warn the reviewer. */
export const vendorFieldValidators = pgTable(
  "vendor_field_validators",
  {
    id: serial("id").primaryKey(),
    country: varchar("country", { length: 2 }).notNull(),
    field: varchar("field", { length: 30 }).notNull(), // registration_number | tax_id
    pattern: varchar("pattern", { length: 200 }).notNull(), // regular expression, tested on the normalized value
    blocking: boolean("blocking").default(false).notNull(),
    message: varchar("message", { length: 200 }).notNull(),
    active: boolean("active").default(true).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("vendor_field_validators_idx").on(t.country, t.field)],
);

/** One application from a vendor to one business unit. Kept unchanged after the decision as the record. */
export const vendorApplications = pgTable(
  "vendor_applications",
  {
    id: serial("id").primaryKey(),
    /** VA-2026-00001, set on submission. */
    reference: varchar("reference", { length: 20 }).unique(),
    businessUnitId: integer("business_unit_id")
      .notNull()
      .references(() => businessUnits.id),
    status: vendorAppStatusEnum("status").default("DRAFT").notNull(),
    assignedToId: integer("assigned_to_id").references(() => users.id, { onDelete: "set null" }),
    /** Bumped on every staff change so two people acting at once can't both win. */
    version: integer("version").default(0).notNull(),
    /** Highest wizard step saved (1-6). */
    stepsDone: integer("steps_done").default(0).notNull(),
    // Company
    legalName: varchar("legal_name", { length: 200 }).notNull(),
    legalNameLocal: varchar("legal_name_local", { length: 200 }),
    tradingName: varchar("trading_name", { length: 200 }),
    country: varchar("country", { length: 2 }).notNull(),
    legalForm: varchar("legal_form", { length: 40 }),
    registrationNumber: varchar("registration_number", { length: 40 }),
    /** Upper case, letters and digits only: what duplicate checks compare. */
    registrationNumberNorm: varchar("registration_number_norm", { length: 40 }),
    registrationIssued: date("registration_issued", { mode: "string" }),
    registrationExpiry: date("registration_expiry", { mode: "string" }),
    yearEstablished: integer("year_established"),
    employeesBand: varchar("employees_band", { length: 20 }),
    website: varchar("website", { length: 300 }),
    primaryEmail: varchar("primary_email", { length: 150 }).notNull(),
    // Tax and bank
    taxRegistered: boolean("tax_registered"),
    taxId: varchar("tax_id", { length: 40 }),
    taxIdNorm: varchar("tax_id_norm", { length: 40 }),
    taxCertExpiry: date("tax_cert_expiry", { mode: "string" }),
    bankName: varchar("bank_name", { length: 150 }),
    bankCountry: varchar("bank_country", { length: 2 }),
    accountHolder: varchar("account_holder", { length: 200 }),
    /** Account number or IBAN, encrypted (AES-256-GCM, CREDENTIALS_KEY). Lists show only the last 4. */
    bankAccountEnc: text("bank_account_enc"),
    bankAccountLast4: varchar("bank_account_last4", { length: 4 }),
    // Keyed one-way fingerprint of the account (see bankFingerprint): spots the same account on two applications without decrypting.
    bankAccountFp: varchar("bank_account_fp", { length: 64 }),
    bankAccountIsIban: boolean("bank_account_is_iban"),
    bankSwift: varchar("bank_swift", { length: 11 }),
    bankLocalCode: varchar("bank_local_code", { length: 30 }),
    currency: varchar("currency", { length: 3 }),
    paymentTerms: varchar("payment_terms", { length: 100 }),
    /** Everything else from the form (addresses, contacts, coverage, certifications); see VendorAppPayload. */
    payload: jsonb("payload").$type<Record<string, unknown>>().default({}).notNull(),
    schemaVersion: integer("schema_version").default(1).notNull(),
    /** { version, acceptedAt, ip } once the declarations are accepted. */
    declarations: jsonb("declarations").$type<{ version: string; acceptedAt: string; ip: string | null } | null>(),
    // Vendor access (no account): a random token, only its SHA-256 is kept
    draftTokenHash: varchar("draft_token_hash", { length: 64 }),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    createdIp: varchar("created_ip", { length: 64 }),
    /** What the reviewer asked the vendor to fix: { sections, docTypes, message, requestedAt, requestedById }. */
    infoRequest: jsonb("info_request").$type<{ sections: string[]; docTypes: string[]; message: string; requestedAt: string; requestedById: number } | null>(),
    // Evaluation
    recommendation: varchar("recommendation", { length: 20 }), // APPROVE | REJECT | REQUEST_INFO
    recommendationNote: text("recommendation_note"),
    recommendedById: integer("recommended_by_id").references(() => users.id, { onDelete: "set null" }),
    recommendedAt: timestamp("recommended_at", { withTimezone: true }),
    // Lifecycle
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }).defaultNow().notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedById: integer("decided_by_id").references(() => users.id, { onDelete: "set null" }),
    decisionNote: text("decision_note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("vendor_apps_bu_status_idx").on(t.businessUnitId, t.status, t.submittedAt),
    index("vendor_apps_assignee_idx").on(t.assignedToId, t.status),
    index("vendor_apps_country_idx").on(t.country, t.status),
    index("vendor_apps_reg_idx").on(t.country, t.registrationNumberNorm),
    index("vendor_apps_tax_idx").on(t.country, t.taxIdNorm),
    index("vendor_apps_bank_fp_idx").on(t.bankAccountFp),
    index("vendor_apps_email_idx").on(t.primaryEmail),
    index("vendor_apps_ip_idx").on(t.createdIp, t.createdAt),
    uniqueIndex("vendor_apps_token_idx").on(t.draftTokenHash),
  ],
);

export const vendorAppCategories = pgTable(
  "vendor_app_categories",
  {
    applicationId: integer("application_id")
      .notNull()
      .references(() => vendorApplications.id, { onDelete: "cascade" }),
    categoryId: integer("category_id")
      .notNull()
      .references(() => vendorCategories.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.applicationId, t.categoryId] }), index("vendor_app_categories_cat_idx").on(t.categoryId)],
);

/** Uploaded files. A replaced file stays (superseded_by points at the new one) so reviewers see the history. */
export const vendorAppDocuments = pgTable(
  "vendor_app_documents",
  {
    id: serial("id").primaryKey(),
    applicationId: integer("application_id")
      .notNull()
      .references(() => vendorApplications.id, { onDelete: "cascade" }),
    requirementId: integer("requirement_id").references(() => vendorDocRequirements.id, { onDelete: "set null" }),
    docTypeCode: varchar("doc_type_code", { length: 40 }).notNull(),
    /** The label the vendor saw, kept in case the configuration changes later. */
    label: varchar("label", { length: 150 }).notNull(),
    storageKey: varchar("storage_key", { length: 300 }).notNull().unique(),
    originalName: varchar("original_name", { length: 255 }).notNull(),
    mimeType: varchar("mime_type", { length: 100 }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    issuedOn: date("issued_on", { mode: "string" }),
    expiresOn: date("expires_on", { mode: "string" }),
    reviewStatus: vendorDocReviewEnum("review_status").default("PENDING").notNull(),
    reviewerNote: text("reviewer_note"),
    reviewedById: integer("reviewed_by_id").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    supersededById: integer("superseded_by_id").references((): AnyPgColumn => vendorAppDocuments.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("vendor_app_docs_app_idx").on(t.applicationId)],
);

/** Assignment history; the current assignee is also on the application. */
export const vendorAppAssignments = pgTable(
  "vendor_app_assignments",
  {
    id: serial("id").primaryKey(),
    applicationId: integer("application_id")
      .notNull()
      .references(() => vendorApplications.id, { onDelete: "cascade" }),
    assignedToId: integer("assigned_to_id")
      .notNull()
      .references(() => users.id),
    assignedById: integer("assigned_by_id").references(() => users.id, { onDelete: "set null" }),
    assignedAt: createdAt(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [index("vendor_app_assign_app_idx").on(t.applicationId)],
);

/** The evaluator's result per section (company, contacts, categories, tax_bank, documents). */
export const vendorAppChecks = pgTable(
  "vendor_app_checks",
  {
    applicationId: integer("application_id")
      .notNull()
      .references(() => vendorApplications.id, { onDelete: "cascade" }),
    section: varchar("section", { length: 20 }).notNull(),
    result: vendorCheckResultEnum("result").notNull(),
    note: text("note"),
    checkedById: integer("checked_by_id").references(() => users.id, { onDelete: "set null" }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.applicationId, t.section] })],
);

/** Internal comments (never shown to the vendor). */
export const vendorAppComments = pgTable(
  "vendor_app_comments",
  {
    id: serial("id").primaryKey(),
    applicationId: integer("application_id")
      .notNull()
      .references(() => vendorApplications.id, { onDelete: "cascade" }),
    authorId: integer("author_id").references(() => users.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("vendor_app_comments_app_idx").on(t.applicationId)],
);

/** Approved vendors: created from an application (which stays as the history), or added directly by an Admin (no application). */
export const vendors = pgTable(
  "vendors",
  {
    id: serial("id").primaryKey(),
    /** V-<BU code>-00001 */
    code: varchar("code", { length: 20 }).notNull().unique(),
    /** Null for a vendor an Admin added directly (e.g. moving existing vendors over); approvedBy is who added it. */
    applicationId: integer("application_id")
      .unique()
      .references(() => vendorApplications.id),
    businessUnitId: integer("business_unit_id")
      .notNull()
      .references(() => businessUnits.id),
    legalName: varchar("legal_name", { length: 200 }).notNull(),
    country: varchar("country", { length: 2 }).notNull(),
    registrationNumber: varchar("registration_number", { length: 40 }),
    taxId: varchar("tax_id", { length: 40 }),
    contactName: varchar("contact_name", { length: 100 }),
    contactEmail: varchar("contact_email", { length: 150 }).notNull(),
    contactPhone: varchar("contact_phone", { length: 30 }),
    status: vendorStatusEnum("status").default("ACTIVE").notNull(),
    approvedAt: timestamp("approved_at", { withTimezone: true }).notNull(),
    approvedById: integer("approved_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("vendors_bu_idx").on(t.businessUnitId, t.status), index("vendors_country_idx").on(t.country)],
);

// ---------- emails to approved vendors (bulk "requirement" mails) ----------

export const vendorMailingRecipientStatusEnum = pgEnum("vendor_mailing_recipient_status", ["PENDING", "SENT", "FAILED"]);

/** One bulk email: what was sent, by whom, with which attachments (files kept in storage). */
export const vendorMailings = pgTable(
  "vendor_mailings",
  {
    id: serial("id").primaryKey(),
    subject: varchar("subject", { length: 200 }).notNull(),
    message: text("message").notNull(),
    /** [{ key, name, mime, size }] in storage under vendor-mailings/<id>/ */
    attachments: jsonb("attachments").$type<{ key: string; name: string; mime: string; size: number }[]>().default([]).notNull(),
    sentById: integer("sent_by_id").references(() => users.id, { onDelete: "set null" }),
    /** The sender's address at the time: vendors' replies go here. */
    replyTo: varchar("reply_to", { length: 150 }).notNull(),
    recipientCount: integer("recipient_count").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("vendor_mailings_sender_idx").on(t.sentById, t.createdAt)],
);

/** One row per vendor in a mailing, with its delivery result. */
export const vendorMailingRecipients = pgTable(
  "vendor_mailing_recipients",
  {
    mailingId: integer("mailing_id")
      .notNull()
      .references(() => vendorMailings.id, { onDelete: "cascade" }),
    vendorId: integer("vendor_id")
      .notNull()
      .references(() => vendors.id, { onDelete: "cascade" }),
    email: varchar("email", { length: 150 }).notNull(),
    status: vendorMailingRecipientStatusEnum("status").default("PENDING").notNull(),
    error: varchar("error", { length: 300 }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.mailingId, t.vendorId] }), index("vendor_mailing_recipients_vendor_idx").on(t.vendorId)],
);

export type VendorApplication = typeof vendorApplications.$inferSelect;
export type VendorAppDocument = typeof vendorAppDocuments.$inferSelect;
export type VendorDocRequirement = typeof vendorDocRequirements.$inferSelect;

// =====================================================================
// Document approvals — a PDF sent to approvers in order; each approval stamps their signature into their box
// =====================================================================
export const approvalDocStatusEnum = pgEnum("approval_doc_status", ["DRAFT", "IN_PROGRESS", "APPROVED", "REJECTED", "CANCELLED", "STORED"]);
export const approvalStepStatusEnum = pgEnum("approval_step_status", ["WAITING", "PENDING", "APPROVED", "REJECTED"]);

export const approvalDocuments = pgTable(
  "approval_documents",
  {
    id: serial("id").primaryKey(),
    title: varchar("title", { length: 200 }).notNull(),
    description: text("description"),
    ownerId: integer("owner_id")
      .notNull()
      .references(() => users.id),
    businessUnitId: integer("business_unit_id")
      .notNull()
      .references(() => businessUnits.id),
    status: approvalDocStatusEnum("status").default("DRAFT").notNull(),
    /** Storage keys: the uploaded PDF (never changed once sent) and the copy with the signatures so far. */
    fileKey: varchar("file_key", { length: 300 }).notNull(),
    fileName: varchar("file_name", { length: 200 }).notNull(),
    fileSize: integer("file_size").notNull(),
    pageCount: integer("page_count").notNull(),
    originalSha256: varchar("original_sha256", { length: 64 }).notNull(),
    signedKey: varchar("signed_key", { length: 300 }),
    signedSha256: varchar("signed_sha256", { length: 64 }),
    /** Short random code printed (with a QR) on every stamp; /verify/<code> shows the approval record. Set on send. */
    verifyCode: varchar("verify_code", { length: 16 }).unique(),
    /** The final PDF carries Eram's digital seal (false when no seal certificate was configured). */
    sealed: boolean("sealed").default(false).notNull(),
    /** The rejected document this one revises, if any. */
    revisionOfId: integer("revision_of_id").references((): AnyPgColumn => approvalDocuments.id, { onDelete: "set null" }),
    /** The document's own number or reference (contract no., certificate no.…), for searching. */
    reference: varchar("reference", { length: 100 }),
    /** When the document itself stops being valid; shown as expiring soon / expired. */
    expiresOn: date("expires_on", { mode: "string" }),
    /** Someone marked the expiry as dealt with ("Expired – closed"): it no longer shows as expiring. */
    expiryClosedAt: timestamp("expiry_closed_at", { withTimezone: true }),
    expiryClosedById: integer("expiry_closed_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("approval_documents_owner_idx").on(t.ownerId, t.status),
    index("approval_documents_owner_created_idx").on(t.ownerId, t.createdAt),
    index("approval_documents_expires_idx").on(t.expiresOn),
  ],
);

/** One approver in the order, and where their signature goes (PDF points, origin at the page's bottom-left). */
export const approvalSteps = pgTable(
  "approval_steps",
  {
    id: serial("id").primaryKey(),
    documentId: integer("document_id")
      .notNull()
      .references(() => approvalDocuments.id, { onDelete: "cascade" }),
    stepOrder: integer("step_order").notNull(),
    approverId: integer("approver_id")
      .notNull()
      .references(() => users.id),
    page: integer("page"),
    x: doublePrecision("x"),
    y: doublePrecision("y"),
    width: doublePrecision("width"),
    height: doublePrecision("height"),
    status: approvalStepStatusEnum("status").default("WAITING").notNull(),
    remarks: text("remarks"),
    actedAt: timestamp("acted_at", { withTimezone: true }),
    /** SHA-256 of the PDF this approval produced, so an earlier signed copy can still be recognised. */
    outputSha256: varchar("output_sha256", { length: 64 }),
  },
  (t) => [uniqueIndex("approval_steps_order_uq").on(t.documentId, t.stepOrder), index("approval_steps_approver_idx").on(t.approverId, t.status)],
);

// ---------- Targets & revenue ----------
// The Super Admin sets each year's revenue targets per group of business units (e.g. "Africa") and splits the
// group's target between its units by share. A unit's monthly target is its annual target ÷ 12 (worked out, never
// stored). Unit Admins enter one revenue figure per month and upload their revenue sheets and reports. All USD.

/** A year's target for a group of business units. A unit with its own target is a group of one. */
export const targetGroups = pgTable(
  "target_groups",
  {
    id: serial("id").primaryKey(),
    year: integer("year").notNull(),
    name: varchar("name", { length: 100 }).notNull(),
    targetUsd: usdAmount("target_usd").notNull(),
    notes: text("notes"),
    createdById: integer("created_by_id").references(() => users.id, { onDelete: "set null" }),
    updatedById: integer("updated_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("target_groups_year_name_uq").on(t.year, t.name), check("target_groups_target_ok", sql`${t.targetUsd} >= 0`)],
);

/** A unit's share of its group's target. The year is copied from the group, so a unit can be in only one group a year. */
export const targetGroupUnits = pgTable(
  "target_group_units",
  {
    groupId: integer("group_id")
      .notNull()
      .references(() => targetGroups.id, { onDelete: "cascade" }),
    businessUnitId: integer("business_unit_id")
      .notNull()
      .references(() => businessUnits.id),
    year: integer("year").notNull(),
    sharePct: numeric("share_pct", { precision: 5, scale: 2, mode: "number" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.groupId, t.businessUnitId] }),
    uniqueIndex("target_group_units_year_bu_uq").on(t.year, t.businessUnitId),
    check("target_group_units_share_ok", sql`${t.sharePct} > 0 and ${t.sharePct} <= 100`),
  ],
);

/** A unit's revenue for one month (USD), entered by its Admins. */
export const unitRevenue = pgTable(
  "unit_revenue",
  {
    id: serial("id").primaryKey(),
    businessUnitId: integer("business_unit_id")
      .notNull()
      .references(() => businessUnits.id),
    year: integer("year").notNull(),
    month: integer("month").notNull(),
    revenueUsd: usdAmount("revenue_usd").notNull(),
    note: varchar("note", { length: 500 }),
    enteredById: integer("entered_by_id").references(() => users.id, { onDelete: "set null" }),
    updatedById: integer("updated_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("unit_revenue_bu_month_uq").on(t.businessUnitId, t.year, t.month),
    check("unit_revenue_month_ok", sql`${t.month} between 1 and 12`),
    check("unit_revenue_amount_ok", sql`${t.revenueUsd} >= 0`),
  ],
);

export const unitDocKindEnum = pgEnum("unit_doc_kind", ["REVENUE_SHEET", "MONTHLY_REPORT", "OTHER"]);

/** Revenue sheets, monthly reports and other documents a unit uploads (filed under bu/<code>/revenue/<year>/…). */
export const unitDocuments = pgTable(
  "unit_documents",
  {
    id: serial("id").primaryKey(),
    businessUnitId: integer("business_unit_id")
      .notNull()
      .references(() => businessUnits.id),
    year: integer("year").notNull(),
    /** 1–12; empty for a document that isn't about one month. */
    month: integer("month"),
    kind: unitDocKindEnum("kind").notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    storageKey: varchar("storage_key", { length: 500 }).notNull().unique(),
    fileName: varchar("file_name", { length: 255 }).notNull(),
    mimeType: varchar("mime_type", { length: 100 }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    uploadedById: integer("uploaded_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("unit_documents_bu_year_idx").on(t.businessUnitId, t.year, t.month),
    check("unit_documents_month_ok", sql`${t.month} is null or ${t.month} between 1 and 12`),
  ],
);
