/**
 * Policy Store
 * Path: src/resourceManagement/policyStore.js
 * Loads and saves the rules in policies.json (the single place policies live).
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, 'policies.json');
let cache = null;

function load() {
  cache = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  return cache;
}

function get() {
  return cache || load();
}

const isPct = (v) => typeof v === 'number' && v > 0 && v <= 100;
const isPos = (v) => typeof v === 'number' && v > 0;

function validate(p) {
  const errors = [];
  if (!isPos(p.scrapeIntervalSeconds)) errors.push('scrapeIntervalSeconds must be > 0');

  const A = p.ruleA || {};
  const m = A.memory || {};
  const c = A.cpu || {};
  if (!isPos(A.consecutiveBreaches)) errors.push('ruleA.consecutiveBreaches must be > 0');
  if (!isPct(m.scaleUpAbovePercent)) errors.push('ruleA.memory.scaleUpAbovePercent must be 1-100');
  if (!isPct(m.scaleDownBelowPercent)) errors.push('ruleA.memory.scaleDownBelowPercent must be 1-100');
  if (m.scaleDownBelowPercent >= m.scaleUpAbovePercent)
    errors.push('scaleDownBelowPercent must be lower than scaleUpAbovePercent');
  if (!isPos(m.minMiB) || !isPos(m.maxMiB) || m.minMiB > m.maxMiB)
    errors.push('ruleA.memory min/max MiB invalid');
  if (!isPct(c.scaleUpAbovePercent)) errors.push('ruleA.cpu.scaleUpAbovePercent must be 1-100');
  if (!isPos(c.maxCores) || !isPos(c.stepCores)) errors.push('ruleA.cpu cores values must be > 0');

  const B = p.ruleB || {};
  if (!isPct(B.hostMemoryLimitPercent)) errors.push('ruleB.hostMemoryLimitPercent must be 1-100');
  if (!isPct(B.recoverBelowPercent) || B.recoverBelowPercent >= B.hostMemoryLimitPercent)
    errors.push('ruleB.recoverBelowPercent must be below hostMemoryLimitPercent');
  if (!Array.isArray(B.protectedContainers)) errors.push('ruleB.protectedContainers must be an array');

  return errors;
}

function save(p) {
  const errors = validate(p);
  if (errors.length) {
    const e = new Error('Invalid policy');
    e.details = errors;
    throw e;
  }
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(p, null, 2));
  fs.renameSync(tmp, FILE); // atomic replace
  cache = p;
  return p;
}

module.exports = { get, load, save, validate };