const db = require('../config/db');
const { sendWorkspaceMail } = require('./mailer');

// Reminder dispatcher — called on a timer from index.js. For each reminder,
// the 30-minute and 15-minute marks each send one email to the creator and
// flip their sent flag so dispatch is idempotent. Missing SMTP config or a
// send failure still marks the slot sent (logged) to avoid retry storms.
const OFFS = [
  { col: 'sent_30m', interval: '30 minutes', label: '30 minutes' },
  { col: 'sent_15m', interval: '15 minutes', label: '15 minutes' },
];

const fmtDue = (d) =>
  new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

const dispatchDue = async () => {
  const { rows } = await db.query(
    `SELECT r.*, u.email AS user_email, u.name AS user_name, w.name AS workspace_name
     FROM reminders r
     JOIN users u ON u.id = r.user_id
     JOIN workspaces w ON w.id = r.workspace_id
     WHERE r.due_at > now() - interval '1 hour'
       AND ((r.due_at - interval '30 minutes' <= now() AND NOT r.sent_30m)
         OR (r.due_at - interval '15 minutes' <= now() AND NOT r.sent_15m))`
  );

  for (const r of rows) {
    for (const off of OFFS) {
      const due = new Date(r.due_at).getTime();
      const sendAt = due - (off.col === 'sent_30m' ? 30 : 15) * 60 * 1000;
      if (r[off.col] || Date.now() < sendAt) continue;

      const subject = `Reminder: ${r.title}`;
      const text =
        `Hi ${r.user_name ?? ''},\n\n` +
        `Reminder for "${r.title}" in ${r.workspace_name} — due at ${fmtDue(r.due_at)} ` +
        `(${off.label} from now).\n\n— Tressurer`;
      try {
        const sent = await sendWorkspaceMail(r.workspace_id, { to: r.user_email, subject, text });
        if (!sent) console.warn(`reminder ${r.id}: no SMTP config — email skipped`);
      } catch (e) {
        console.warn(`reminder ${r.id}: email failed — ${e.message}`);
      }
      await db.query(`UPDATE reminders SET ${off.col} = true WHERE id = $1`, [r.id]);
    }
  }
};

module.exports = { dispatchDue };
