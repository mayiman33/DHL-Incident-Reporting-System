import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { authenticate, authorize } from '../middleware/auth.js';
import { upload } from '../middleware/upload.js';
import { readDb, writeDb } from '../utils/db.js';
import { nowIso, withinLastDays } from '../utils/time.js';
import { sha256 } from '../utils/hash.js';
import { extractTextFromFile, sanitizeExtractedText } from '../services/parserService.js';
import { detectLanguage, generateIncidentDraft } from '../services/aiService.js';
import {
  VALID_STATUSES,
  CLAIM_STATUSES,
  normalizeSteps,
  calculateCompensation,
  canAccessIncident,
  canEditBody,
  canUploadAttachment,
  ensureKnowledgeCandidate,
  normalizeIncident,
  refreshIncidents,
  applyFilters,
  buildAttachmentMeta,
  buildImageAnalysis,
  applyIncidentAutomation
} from '../utils/incidentUtils.js';

const router = Router();

function refreshDbState(db) {
  const safe = {
    users: Array.isArray(db?.users) ? db.users : [],
    incidents: Array.isArray(db?.incidents) ? db.incidents : [],
    automationLogs: Array.isArray(db?.automationLogs) ? db.automationLogs : [],
    knowledgeBase: Array.isArray(db?.knowledgeBase) ? db.knowledgeBase : []
  };
  refreshIncidents(safe);
  return safe;
}


function normalizeRelativePaths(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function extractUploadBundle(files = [], textInput = '', relativePaths = []) {
  const attachments = [];
  const attachmentInsights = [];
  let combinedText = sanitizeExtractedText(textInput || '');
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const extractedText = sanitizeExtractedText(await extractTextFromFile(file.path, file.mimetype));
    if (String(extractedText || '').trim()) combinedText += `

${extractedText}`;
    const meta = buildAttachmentMeta(file, extractedText);
    meta.relativePath = relativePaths[index] || file.originalname || '';
    if (!meta.imageAnalysis && (file.mimetype || '').startsWith('image/')) meta.imageAnalysis = buildImageAnalysis(file, extractedText);
    attachments.push(meta);
    attachmentInsights.push({ id: meta.id, originalName: meta.originalName, category: meta.category, extractedTextPreview: meta.extractedTextPreview, imageAnalysis: meta.imageAnalysis });
  }
  return { combinedText: combinedText.trim(), attachments, attachmentInsights };
}

function buildTrend(incidents = []) {
  const labels = [...Array(7)].map((_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (6 - index));
    return date.toISOString().slice(0, 10);
  });
  return labels.map((label) => ({
    date: label,
    count: incidents.filter((item) => String(item.createdAt || '').slice(0, 10) === label).length
  }));
}

function buildTopKeywords(incidents = []) {
  const counts = new Map();
  incidents.forEach((item) => {
    (item.tags || []).forEach((tag) => {
      const key = String(tag || '').trim();
      if (!key) return;
      counts.set(key, (counts.get(key) || 0) + 1);
    });
  });
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([label, count]) => ({ label, count }));
}

function buildTopByField(incidents = [], field) {
  const counts = new Map();
  incidents.forEach((item) => {
    const key = item[field] || 'Other';
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([label, count]) => ({ label, count }));
}

function buildHeatmap(incidents = []) {
  const days = [...Array(7)].map((_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (6 - index));
    return date.toISOString().slice(0, 10);
  });
  const departments = [...new Set(incidents.map((item) => item.department).filter(Boolean))];
  return days.map((date) => ({
    date,
    departments: departments.reduce((acc, department) => {
      acc[department] = incidents.filter((item) => item.department === department && String(item.createdAt || '').slice(0, 10) === date).length;
      return acc;
    }, {})
  }));
}

router.get('/', authenticate, (req, res) => {
  const db = refreshDbState(readDb());
  writeDb(db);
  res.json(applyFilters(db.incidents || [], req.query, req.user));
});

function tokenizeForMatching(...values) {
  const stop = new Set(['the','and','for','with','from','this','that','parcel','package','incident','customer','report','dhl','已','的','了']);
  return values.join(' ').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ').split(/\s+/).map((x) => x.trim()).filter((x) => x.length > 2 && !stop.has(x));
}

function buildKnowledgeLinks(db, draft = {}) {
  const tokens = new Set(tokenizeForMatching(draft.title, draft.summary, draft.description, draft.incidentType, ...(draft.tags || [])));
  const items = Array.isArray(db.knowledgeBase) ? db.knowledgeBase : [];
  return items.map((item) => {
    const itemTokens = tokenizeForMatching(item.title, item.question, item.answer, item.incidentType, ...(item.keywords || []));
    const overlap = itemTokens.filter((token) => tokens.has(token));
    const typeBonus = item.incidentType && draft.incidentType && String(item.incidentType).toLowerCase() === String(draft.incidentType).toLowerCase() ? 3 : 0;
    const score = overlap.length + typeBonus;
    return { id: item.id, title: item.title, kind: item.kind, status: item.status, score, reason: typeBonus ? 'Incident type match + keyword overlap' : 'Keyword overlap', matchedKeywords: overlap.slice(0, 6) };
  }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 5);
}

function buildConflictWarnings(db, draft = {}, currentIncidentId = '') {
  const warnings = [];
  const links = buildKnowledgeLinks(db, draft);
  const publishedLinks = links.filter((item) => item.status === 'published');
  if (publishedLinks.length) warnings.push({ level: 'info', type: 'knowledge_link', message: 'Linked to ' + publishedLinks.length + ' published knowledge item(s) for reviewer validation.', evidence: publishedLinks.map((x) => x.title).join(', ') });
  const incidents = Array.isArray(db.incidents) ? db.incidents : [];
  const text = ((draft.title || '') + ' ' + (draft.summary || '') + ' ' + (draft.description || '')).toLowerCase();
  const publishedSameType = incidents.filter((item) => item.id !== currentIncidentId && item.status === 'published' && item.incidentType === draft.incidentType).slice(0, 5);
  for (const item of publishedSameType) {
    if (draft.priority && item.priority && draft.priority !== item.priority) warnings.push({ level: 'warning', type: 'priority_conflict', message: 'Priority differs from published case ' + item.id + '.', evidence: 'New: ' + draft.priority + '; Published: ' + item.priority });
    const itemText = ((item.title || '') + ' ' + (item.summary || '') + ' ' + (item.description || '')).toLowerCase();
    if ((text.includes('compensation') || text.includes('赔偿')) && (itemText.includes('no compensation') || itemText.includes('not eligible'))) warnings.push({ level: 'warning', type: 'compensation_conflict', message: 'Possible compensation conflict with published case ' + item.id + '.', evidence: item.title });
  }
  if (!warnings.length) warnings.push({ level: 'success', type: 'no_conflict', message: 'No obvious conflict found against published incidents or knowledge base.', evidence: 'Automated keyword/type comparison completed.' });
  return { conflictWarnings: warnings.slice(0, 6), linkedKnowledge: links };
}
router.get('/stats/summary', authenticate, (req, res) => {
  const db = refreshDbState(readDb());
  writeDb(db);
  const incidents = applyFilters(db.incidents || [], {}, req.user);
  const byStatus = incidents.reduce((acc, item) => {
    acc[item.status] = (acc[item.status] || 0) + 1;
    return acc;
  }, {});
  const byPriority = incidents.reduce((acc, item) => {
    acc[item.priority] = (acc[item.priority] || 0) + 1;
    return acc;
  }, {});
  const byDepartment = incidents.reduce((acc, item) => {
    acc[item.department] = (acc[item.department] || 0) + 1;
    return acc;
  }, {});
  const bySourceChannel = incidents.reduce((acc, item) => {
    acc[item.sourceChannel] = (acc[item.sourceChannel] || 0) + 1;
    return acc;
  }, {});
  const byClaimStatus = incidents.reduce((acc, item) => {
    const key = item.claimStatus || 'none';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
  const threeDaysAgo = Date.now() - 3 * 24 * 60 * 60 * 1000;
  const resolvedDurations = incidents
    .filter((item) => item.resolvedAt)
    .map((item) => (new Date(item.resolvedAt).getTime() - new Date(item.createdAt).getTime()) / (60 * 60 * 1000))
    .filter((item) => Number.isFinite(item) && item >= 0);
  const openDurations = incidents
    .filter((item) => !item.resolvedAt)
    .map((item) => (Date.now() - new Date(item.createdAt).getTime()) / (60 * 60 * 1000))
    .filter((item) => Number.isFinite(item) && item >= 0);
  const overdue = incidents.filter((item) => item.isOverdue).length;

  res.json({
    total: incidents.length,
    draft: byStatus.draft || 0,
    reviewed: byStatus.reviewed || 0,
    published: byStatus.published || 0,
    specialIssue: byStatus.special_issue || 0,
    byPriority,
    byDepartment,
    bySourceChannel,
    byClaimStatus,
    urgentOpen: incidents.filter((item) => ['Critical', 'High'].includes(item.priority) && item.status !== 'published').length,
    myOpen: incidents.filter((item) => item.createdBy?.id === req.user.id && ['draft', 'reviewed', 'special_issue'].includes(item.status)).length,
    myUploaded: incidents.filter((item) => item.createdBy?.id === req.user.id).length,
    customerPending: incidents.filter((item) => item.sourceChannel === 'Customer Portal' && item.createdBy?.id === 'portal' && item.status === 'draft').length,
    awaitingConfirm: incidents.filter((item) => item.createdBy?.id === req.user.id && item.status === 'reviewed').length,
    confirmedMine: incidents.filter((item) => item.createdBy?.id === req.user.id && item.status === 'published').length,
    recentUpdates: incidents.filter((item) => new Date(item.updatedAt).getTime() >= threeDaysAgo).length,
    recentMine: incidents.filter((item) => item.createdBy?.id === req.user.id).slice(0, 5),
    atRisk: incidents.filter((item) => item.slaRiskLevel === 'at_risk').length,
    overdue,
    overdueRate: incidents.length ? Number(((overdue / incidents.length) * 100).toFixed(2)) : 0,
    claimPending: incidents.filter((item) => item.claimStatus === 'claim_pending').length,
    avgResolutionHours: resolvedDurations.length ? Number((resolvedDurations.reduce((a, b) => a + b, 0) / resolvedDurations.length).toFixed(2)) : 0,
    avgOpenHours: openDurations.length ? Number((openDurations.reduce((a, b) => a + b, 0) / openDurations.length).toFixed(2)) : 0,
    topIncidentTypes: buildTopByField(incidents, 'incidentType'),
    topKeywords: buildTopKeywords(incidents),
    trend: buildTrend(incidents),
    workloadHeatmap: buildHeatmap(incidents)
  });
});

router.get('/:id', authenticate, (req, res) => {
  const db = refreshDbState(readDb());
  const incident = db.incidents.find((item) => item.id === req.params.id);
  if (!incident || !canAccessIncident(req.user, incident)) {
    return res.status(404).json({ message: 'Report not found.' });
  }
  writeDb(db);
  res.json(normalizeIncident(incident));
});


router.post('/drafts-from-folder', authenticate, authorize('agent', 'reviewer', 'bot'), upload.array('files', 100), async (req, res) => {
  try {
    const db = refreshDbState(readDb());
    const relativePaths = normalizeRelativePaths(req.body.relativePaths);
    if (!req.files?.length) return res.status(400).json({ message: 'Please choose a folder with images or files.' });
    const prepared = [];
    for (let index = 0; index < req.files.length; index += 1) {
      const file = req.files[index];
      const extractedText = sanitizeExtractedText(await extractTextFromFile(file.path, file.mimetype));
      const meta = buildAttachmentMeta(file, extractedText);
      meta.relativePath = relativePaths[index] || file.originalname || '';
      prepared.push({ file, extractedText, meta, relativePath: meta.relativePath });
    }
    const groups = new Map();
    for (const item of prepared) {
      const draft = await generateIncidentDraft(item.extractedText, db.incidents || []);
      const folderKey = String(item.relativePath || '').split('/').slice(0, -1).join('/');
      const key = draft.trackingNumber || draft.orderNumber || folderKey || draft.customerName || `misc_${Math.random().toString(36).slice(2, 8)}`;
      const current = groups.get(key) || { files: [], texts: [], attachmentInsights: [], attachments: [], groupKey: key, folderKey };
      current.files.push(item.file.originalname);
      current.texts.push(item.extractedText);
      current.attachments.push(item.meta);
      current.attachmentInsights.push({ id: item.meta.id, originalName: item.meta.originalName, category: item.meta.category, extractedTextPreview: item.meta.extractedTextPreview, imageAnalysis: item.meta.imageAnalysis });
      groups.set(key, current);
    }
    const drafts = [];
    for (const group of groups.values()) {
      const combinedText = sanitizeExtractedText(group.texts.join('\n\n'));
      const aiDraft = await generateIncidentDraft(combinedText, db.incidents || []);
      const reviewSignals = buildConflictWarnings(db, { ...aiDraft, description: combinedText });
      drafts.push({ aiDraft, textPreview: combinedText.slice(0, 4000), attachments: group.attachments, attachmentInsights: group.attachmentInsights, duplicateHash: sha256(combinedText.trim()), sourceLanguage: detectLanguage(combinedText), warning: 'Batch-generated from a folder upload. Please review before saving because grouping accuracy may be lower.', conflictWarnings: reviewSignals.conflictWarnings, linkedKnowledge: reviewSignals.linkedKnowledge, groupedFiles: group.files, groupKey: group.groupKey, folderKey: group.folderKey });
    }
    res.json({ isBatch: true, warning: 'Batch-generated from a folder upload. Please review each draft carefully before saving.', drafts });
  } catch (error) {
    res.status(500).json({ message: error.message || 'Failed to generate folder drafts.' });
  }
});

router.post('/draft-from-upload', authenticate, authorize('agent', 'reviewer', 'bot'), upload.array('files', 20), async (req, res) => {
  try {
    const db = refreshDbState(readDb());
    const { combinedText, attachments, attachmentInsights } = await extractUploadBundle(req.files || [], req.body.textInput || '', normalizeRelativePaths(req.body.relativePaths));

    if (!combinedText.trim()) {
      return res.status(400).json({ message: 'Please paste content or upload at least one file.' });
    }

    const duplicateHash = sha256(combinedText.trim());
    const duplicate = db.incidents.find((item) => item.duplicateHash === duplicateHash && withinLastDays(item.createdAt, 14));
    if (duplicate) {
      return res.status(409).json({ message: 'A similar report was already processed in the last 14 days.', duplicateIncidentId: duplicate.id });
    }

    const aiDraft = await generateIncidentDraft(combinedText, db.incidents || []);
    const reviewSignals = buildConflictWarnings(db, { ...aiDraft, description: combinedText });
    res.json({
      aiDraft,
      textPreview: combinedText.slice(0, 4000),
      attachments,
      attachmentInsights,
      duplicateHash,
      sourceLanguage: detectLanguage(combinedText),
      conflictWarnings: reviewSignals.conflictWarnings,
      linkedKnowledge: reviewSignals.linkedKnowledge
    });
  } catch (error) {
    res.status(500).json({ message: error.message || 'Failed to analyze content.' });
  }
});

router.post('/', authenticate, authorize('agent', 'reviewer', 'bot'), (req, res) => {
  const db = refreshDbState(readDb());
  const timestamp = nowIso();
  const {
    title,
    summary,
    description,
    incidentType,
    priority,
    department,
    tags = [],
    steps = [],
    attachments = [],
    duplicateHash,
    orderNumber = '',
    trackingNumber = '',
    customerName = '',
    customerContact = '',
    sourceChannel = 'Manual Upload',
    sourceLanguage = '',
    addressFragment = '',
    translations = {},
    shippingFee = 0,
    insured = false,
    declaredValue = 0,
    claimStatus = '',
    customerSentiment = 'neutral',
    priorityHint = '',
    language,
    conflictWarnings = [],
    linkedKnowledge = []
  } = req.body;

  if (!title || !summary || !description || !incidentType || !priority || !department) {
    return res.status(400).json({ message: 'Title, incident type, priority, department, summary, and description are required.' });
  }

  const finalHash = duplicateHash || sha256(`${title}${summary}${description}`);
  const duplicate = db.incidents.find((item) => item.duplicateHash === finalHash && withinLastDays(item.createdAt, 14));
  if (duplicate) {
    return res.status(409).json({ message: 'A similar report was already processed in the last 14 days.', duplicateIncidentId: duplicate.id });
  }

  const reviewSignals = buildConflictWarnings(db, { title, summary, description, incidentType, priority, tags });
  const finalConflictWarnings = Array.isArray(conflictWarnings) && conflictWarnings.length ? conflictWarnings : reviewSignals.conflictWarnings;
  const finalLinkedKnowledge = Array.isArray(linkedKnowledge) && linkedKnowledge.length ? linkedKnowledge : reviewSignals.linkedKnowledge;

  const compensation = calculateCompensation({ incidentType, shippingFee, declaredValue, insured });
  const incident = applyIncidentAutomation({
    id: `inc_${uuidv4().replace(/-/g, '').slice(0, 8)}`,
    title,
    summary,
    description,
    incidentType,
    priority,
    status: 'draft',
    department,
    tags,
    steps: normalizeSteps(steps),
    attachments,
    createdBy: { id: req.user.id, name: req.user.name, email: req.user.email },
    sourceChannel,
    sourceLanguage: sourceLanguage || language || detectLanguage(description || summary || title),
    version: 1,
    aiMeta: {
      language: language || detectLanguage(description || summary || title),
      conflictWarnings: finalConflictWarnings,
      linkedKnowledge: finalLinkedKnowledge
    },
    orderNumber,
    trackingNumber,
    customerName,
    customerContact,
    addressFragment,
    translations,
    duplicateHash: finalHash,
    conflictWarnings: finalConflictWarnings,
    linkedKnowledge: finalLinkedKnowledge,
    claimStatus,
    claimAmountSuggested: compensation.amount,
    suggestedCompensation: compensation.amount,
    compensationRuleRef: compensation.ruleRef,
    compensationExplanation: compensation.explanation,
    insured,
    shippingFee: Number(shippingFee || 0),
    declaredValue: Number(declaredValue || 0),
    customerSentiment,
    priorityHint: priorityHint || priority,
    flaggedReason: '',
    specialIssueReason: '',
    createdAt: timestamp,
    updatedAt: timestamp,
    history: [{ timestamp, action: 'created', from: null, to: 'draft', actor: req.user.name, notes: 'Report saved as draft.' }]
  });

  db.incidents.push(incident);
  writeDb(db);
  res.status(201).json(normalizeIncident(incident));
});

router.put('/:id', authenticate, authorize('agent', 'reviewer', 'manager', 'bot'), (req, res) => {
  const db = refreshDbState(readDb());
  const incident = db.incidents.find((item) => item.id === req.params.id);
  if (!incident) return res.status(404).json({ message: 'Report not found.' });
  if (!canEditBody(req.user, incident)) {
    return res.status(403).json({ message: 'Only the report creator can edit the report body.' });
  }

  Object.assign(incident, {
    title: req.body.title ?? incident.title,
    summary: req.body.summary ?? incident.summary,
    description: req.body.description ?? incident.description,
    incidentType: req.body.incidentType ?? incident.incidentType,
    priority: req.body.priority ?? incident.priority,
    department: req.body.department ?? incident.department,
    orderNumber: req.body.orderNumber ?? incident.orderNumber,
    trackingNumber: req.body.trackingNumber ?? incident.trackingNumber,
    customerName: req.body.customerName ?? incident.customerName,
    customerContact: req.body.customerContact ?? incident.customerContact,
    sourceChannel: req.body.sourceChannel ?? incident.sourceChannel,
    sourceLanguage: req.body.sourceLanguage ?? incident.sourceLanguage,
    addressFragment: req.body.addressFragment ?? incident.addressFragment,
    tags: req.body.tags ?? incident.tags,
    steps: normalizeSteps(req.body.steps ?? incident.steps),
    translations: req.body.translations ?? incident.translations,
    shippingFee: req.body.shippingFee !== undefined ? Number(req.body.shippingFee || 0) : incident.shippingFee,
    insured: req.body.insured !== undefined ? Boolean(req.body.insured) : incident.insured,
    declaredValue: req.body.declaredValue !== undefined ? Number(req.body.declaredValue || 0) : incident.declaredValue,
    customerSentiment: req.body.customerSentiment ?? incident.customerSentiment,
    priorityHint: req.body.priorityHint ?? incident.priorityHint,
    updatedAt: nowIso(),
    version: (incident.version || 1) + 1
  });

  incident.history = Array.isArray(incident.history) ? incident.history : [];
  incident.history.push({
    timestamp: incident.updatedAt,
    action: 'updated',
    from: incident.status,
    to: incident.status,
    actor: req.user.name,
    notes: req.body.historyNote || 'Report content updated.'
  });
  const reviewSignals = buildConflictWarnings(db, incident, incident.id);
  incident.conflictWarnings = reviewSignals.conflictWarnings;
  incident.linkedKnowledge = reviewSignals.linkedKnowledge;
  incident.aiMeta = { ...(incident.aiMeta || {}), conflictWarnings: reviewSignals.conflictWarnings, linkedKnowledge: reviewSignals.linkedKnowledge };
  const updated = applyIncidentAutomation(incident);
  Object.assign(incident, updated);
  writeDb(db);
  res.json(normalizeIncident(incident));
});

router.post('/:id/attachments', authenticate, authorize('agent', 'reviewer', 'manager', 'bot'), upload.array('files', 20), async (req, res) => {
  const db = refreshDbState(readDb());
  const incident = db.incidents.find((item) => item.id === req.params.id);
  if (!incident) return res.status(404).json({ message: 'Report not found.' });
  if (!canUploadAttachment(req.user, incident)) {
    return res.status(403).json({ message: 'You do not have permission to upload attachments for this report.' });
  }
  if (!req.files?.length) return res.status(400).json({ message: 'Please choose at least one file.' });

  const { attachments } = await extractUploadBundle(req.files || [], '', normalizeRelativePaths(req.body.relativePaths));
  incident.attachments = [...(incident.attachments || []), ...attachments];
  incident.updatedAt = nowIso();
  incident.version = (incident.version || 1) + 1;
  incident.history = Array.isArray(incident.history) ? incident.history : [];
  incident.history.push({
    timestamp: incident.updatedAt,
    action: 'attachment_added',
    from: incident.status,
    to: incident.status,
    actor: req.user.name,
    notes: `${attachments.length} attachment(s) uploaded.`
  });
  writeDb(db);
  res.status(201).json(normalizeIncident(incident));
});

router.patch('/:id/steps/:stepId', authenticate, authorize('reviewer', 'manager', 'bot'), (req, res) => {
  const db = refreshDbState(readDb());
  const incident = db.incidents.find((item) => item.id === req.params.id);
  if (!incident) return res.status(404).json({ message: 'Report not found.' });

  incident.steps = normalizeSteps(incident.steps);
  const step = incident.steps.find((item) => item.id === req.params.stepId);
  if (!step) return res.status(404).json({ message: 'Step not found.' });

  step.completed = typeof req.body.completed === 'boolean' ? req.body.completed : !step.completed;
  step.completedAt = step.completed ? nowIso() : null;
  incident.updatedAt = nowIso();
  incident.version = (incident.version || 1) + 1;
  incident.history = Array.isArray(incident.history) ? incident.history : [];
  incident.history.push({
    timestamp: incident.updatedAt,
    action: 'step_updated',
    from: incident.status,
    to: incident.status,
    actor: req.user.name,
    notes: `${step.text} marked as ${step.completed ? 'completed' : 'incomplete'}.`
  });
  writeDb(db);
  res.json(normalizeIncident(incident));
});

router.patch('/:id/status', authenticate, authorize('agent', 'reviewer', 'manager', 'bot'), (req, res) => {
  const { status, notes = '' } = req.body;
  if (!VALID_STATUSES.includes(status)) {
    return res.status(400).json({ message: 'Invalid status.' });
  }

  const db = refreshDbState(readDb());
  const incident = db.incidents.find((item) => item.id === req.params.id);
  if (!incident) return res.status(404).json({ message: 'Report not found.' });

  const previous = incident.status;
  const isManager = req.user.role === 'manager';
  const isReviewer = req.user.role === 'reviewer';
  const isAgent = req.user.role === 'agent';

  if (status === 'special_issue' && !String(notes).trim()) {
    return res.status(400).json({ message: 'Please provide a reason when flagging a special issue.' });
  }

  if (isAgent) {
    const isUnassignedPortalDraft = incident.sourceChannel === 'Customer Portal' && incident.createdBy?.id === 'portal' && previous === 'draft';
    if (isUnassignedPortalDraft && status === 'reviewed') {
      incident.createdBy = { id: req.user.id, name: req.user.name, email: req.user.email };
      const acceptedAt = nowIso();
      incident.reviewedAt = acceptedAt;
      incident.slaDeadline = new Date(new Date(acceptedAt).getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
      incident.overdueAt = incident.slaDeadline;
      incident.legalWarningAt = incident.slaDeadline;
    } else {
      if (incident.createdBy?.id !== req.user.id) {
        return res.status(403).json({ message: 'Agents can only update reports assigned to themselves.' });
      }
      if (status !== 'published') {
        return res.status(403).json({ message: 'Support agents can only confirm resolved reports or accept customer portal reports.' });
      }
    }
  }

  if (isReviewer) {
    if (previous === 'published' && status === 'draft') {
      return res.status(403).json({ message: 'Only a manager can reopen a published report.' });
    }
    if (previous === 'special_issue' && status !== 'special_issue') {
      return res.status(403).json({ message: 'Only a manager can move a special issue out of that state.' });
    }
    if (!['reviewed', 'published', 'special_issue'].includes(status)) {
      return res.status(403).json({ message: 'Review leads can only complete review, confirm resolution, or escalate to manager.' });
    }
  }

  incident.status = status;
  incident.updatedAt = nowIso();
  incident.version = (incident.version || 1) + 1;
  if (status === 'special_issue') {
    incident.flaggedReason = String(notes || '').trim();
    incident.specialIssueReason = String(notes || '').trim();
  }
  if (status !== 'special_issue' && previous === 'special_issue' && isManager) {
    incident.flaggedReason = '';
    incident.specialIssueReason = '';
  }
  if (status === 'reviewed') {
    incident.reviewedAt = incident.updatedAt;
  }
  if (status === 'published') {
    incident.resolvedAt = incident.updatedAt;
    ensureKnowledgeCandidate(db, incident);
  }
  if (status === 'draft' && previous === 'published') {
    incident.resolvedAt = '';
  }
  incident.history = Array.isArray(incident.history) ? incident.history : [];
  incident.history.push({
    timestamp: incident.updatedAt,
    action: 'status_changed',
    from: previous,
    to: status,
    actor: req.user.name,
    notes: notes || `Status changed from ${previous} to ${status}.`
  });
  const updated = applyIncidentAutomation(incident);
  Object.assign(incident, updated);
  writeDb(db);
  res.json(normalizeIncident(incident));
});

router.patch('/:id/claim', authenticate, authorize('reviewer', 'manager', 'bot'), (req, res) => {
  const db = refreshDbState(readDb());
  const incident = db.incidents.find((item) => item.id === req.params.id);
  if (!incident) return res.status(404).json({ message: 'Report not found.' });

  const nextClaimStatus = req.body.claimStatus ?? incident.claimStatus;
  if (!CLAIM_STATUSES.includes(nextClaimStatus)) {
    return res.status(400).json({ message: 'Invalid claim status.' });
  }

  const previousClaimStatus = incident.claimStatus || '-';
  incident.claimStatus = nextClaimStatus;
  incident.shippingFee = req.body.shippingFee !== undefined ? Number(req.body.shippingFee || 0) : incident.shippingFee;
  incident.insured = req.body.insured !== undefined ? Boolean(req.body.insured) : incident.insured;
  incident.declaredValue = req.body.declaredValue !== undefined ? Number(req.body.declaredValue || 0) : incident.declaredValue;
  incident.updatedAt = nowIso();
  incident.version = (incident.version || 1) + 1;
  const compensation = calculateCompensation(incident);
  incident.claimAmountSuggested = compensation.amount;
  incident.suggestedCompensation = compensation.amount;
  incident.compensationRuleRef = compensation.ruleRef;
  incident.compensationExplanation = compensation.explanation;
  incident.history = Array.isArray(incident.history) ? incident.history : [];
  incident.history.push({
    timestamp: incident.updatedAt,
    action: 'claim_updated',
    from: previousClaimStatus,
    to: nextClaimStatus || '-',
    actor: req.user.name,
    notes: req.body.notes || `Claim status updated to ${nextClaimStatus || 'none'}.`
  });
  writeDb(db);
  res.json(normalizeIncident(incident));
});

router.post('/:id/notes', authenticate, authorize('reviewer', 'manager', 'bot'), (req, res) => {
  const db = refreshDbState(readDb());
  const incident = db.incidents.find((item) => item.id === req.params.id);
  if (!incident) return res.status(404).json({ message: 'Report not found.' });
  const note = String(req.body.note || '').trim();
  if (!note) return res.status(400).json({ message: 'Please enter a note.' });

  incident.handlingNotes = Array.isArray(incident.handlingNotes) ? incident.handlingNotes : [];
  incident.handlingNotes.push({
    id: `note_${Math.random().toString(36).slice(2, 10)}`,
    author: req.user.name,
    role: req.user.role,
    note,
    createdAt: nowIso()
  });
  incident.updatedAt = nowIso();
  incident.version = (incident.version || 1) + 1;
  incident.history = Array.isArray(incident.history) ? incident.history : [];
  incident.history.push({
    timestamp: incident.updatedAt,
    action: 'note_added',
    from: incident.status,
    to: incident.status,
    actor: req.user.name,
    notes: 'Handling note added.'
  });
  writeDb(db);
  res.status(201).json(normalizeIncident(incident));
});

router.delete('/:id', authenticate, authorize('manager'), (req, res) => {
  const db = refreshDbState(readDb());
  const index = db.incidents.findIndex((item) => item.id === req.params.id);
  if (index === -1) return res.status(404).json({ message: 'Report not found.' });
  if (db.incidents[index].status !== 'special_issue') {
    return res.status(400).json({ message: 'Only special issue reports can be deleted.' });
  }
  db.incidents.splice(index, 1);
  writeDb(db);
  res.status(204).send();
});

export default router;
