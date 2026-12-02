import "server-only";
import { and, asc, desc, eq, ilike, ne, or } from "drizzle-orm";
import { z, type ZodTypeAny } from "zod";
import { db, t } from "@/db";
import { allowedApplications, inScope, inScopeOrShared, stagesForApps, type AppScope } from "@/lib/apps";
import { audit } from "@/lib/audit";
import { addActivity, queueStageWebhook } from "@/lib/crm";

type User = Pick<typeof t.users.$inferSelect, "id" | "name" | "role">;
type Context = { user: User; apps: AppScope };
type Tool = {
  name: string;
  description: string;
  input: ZodTypeAny;
  write?: boolean;
  admin?: boolean;
  run: (ctx: Context, args: unknown) => Promise<unknown>;
};

export class ToolError extends Error {}

function tool<S extends ZodTypeAny>(
  name: string, description: string, input: S, run: (ctx: Context, args: z.output<S>) => Promise<unknown>,
  options: Pick<Tool, "admin" | "write"> = {},
): Tool {
  return { name, description, input, run: (ctx, args) => run(ctx, input.parse(args)), ...options };
}

export async function toolContext(user: User): Promise<Context> {
  const apps = await allowedApplications(user);
  return { user, apps: { apps, selected: null, ids: apps.map((app) => app.id) } };
}

const id = z.string().trim().min(1).max(100);
const leadRef = z.object({ leadId: id });
const appRef = z.object({ applicationId: id.optional() });
const page = z.object({
  limit: z.number().int().min(1).max(50).default(20),
  offset: z.number().int().min(0).max(10_000).default(0),
});
const priority = z.enum(["low", "normal", "high"]);
const write = { write: true };
const admin = { admin: true };

function appScope(ctx: Context, applicationId?: string): AppScope {
  if (!applicationId) return ctx.apps;
  const selected = ctx.apps.apps.find((app) => app.id === applicationId);
  if (!selected) throw new ToolError("Application unavailable.");
  return { apps: [selected], selected, ids: [selected.id] };
}

async function leadFor(ctx: Context, leadId: string) {
  const lead = await db.query.leads.findFirst({ where: and(
    eq(t.leads.id, leadId), inScope(t.leads.applicationId, ctx.apps),
  ) });
  if (!lead) throw new ToolError("Lead unavailable.");
  return lead;
}

const leadSummary = {
  id: t.leads.id, applicationId: t.leads.applicationId, name: t.leads.name,
  businessName: t.leads.businessName, email: t.leads.email, stageId: t.leads.stageId,
  ownerId: t.leads.ownerId, priority: t.leads.priority, nextActionAt: t.leads.nextActionAt,
};

const tools = [
  tool("applications_list", "List the CRM applications available to the signed-in user.", z.object({}),
    async (ctx) => ctx.apps.apps.map(({ id, name, key, active, dataClass }) => ({ id, name, key, active, dataClass }))),
  tool("pipeline_stages_list", "List available CRM pipeline stages.", appRef,
    async (ctx, a) => stagesForApps(appScope(ctx, a.applicationId).ids)),
  tool("leads_list", "Search CRM leads by name, organisation or email. Use returned IDs for updates.",
    page.merge(appRef).extend({ query: z.string().trim().min(1).max(150).optional(), stageId: id.optional() }),
    async (ctx, a) => {
      const pattern = "%" + a.query?.replace(/[\\%_]/g, "\\$&") + "%";
      return db.select(leadSummary).from(t.leads).where(and(
        inScope(t.leads.applicationId, appScope(ctx, a.applicationId)),
        a.stageId ? eq(t.leads.stageId, a.stageId) : undefined,
        a.query ? or(ilike(t.leads.name, pattern), ilike(t.leads.businessName, pattern), ilike(t.leads.email, pattern)) : undefined,
      )).orderBy(desc(t.leads.createdAt), asc(t.leads.id)).limit(a.limit).offset(a.offset);
    }),
  tool("lead_get", "Get a lead and its most recent notes and tasks.", leadRef, async (ctx, a) => {
    const lead = await leadFor(ctx, a.leadId);
    const [notes, tasks] = await Promise.all([
      db.select().from(t.notes).where(eq(t.notes.leadId, lead.id)).orderBy(desc(t.notes.createdAt)).limit(20),
      db.select().from(t.tasks).where(eq(t.tasks.leadId, lead.id)).orderBy(desc(t.tasks.createdAt)).limit(20),
    ]);
    return { lead, notes, tasks };
  }),
  tool("lead_create", "Create a manual lead in a chosen application and stage.",
    z.object({ applicationId: id, stageId: id, name: z.string().trim().min(1).max(160),
      email: z.string().trim().email().max(254), businessName: z.string().trim().max(160).optional(),
      phone: z.string().trim().max(60).optional(), priority: priority.optional() }),
    async (ctx, a) => {
      appScope(ctx, a.applicationId);
      const stage = await db.query.pipelineStages.findFirst({ where: and(
        eq(t.pipelineStages.applicationId, a.applicationId), eq(t.pipelineStages.id, a.stageId),
      ) });
      if (!stage) throw new ToolError("Stage unavailable in this application.");
      const lead = await db.transaction(async (tx) => {
        const [saved] = await tx.insert(t.leads).values({ ...a, email: a.email.toLowerCase(), source: "MANUAL" })
          .returning({ id: t.leads.id });
        await tx.insert(t.activities).values({ leadId: saved.id, type: "created",
          summary: "Lead added via MCP by " + ctx.user.name });
        return saved;
      });
      await audit(ctx.user.id, "mcp.lead_create", "lead", lead.id);
      return lead;
    }, write),
  tool("lead_update", "Update a lead’s name, business name, priority or next action date.",
    leadRef.extend({ name: z.string().trim().min(1).max(160).optional(), businessName: z.string().trim().max(160).nullable().optional(),
      priority: priority.optional(), nextActionAt: z.string().datetime({ offset: true }).nullable().optional() }),
    async (ctx, { leadId, nextActionAt, ...fields }) => {
      const lead = await leadFor(ctx, leadId);
      const changes = { ...fields, ...(nextActionAt === undefined ? {} : { nextActionAt: nextActionAt ? new Date(nextActionAt) : null }) };
      if (!Object.keys(changes).length) throw new ToolError("Provide at least one field to update.");
      await db.update(t.leads).set(changes).where(and(eq(t.leads.id, lead.id), eq(t.leads.applicationId, lead.applicationId)));
      await audit(ctx.user.id, "mcp.lead_update", "lead", lead.id, { fields: Object.keys(changes) });
      return { id: lead.id };
    }, write),
  tool("lead_move_stage", "Move a lead to another stage in its own pipeline.",
    leadRef.extend({ stageId: id }), async (ctx, a) => {
      const lead = await leadFor(ctx, a.leadId);
      const stage = await db.query.pipelineStages.findFirst({ where: and(
        eq(t.pipelineStages.applicationId, lead.applicationId), eq(t.pipelineStages.id, a.stageId),
      ) });
      if (!stage) throw new ToolError("Stage unavailable in this application.");
      const [moved] = await db.update(t.leads).set({ stageId: stage.id }).where(and(
        eq(t.leads.id, lead.id), eq(t.leads.applicationId, lead.applicationId), ne(t.leads.stageId, stage.id),
      )).returning({ id: t.leads.id });
      if (moved) {
        await addActivity(lead.id, "stage_change", "Moved to " + stage.name + " via MCP by " + ctx.user.name);
        await queueStageWebhook(lead.id, ctx.user.name);
        await audit(ctx.user.id, "mcp.lead_move_stage", "lead", lead.id, { stageId: stage.id });
      }
      return { id: lead.id, stageId: stage.id, changed: !!moved };
    }, write),
  tool("lead_add_note", "Add a plain-text note to a lead.", leadRef.extend({ body: z.string().trim().min(1).max(10_000) }),
    async (ctx, a) => {
      const lead = await leadFor(ctx, a.leadId);
      const [note] = await db.insert(t.notes).values({ leadId: lead.id, authorId: ctx.user.id, body: a.body })
        .returning({ id: t.notes.id });
      await audit(ctx.user.id, "mcp.lead_add_note", "lead", lead.id);
      return note;
    }, write),
  tool("lead_add_task", "Add a follow-up task to a lead.",
    leadRef.extend({ title: z.string().trim().min(1).max(200), dueAt: z.string().datetime({ offset: true }).optional() }),
    async (ctx, a) => {
      const lead = await leadFor(ctx, a.leadId);
      const task = await db.transaction(async (tx) => {
        const [saved] = await tx.insert(t.tasks).values({ leadId: lead.id, title: a.title,
          assigneeId: ctx.user.id, dueAt: a.dueAt ? new Date(a.dueAt) : null }).returning({ id: t.tasks.id });
        await tx.insert(t.activities).values({ leadId: lead.id, type: "task", summary: "Task added: " + a.title });
        return saved;
      });
      await audit(ctx.user.id, "mcp.lead_add_task", "lead", lead.id);
      return task;
    }, write),
  tool("lead_set_task_done", "Complete or reopen a lead's task.", leadRef.extend({ taskId: id, done: z.boolean() }),
    async (ctx, a) => {
      const lead = await leadFor(ctx, a.leadId);
      const [task] = await db.update(t.tasks).set({ done: a.done }).where(and(
        eq(t.tasks.leadId, lead.id), eq(t.tasks.id, a.taskId),
      )).returning({ id: t.tasks.id, done: t.tasks.done });
      if (!task) throw new ToolError("Task unavailable.");
      await audit(ctx.user.id, "mcp.lead_set_task_done", "lead", lead.id, { done: task.done });
      return task;
    }, write),
  tool("contacts_list", "List contacts in the CRM applications available to the user.", page.merge(appRef),
    async (ctx, a) => db.select({
      id: t.contacts.id, applicationId: t.contacts.applicationId, email: t.contacts.email,
    }).from(t.contacts).where(inScopeOrShared(t.contacts.applicationId, appScope(ctx, a.applicationId), ctx.user))
      .orderBy(asc(t.contacts.id)).limit(a.limit).offset(a.offset)),
  tool("campaigns_list", "List email campaigns and their status.", page.merge(appRef),
    async (ctx, a) => db.select({
      id: t.campaigns.id, applicationId: t.campaigns.applicationId, name: t.campaigns.name, status: t.campaigns.status,
    }).from(t.campaigns).where(inScopeOrShared(t.campaigns.applicationId, appScope(ctx, a.applicationId), ctx.user))
      .orderBy(asc(t.campaigns.id)).limit(a.limit).offset(a.offset)),
  tool("users_list", "List users, roles and MCP access settings. Administrators only.", page,
    async (_ctx, a) => db.select({
      id: t.users.id, name: t.users.name, email: t.users.email, role: t.users.role,
      active: t.users.active, mcpEnabled: t.users.mcpEnabled,
    }).from(t.users).orderBy(asc(t.users.name), asc(t.users.id)).limit(a.limit).offset(a.offset), admin),
  tool("audit_events_list", "List CRM audit events without their payloads. Administrators only.", page,
    async (_ctx, a) => db.select({
      id: t.auditLogs.id, userId: t.auditLogs.userId, action: t.auditLogs.action,
      entity: t.auditLogs.entity, createdAt: t.auditLogs.createdAt,
    }).from(t.auditLogs).orderBy(desc(t.auditLogs.createdAt), asc(t.auditLogs.id)).limit(a.limit).offset(a.offset), admin),
];

export function availableTools(user: Pick<User, "role">) {
  return tools.filter((item) => !item.admin || user.role === "ADMIN");
}
