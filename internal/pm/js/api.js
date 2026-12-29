// js/api.js — every database query the app makes (full docs: ../ARCHITECTURE.md §2, §3)
//
// One small named method per operation, grouped by table. RULE: page code never
// calls sbFetch directly — add a method here instead, so the whole data surface
// is scannable in one file. All methods return promises of parsed JSON rows.

const API = {
  // Who is making this change. Stamped onto every task write so the
  // changelog trigger (sql/14) can attribute it — there is no server to ask.
  // Read lazily: api.js loads before auth.js, but nothing calls this at
  // load time.
  _actorId() {
    return (typeof Auth !== "undefined" && Auth.user()?.id) || null;
  },

  // ---- projects ----
  getProjects() {
    return sbFetch("projects?select=*&order=created_at.asc");
  },
  getProject(id) {
    return sbFetch(`projects?id=eq.${id}&select=*`).then((r) => r[0] || null);
  },
  getSubProjects(parentId) {
    return sbFetch(`projects?parent_project_id=eq.${parentId}&archived=eq.false&select=*&order=name.asc`);
  },
  createProject(fields) {
    return sbFetch("projects", { method: "POST", body: fields }).then((r) => r[0]);
  },
  updateProject(id, fields) {
    return sbFetch(`projects?id=eq.${id}`, { method: "PATCH", body: fields }).then((r) => r[0]);
  },
  // Live-inheriting children of a parent (incl. archived ones — their tasks
  // must never be orphaned by a parent status edit). Requires sql/12;
  // callers guard on the inherit_statuses column existing.
  getInheritingChildren(parentId) {
    return sbFetch(
      `projects?parent_project_id=eq.${parentId}&inherit_statuses=eq.true&select=id,name,statuses`
    );
  },

  // ---- tasks ----
  getTasks(projectId) {
    return sbFetchAll(`tasks?project_id=eq.${projectId}&select=*`);
  },
  // Lightweight fetch for dashboard counts (all projects at once)
  getTaskSummaries() {
    return sbFetchAll("tasks?select=project_id,due_date");
  },
  // Every task across all active projects, with project info embedded (All Tasks view).
  // projects(*) rather than a column list so new project columns (e.g.
  // parent_project_id) flow through without breaking pre-migration.
  getAllTasks() {
    return sbFetchAll(
      "tasks?select=*,projects!inner(*)&projects.archived=eq.false" +
        "&order=due_date.asc.nullslast,created_at.asc,id.asc"
    );
  },
  // One card as it is right now (undefined if it was deleted) — read before a
  // save so an out-of-date tab can't write over someone else's newer notes.
  getTask(id) {
    return sbFetch(`tasks?id=eq.${id}&select=*`).then((r) => r[0]);
  },
  createTask(fields) {
    return sbFetch("tasks", { method: "POST", body: { ...fields, last_actor_id: API._actorId() } })
      .then((r) => r[0]);
  },
  updateTask(id, fields) {
    return sbFetch(`tasks?id=eq.${id}`, {
      method: "PATCH",
      body: { ...fields, last_actor_id: API._actorId() },
    }).then((r) => r[0]);
  },
  // Goes through the delete_task_logged RPC (sql/14) so the changelog records
  // WHO deleted it — a plain DELETE leaves nothing behind to read the actor
  // from, and PATCHing the row first would fire webhooks for a phantom edit.
  // Falls back to a plain DELETE if the migration hasn't been run yet.
  deleteTask(id) {
    return sbFetch("rpc/delete_task_logged", {
      method: "POST",
      body: { p_task_id: id, p_actor_id: API._actorId() },
    }).catch((e) => {
      if (!/does not exist|Could not find the function|schema cache/i.test(e.message)) throw e;
      return sbFetch(`tasks?id=eq.${id}`, { method: "DELETE" });
    });
  },
  // Task id/status/project across a set of projects — feeds the transition
  // mapping step when status columns change.
  getTasksByProjects(projectIds) {
    return sbFetchAll(`tasks?project_id=in.(${projectIds.join(",")})&select=id,project_id,status`);
  },
  // Bulk transition-mapping move. Each updated task fires the webhook and
  // status_changed automation triggers once (server-side) — that's correct:
  // the tasks really did change status.
  moveTasksByStatus(projectIds, fromStatus, toStatus) {
    return sbFetch(
      `tasks?project_id=in.(${projectIds.join(",")})&status=eq.${encodeURIComponent(fromStatus)}`,
      { method: "PATCH", body: { status: toStatus, last_actor_id: API._actorId() } }
    );
  },
  memberHasTasks(memberId) {
    return sbFetch(`tasks?assignee_id=eq.${memberId}&select=id&limit=1`).then((r) => r.length > 0);
  },

  // ---- webhooks (outgoing Zapier integrations) ----
  getWebhooks() {
    return sbFetch("webhooks?select=*&order=created_at.asc");
  },
  createWebhook(fields) {
    return sbFetch("webhooks", { method: "POST", body: fields }).then((r) => r[0]);
  },
  updateWebhook(id, fields) {
    return sbFetch(`webhooks?id=eq.${id}`, { method: "PATCH", body: fields }).then((r) => r[0]);
  },
  deleteWebhook(id) {
    return sbFetch(`webhooks?id=eq.${id}`, { method: "DELETE" });
  },
  sendTestWebhook(id) {
    return sbFetch("rpc/send_test_webhook", { method: "POST", body: { webhook_id: id } });
  },

  // ---- automations (per-project rules: trigger -> action) ----
  getAutomations(projectId) {
    return sbFetch(`automations?project_id=eq.${projectId}&select=*&order=created_at.asc`);
  },
  createAutomation(fields) {
    return sbFetch("automations", { method: "POST", body: fields }).then((r) => r[0]);
  },
  updateAutomation(id, fields) {
    return sbFetch(`automations?id=eq.${id}`, { method: "PATCH", body: fields }).then((r) => r[0]);
  },
  deleteAutomation(id) {
    return sbFetch(`automations?id=eq.${id}`, { method: "DELETE" });
  },
  sendTestAutomation(id) {
    return sbFetch("rpc/send_test_automation", { method: "POST", body: { automation_id: id } });
  },

  // ---- API keys (native inbound API — Sheets/scripts create tasks directly) ----
  getApiKeys() {
    return sbFetch("api_keys?select=*&order=created_at.asc");
  },
  createApiKey(fields) {
    // key column is generated by the database default
    return sbFetch("api_keys", { method: "POST", body: fields }).then((r) => r[0]);
  },
  updateApiKey(id, fields) {
    return sbFetch(`api_keys?id=eq.${id}`, { method: "PATCH", body: fields }).then((r) => r[0]);
  },
  deleteApiKey(id) {
    return sbFetch(`api_keys?id=eq.${id}`, { method: "DELETE" });
  },

  // ---- team members ----
  getMembers() {
    return sbFetch("team_members?select=*&order=name.asc");
  },
  createMember(fields) {
    return sbFetch("team_members", { method: "POST", body: fields }).then((r) => r[0]);
  },
  updateMember(id, fields) {
    return sbFetch(`team_members?id=eq.${id}`, { method: "PATCH", body: fields }).then((r) => r[0]);
  },
  deleteMember(id) {
    return sbFetch(`team_members?id=eq.${id}`, { method: "DELETE" });
  },

  // ---- notifications (inbox) ----
  getNotifications(memberId) {
    return sbFetch(
      `notifications?member_id=eq.${memberId}&select=*,actor:actor_id(name),projects(name)` +
        "&order=created_at.desc&limit=50"
    );
  },
  getUnreadCount(memberId) {
    return sbFetch(`notifications?member_id=eq.${memberId}&read=eq.false&select=id`).then(
      (r) => r.length
    );
  },
  setRead(id, read) {
    return sbFetch(`notifications?id=eq.${id}`, { method: "PATCH", body: { read } });
  },
  markAllRead(memberId) {
    return sbFetch(`notifications?member_id=eq.${memberId}&read=eq.false`, {
      method: "PATCH",
      body: { read: true },
    });
  },
  // rows: [{member_id, kind, actor_id, task_id, project_id, message}]
  notify(rows) {
    if (!rows.length) return Promise.resolve([]);
    return sbFetch("notifications", { method: "POST", body: rows });
  },
  // Only this member's tasks, filtered server-side — the inbox scales with
  // the user's workload, not the whole org's task count
  getMyTasks(memberId) {
    return sbFetch(
      `tasks?assignee_id=eq.${memberId}` +
        // projects(*) so inherit_statuses flows through pre/post-migration;
        // the parent embed feeds UI.effectiveStatuses for inheriting subs.
        "&select=*,projects!inner(*,parent:parent_project_id(statuses))&projects.archived=eq.false" +
        "&order=due_date.asc.nullslast,created_at.asc&limit=300"
    );
  },

  // ---- change log (sql/14 — written by a trigger, read-only from here) ----
  // One row per changed field. Ordered newest-first for both views.
  getTaskChangelog(taskId) {
    return sbFetch(`task_changelog?task_id=eq.${taskId}&select=*&order=created_at.desc&limit=200`);
  },
  getProjectChangelog(projectId, limit = 300) {
    return sbFetch(
      `task_changelog?project_id=eq.${projectId}&select=*&order=created_at.desc&limit=${limit}`
    );
  },
  // ---- HR roles (roles summary card on HR project boards) ----
  getHrRoles(projectId) {
    return sbFetch(`hr_roles?project_id=eq.${projectId}&select=*&order=sort_order.asc`);
  },
  createHrRole(fields) {
    return sbFetch("hr_roles", { method: "POST", body: fields }).then((r) => r[0]);
  },
  updateHrRole(id, fields) {
    return sbFetch(`hr_roles?id=eq.${id}`, { method: "PATCH", body: fields }).then((r) => r[0]);
  },
  deleteHrRole(id) {
    return sbFetch(`hr_roles?id=eq.${id}`, { method: "DELETE" });
  },

  // ---- HR client tracker (sql/17 — one row per client, typed columns) ----
  getHrClients(projectId) {
    return sbFetch(`hr_clients?project_id=eq.${projectId}&select=*&order=sort_order.asc`);
  },
  createHrClient(fields) {
    return sbFetch("hr_clients", { method: "POST", body: fields }).then((r) => r[0]);
  },
  updateHrClient(id, fields) {
    return sbFetch(`hr_clients?id=eq.${id}`, { method: "PATCH", body: fields }).then((r) => r[0]);
  },
  deleteHrClient(id) {
    return sbFetch(`hr_clients?id=eq.${id}`, { method: "DELETE" });
  },

  // ---- HR SLA rules (per-project deadline config) ----
  getSlaRules(projectId) {
    return sbFetch(`hr_sla_rules?project_id=eq.${projectId}&select=*&order=created_at.asc`);
  },
  createSlaRule(fields) {
    return sbFetch("hr_sla_rules", { method: "POST", body: fields }).then((r) => r[0]);
  },
  updateSlaRule(id, fields) {
    return sbFetch(`hr_sla_rules?id=eq.${id}`, { method: "PATCH", body: fields }).then((r) => r[0]);
  },
  deleteSlaRule(id) {
    return sbFetch(`hr_sla_rules?id=eq.${id}`, { method: "DELETE" });
  },

  // ---- Slack channels (central registry — the only place a Slack URL lives) ----
  getSlackChannels() {
    return sbFetch("slack_channels?select=*&order=label.asc");
  },
  createSlackChannel(fields) {
    return sbFetch("slack_channels", { method: "POST", body: fields }).then((r) => r[0]);
  },
  updateSlackChannel(id, fields) {
    return sbFetch(`slack_channels?id=eq.${id}`, { method: "PATCH", body: fields }).then((r) => r[0]);
  },
  deleteSlackChannel(id) {
    return sbFetch(`slack_channels?id=eq.${id}`, { method: "DELETE" });
  },
  sendTestSlackChannel(id) {
    return sbFetch("rpc/send_test_slack_channel", { method: "POST", body: { p_channel_id: id } });
  },

  // ---- daily reports (per-project scheduled Slack digest) ----
  getReportConfigs(projectId) {
    return sbFetch(`daily_report_configs?project_id=eq.${projectId}&select=*&order=created_at.asc`);
  },
  createReportConfig(fields) {
    return sbFetch("daily_report_configs", { method: "POST", body: fields }).then((r) => r[0]);
  },
  updateReportConfig(id, fields) {
    return sbFetch(`daily_report_configs?id=eq.${id}`, { method: "PATCH", body: fields }).then((r) => r[0]);
  },
  deleteReportConfig(id) {
    return sbFetch(`daily_report_configs?id=eq.${id}`, { method: "DELETE" });
  },
  sendTestReport(id) {
    return sbFetch("rpc/send_test_report", { method: "POST", body: { p_config_id: id } });
  },
  // Preview renders the config as it is CURRENTLY TYPED, not as last saved —
  // otherwise changing the report type or a status filter would preview the old
  // one until you committed the edit. `draft` is the same shape readForm()
  // produces; anything omitted falls back to the stored value.
  previewReport(id, template, draft) {
    return sbFetch("rpc/daily_report_preview", {
      method: "POST",
      body: {
        p_config_id: id,
        p_template: template ?? null,
        p_report_type: draft?.report_type ?? null,
        p_statuses: draft?.filter_statuses ?? null,
        p_from_statuses: draft?.filter_from_statuses ?? null,
        p_clients: draft?.filter_clients ?? null,
        p_detail_fields: draft?.detail_fields ?? null,
        p_max_cards: draft?.max_cards ?? null,
      },
    });
  },
  // The default message text lives in the database, so the editor prefills
  // exactly what an untouched report sends. One default per report type.
  getDefaultReportTemplate(type = "activity") {
    return sbFetch("rpc/daily_report_default_template", {
      method: "POST",
      body: { p_type: type },
    });
  },
  // The stored trend series — feeds the "last N days" table in the modal.
  getReportRuns(projectId, limit = 14) {
    return sbFetch(
      `daily_report_runs?project_id=eq.${projectId}&status=neq.test&select=*` +
        `&order=local_date.desc&limit=${limit}`
    );
  },

  // ---- clients (central registry feeding every Client dropdown) ----
  // Cards still STORE the client name in tasks.fields.client, not an id — every
  // filter, report and webhook payload already keys on the name. The registry
  // exists to stop the same client being typed three different ways.
  getClients() {
    return sbFetch("clients?select=*&order=name.asc");
  },
  createClient(name) {
    return sbFetch("clients", { method: "POST", body: { name } }).then((r) => r[0]);
  },
  updateClient(id, fields) {
    return sbFetch(`clients?id=eq.${id}`, { method: "PATCH", body: fields }).then((r) => r[0]);
  },
  deleteClient(id) {
    return sbFetch(`clients?id=eq.${id}`, { method: "DELETE" });
  },
  // The registry plus what each client actually touches — cards, tracker rows,
  // projects — counted in the database (sql/19) rather than by pulling every
  // task into the browser to tally it.
  getClientOverview() {
    return sbFetch("client_overview?select=*&order=name.asc");
  },
  // Renaming has to be one transaction across cards, tracker rows and report
  // filters — they all store the NAME (sql/19). Never PATCH clients.name.
  renameClient(id, name) {
    return sbFetch("rpc/rename_client", {
      method: "POST",
      body: { p_client_id: id, p_new_name: name },
    });
  },

  // ---- tags (central registry feeding all tag dropdowns) ----
  getTags() {
    return sbFetch("tags?select=*&order=name.asc");
  },
  createTag(name) {
    return sbFetch("tags", { method: "POST", body: { name } }).then((r) => r[0]);
  },
  deleteTag(id) {
    return sbFetch(`tags?id=eq.${id}`, { method: "DELETE" });
  },

  // ---- project access (external users) ----
  getProjectAccess(memberId) {
    return sbFetch(`project_members?member_id=eq.${memberId}&select=project_id`);
  },
  getAllProjectAccess() {
    return sbFetch("project_members?select=member_id,project_id");
  },
  addProjectAccess(memberId, projectId) {
    return sbFetch("project_members", {
      method: "POST",
      body: { member_id: memberId, project_id: projectId },
    });
  },
  removeProjectAccess(memberId, projectId) {
    return sbFetch(`project_members?member_id=eq.${memberId}&project_id=eq.${projectId}`, {
      method: "DELETE",
    });
  },
};
