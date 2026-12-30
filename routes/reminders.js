const express = require('express');
const db = require('../config/db');
const authRequired = require('../middleware/auth');
const { requireRole } = require('../middleware/workspace');

const router = express.Router({ mergeParams: true });
router.use(authRequired);

// POST /api/workspaces/:workspaceId/reminders  { transaction_id?, title, due_at }
// Records a payment reminder — the scheduler emails the creator 30 and 15
// minutes before due_at; the app schedules matching local notifications.
router.post('/:workspaceId/reminders', requireRole(), async (req, res, next) => {
  try {
    const { transaction_id: txId, title, due_at: dueAt } = req.body ?? {};
    const due = new Date(dueAt);
    if (!title?.trim()) {
      return res.status(400).json({ error: 'title required' });
    }
    if (isNaN(due.getTime()) || due.getTime() <= Date.now()) {
      return res.status(400).json({ error: 'due_at must be a future timestamp' });
    }
    if (txId) {
      const { rows } = await db.query(
        `SELECT id FROM transactions WHERE id = $1 AND workspace_id = $2`,
        [txId, req.workspace.id]
      );
      if (!rows[0]) return res.status(404).json({ error: 'Transaction not found' });
    }

    const { rows } = await db.query(
      `INSERT INTO reminders (workspace_id, transaction_id, user_id, title, due_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [req.workspace.id, txId ?? null, req.user.id, title.trim(), due]
    );

    await db.query(
      `INSERT INTO audit_log (workspace_id, user_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'reminder.create', 'reminder', $3, $4)`,
      [req.workspace.id, req.user.id, rows[0].id, JSON.stringify({ title: rows[0].title, due_at: dueAt })]
    ).catch(() => {});

    res.status(201).json({ reminder: rows[0] });
  } catch (err) {
    next(err);
  }
});

// GET /api/workspaces/:workspaceId/reminders — the caller's reminders, newest
// due date first. Upcoming and past are both returned; the Alerts screen and
// the dashboard split them client-side.
router.get('/:workspaceId/reminders', requireRole(), async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT * FROM reminders
       WHERE workspace_id = $1 AND user_id = $2
       ORDER BY due_at DESC LIMIT 200`,
      [req.workspace.id, req.user.id]
    );
    res.json({ reminders: rows });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/workspaces/:workspaceId/reminders/:id — cancel your own reminder.
router.delete('/:workspaceId/reminders/:id', requireRole(), async (req, res, next) => {
  try {
    const { rowCount } = await db.query(
      `DELETE FROM reminders WHERE id = $1 AND workspace_id = $2 AND user_id = $3`,
      [req.params.id, req.workspace.id, req.user.id]
    );
    if (!rowCount) return res.status(404).json({ error: 'Reminder not found' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
