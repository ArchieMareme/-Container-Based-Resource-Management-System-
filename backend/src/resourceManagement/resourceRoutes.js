/**
 * Resource Management REST routes
 * Path: src/resourceManagement/resourceRoutes.js
 *   GET /resource/policies           - read current rules
 *   PUT /resource/policies           - validate and save new rules to policies.json
 *   GET /resource/status             - loop state and recent decisions
 *   GET /resource/decisions?since=N  - decisions for the Orchestration Service to enforce
 */
const express = require('express');
const store = require('./policyStore');
const { getStatus, getDecisions, restart } = require('./resource');

const router = express.Router();

router.get('/resource/policies', (req, res) => {
  res.status(200).json(store.get());
});

router.put('/resource/policies', (req, res) => {
  try {
    const saved = store.save(req.body);
    restart();
    res.status(200).json({ success: true, policies: saved });
  } catch (e) {
    res.status(400).json({ success: false, error: e.message, details: e.details || [] });
  }
});

router.get('/resource/status', (req, res) => {
  res.status(200).json(getStatus());
});

router.get('/resource/decisions', (req, res) => {
  const since = Number(req.query.since) || 0;
  res.status(200).json({ decisions: getDecisions(since) });
});

module.exports = router;