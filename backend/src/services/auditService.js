/**
 * Append-only audit log writer.
 * Application code may only INSERT into audit_log; UPDATE and DELETE are blocked in DB and app.
 */
async function insertAuditLog(client, { actor, action, entity, oldValue, newValue, summary }) {
  const actorLabel = actor
    ? `${actor.name} (${actor.username}, ${actor.role})`
    : "System";

  const result = await client.query(
    `INSERT INTO audit_log (actor, actor_id, actor_role, action, entity, old_value, new_value, summary)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, time, actor, actor_id, actor_role, action, entity, old_value, new_value, summary`,
    [
      actorLabel,
      actor ? actor.id : null,
      actor ? actor.role : "system",
      action,
      entity,
      oldValue || "None",
      newValue || "None",
      summary || ""
    ]
  );

  return result.rows[0];
}

function formatAuditRow(row) {
  const numericId = Number(row.id);
  const entryCode = row.entry_code || `AUD-${String(numericId).padStart(4, "0")}`;
  return {
    id: entryCode,
    numericId,
    timestamp: row.time,
    time: row.time,
    actor: row.actor,
    actorId: row.actor_id,
    actorName: row.actor,
    actorRole: row.actor_role,
    action: row.action,
    entity: row.entity,
    targetId: row.entity,
    oldValue: row.old_value,
    newValue: row.new_value,
    summary: row.summary
  };
}

module.exports = {
  insertAuditLog,
  formatAuditRow
};
