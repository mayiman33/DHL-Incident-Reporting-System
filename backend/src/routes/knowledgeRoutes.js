import { Router } from 'express';
import { authenticate, authorize } from '../middleware/auth.js';
import { readDb, writeDb } from '../utils/db.js';
import { normalizeIncident } from '../utils/incidentUtils.js';

const router = Router();

function normalizeKnowledge(item = {}) {
  return {
    id: item.id || `kb_${Math.random().toString(36).slice(2, 8)}`,
    title: item.title || '',
    question: item.question || '',
    answer: item.answer || '',
    kind: item.kind || 'faq',
    status: item.status || 'draft',
    incidentType: item.incidentType || 'Other',
    keywords: Array.isArray(item.keywords) ? item.keywords : [],
    linkedIncidentIds: Array.isArray(item.linkedIncidentIds) ? item.linkedIncidentIds : [],
    source: item.source || 'Manual',
    usageCount: Number(item.usageCount || 0),
    createdBy: item.createdBy || 'Operations Manager',
    createdAt: item.createdAt || new Date().toISOString(),
    updatedAt: item.updatedAt || item.createdAt || new Date().toISOString()
  };
}

function searchKnowledge(items = [], { q = '', kind = '', status = '', incidentType = '' } = {}) {
  let list = items.map(normalizeKnowledge);
  if (q) {
    const needle = String(q).toLowerCase();
    list = list.filter((item) => [item.title, item.question, item.answer, item.incidentType, ...(item.keywords || [])].join(' ').toLowerCase().includes(needle));
  }
  if (kind) list = list.filter((item) => item.kind === kind);
  if (status) list = list.filter((item) => item.status === status);
  if (incidentType) list = list.filter((item) => item.incidentType === incidentType);
  return list.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
}

function topKnowledge(knowledgeItems = [], incident) {
  const current = normalizeIncident(incident || {});
  const query = [current.incidentType, current.summary, current.description, ...(current.tags || [])].join(' ').toLowerCase();
  return knowledgeItems
    .map(normalizeKnowledge)
    .map((item) => {
      let score = 0;
      if (item.status === 'published') score += 3;
      if (item.incidentType === current.incidentType) score += 4;
      if ((item.linkedIncidentIds || []).includes(current.id)) score += 5;
      if ((item.keywords || []).some((keyword) => query.includes(String(keyword).toLowerCase()))) score += 2;
      if ([item.title, item.question, item.answer].join(' ').toLowerCase().includes(String(current.incidentType || '').toLowerCase())) score += 1;
      return { item, score };
    })
    .sort((a, b) => b.score - a.score || b.item.usageCount - a.item.usageCount)
    .map((entry) => entry.item)
    .slice(0, 5);
}

function buildReplyDraft(incident, knowledge = []) {
  const current = normalizeIncident(incident || {});
  const best = knowledge[0];
  const intro = current.customerName ? `Customer: ${current.customerName}` : 'Customer update';
  const issue = `Issue type: ${current.incidentType}`;
  const knowledgeLine = best?.answer || 'Please confirm the latest tracking or handling action before replying.';
  const compensation = current.claimAmountSuggested
    ? `Suggested compensation baseline: ${current.claimAmountSuggested.toFixed(2)} (${current.compensationRuleRef || 'manual review'}).`
    : '';
  const actions = (current.steps || []).slice(0, 3).map((step) => `- ${step.text}`).join('\n');
  return [intro, '', issue, '', knowledgeLine, '', 'Suggested next actions:', actions || '- Review the case details and share the next update time.', '', compensation].filter(Boolean).join('\n');
}


function buildRoleAssist(incident, role = 'agent', knowledge = []) {
  const current = normalizeIncident(incident || {});
  const best = knowledge[0];
  const suggestions = {
    agent: { title: 'Suggested field fill', primaryAction: 'Apply AI Suggestions', intro: 'Use the extracted data to complete the report form and send a consistent customer update.', bullets: [`Tracking / Order: ${current.trackingNumber || 'check uploaded materials'} / ${current.orderNumber || 'check uploaded materials'}`, `Customer / Contact: ${current.customerName || 'customer name missing'} / ${current.customerContact || 'contact missing'}`, `Recommended customer reply: ${best?.answer || 'Confirm the latest scan and tell the customer the next update time.'}`] },
    reviewer: { title: 'Review focus', primaryAction: 'Use Review Recommendations', intro: 'Focus on workflow progression, claim completeness and SLA risk before updating status.', bullets: [`Workflow recommendation: ${current.status === 'draft' ? 'Complete review first.' : 'Check whether resolution is fully evidenced.'}`, `Claim recommendation: ${current.claimStatus || 'claim not started'} · Suggested compensation ${Number(current.claimAmountSuggested || 0).toFixed(2)}`, `Escalation check: ${current.isOverdue || current.priority === 'Critical' ? 'Escalate or fast-track.' : 'Normal review path is acceptable.'}`] },
    manager: { title: 'Manager decision support', primaryAction: 'Use Closure Guidance', intro: 'Use AI guidance to close special issues, decide escalation and validate compensation policy.', bullets: [`Special issue reason: ${current.specialIssueReason || 'none provided'}`, `SLA / legal risk: ${current.isOverdue ? 'Overdue' : current.slaRiskLevel} · Legal warning ${current.legalDeadlineWarning ? 'active' : 'normal'}`, `Policy guidance: ${best?.answer || 'Review linked incidents and compensation rules before closure.'}`] }
  };
  return suggestions[role] || suggestions.agent;
}

router.get('/', authenticate, (req, res) => {
  const db = readDb();
  db.knowledgeBase = Array.isArray(db.knowledgeBase) ? db.knowledgeBase.map(normalizeKnowledge) : [];
  writeDb(db);
  res.json(searchKnowledge(db.knowledgeBase, req.query));
});

router.get('/assist/:incidentId', authenticate, (req, res) => {
  const db = readDb();
  const incident = (db.incidents || []).find((item) => item.id === req.params.incidentId);
  if (!incident) return res.status(404).json({ message: 'Incident not found.' });

  const relevantKnowledge = topKnowledge(db.knowledgeBase || [], incident);
  const similarCases = (db.incidents || [])
    .map(normalizeIncident)
    .filter((item) => item.id !== incident.id)
    .filter((item) => item.incidentType === incident.incidentType || (item.tags || []).some((tag) => (incident.tags || []).includes(tag)))
    .slice(0, 4)
    .map((item) => ({ id: item.id, title: item.title, status: item.status, priority: item.priority }));

  const role = req.user?.role || 'agent';
  res.json({
    relevantKnowledge,
    similarCases,
    suggestedQuestions: role === 'agent' ? ['Fill the missing fields for me.', 'Draft a customer-safe reply.', 'Which attachments still need review?'] : role === 'reviewer' ? ['What should be reviewed next?', 'What claim documents are still missing?', 'Should this incident be escalated to manager?'] : ['What is the best closure decision?', 'Is the claim recommendation within policy?', 'What risk should be highlighted to the team?'],
    customerReplyDraft: buildReplyDraft(incident, relevantKnowledge),
    roleAssist: buildRoleAssist(incident, role, relevantKnowledge)
  });
});

router.post('/ask', authenticate, (req, res) => {
  const db = readDb();
  const incident = (db.incidents || []).find((item) => item.id === req.body.incidentId);
  if (!incident) return res.status(404).json({ message: 'Incident not found.' });
  const question = String(req.body.question || '').trim();
  if (!question) return res.status(400).json({ message: 'Please enter a question.' });

  const knowledge = topKnowledge(db.knowledgeBase || [], incident);
  const answerBlocks = [
    buildReplyDraft(incident, knowledge),
    '',
    `Question: ${question}`,
    '',
    knowledge.length ? `Relevant knowledge: ${knowledge.map((item) => item.title).join(', ')}` : 'No exact knowledge entry matched, so manual review is recommended.'
  ];

  knowledge.forEach((item) => {
    item.usageCount = Number(item.usageCount || 0) + 1;
    item.updatedAt = new Date().toISOString();
  });
  writeDb(db);

  res.json({
    answer: answerBlocks.join('\n'),
    references: knowledge.map((item) => ({ id: item.id, title: item.title }))
  });
});

router.post('/', authenticate, authorize('manager'), (req, res) => {
  const db = readDb();
  const item = normalizeKnowledge({
    ...req.body,
    createdBy: req.user.name,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  });
  db.knowledgeBase = Array.isArray(db.knowledgeBase) ? db.knowledgeBase : [];
  db.knowledgeBase.unshift(item);
  writeDb(db);
  res.status(201).json(item);
});

router.put('/:id', authenticate, authorize('manager'), (req, res) => {
  const db = readDb();
  db.knowledgeBase = Array.isArray(db.knowledgeBase) ? db.knowledgeBase : [];
  const item = db.knowledgeBase.find((entry) => entry.id === req.params.id);
  if (!item) return res.status(404).json({ message: 'Knowledge item not found.' });
  Object.assign(item, {
    title: req.body.title ?? item.title,
    question: req.body.question ?? item.question,
    answer: req.body.answer ?? item.answer,
    kind: req.body.kind ?? item.kind,
    status: req.body.status ?? item.status,
    incidentType: req.body.incidentType ?? item.incidentType,
    keywords: Array.isArray(req.body.keywords) ? req.body.keywords : item.keywords,
    linkedIncidentIds: Array.isArray(req.body.linkedIncidentIds) ? req.body.linkedIncidentIds : item.linkedIncidentIds,
    source: req.body.source ?? item.source,
    updatedAt: new Date().toISOString()
  });
  writeDb(db);
  res.json(normalizeKnowledge(item));
});

export default router;
