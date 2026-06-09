import path from 'path';

export const VALID_STATUSES = ['draft', 'reviewed', 'published', 'special_issue'];
export const PRIORITIES = ['Critical', 'High', 'Medium', 'Low'];
export const INCIDENT_TYPES = ['Delay', 'Lost', 'Damaged', 'Address Issue', 'Other'];
export const SOURCE_CHANNELS = ['Email', 'Telegram', 'Phone', 'WhatsApp', 'Manual Upload', 'RPA Import', 'Customer Portal'];
export const CLAIM_STATUSES = ['', 'claim_pending', 'claim_approved', 'claim_rejected', 'claim_paid'];

export function normalizeSteps(steps = []) {
  return (Array.isArray(steps) ? steps : []).map((step, index) => {
    if (typeof step === 'string') {
      return {
        id: `step_${index + 1}`,
        text: step,
        completed: false,
        completedAt: null
      };
    }
    return {
      id: step.id || `step_${index + 1}`,
      text: step.text || step.label || '',
      completed: Boolean(step.completed),
      completedAt: step.completedAt || null
    };
  }).filter((step) => step.text);
}

export function getSlaHours(priority = 'Medium') {
  return 7 * 24;
}

export function nextPriority(priority = 'Medium') {
  return {
    Low: 'Medium',
    Medium: 'High',
    High: 'Critical',
    Critical: 'Critical'
  }[priority] || 'High';
}

export function computeSlaDeadline(createdAt, priority = 'Medium') {
  const base = new Date(createdAt || Date.now());
  return new Date(base.getTime() + getSlaHours(priority) * 60 * 60 * 1000).toISOString();
}

export function computeLegalWarningAt(createdAt) {
  const base = new Date(createdAt || Date.now());
  return new Date(base.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
}

export function inferSentimentFromText(text = '') {
  const value = String(text).toLowerCase();
  if (/(angry|furious|upset|complaint|legal|赔偿|投诉|生气|frustrated|terrible|unacceptable|bad service|refund now)/.test(value)) return 'negative';
  if (/(thanks|thank you|appreciate|resolved|ok now|已解决|感谢|terima kasih)/.test(value)) return 'positive';
  return 'neutral';
}

export function inferPriorityHint(payload = {}) {
  const text = [
    payload.title,
    payload.summary,
    payload.description,
    payload.specialIssueReason,
    payload.flaggedReason
  ].join(' ').toLowerCase();

  if (payload.priority === 'Critical') return 'Critical';
  if (/(lost|missing|critical|vip|legal|no delivery attempt|delivery dispute|urgent|damage photos|claim)/.test(text)) {
    return payload.priority === 'Low' ? 'Medium' : (payload.priority || 'High');
  }
  if (/(delay|address|reschedule|follow up)/.test(text)) {
    return payload.priority || 'Medium';
  }
  return payload.priority || 'Medium';
}

export function extractAddressFragment(text = '') {
  const raw = String(text).replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  const patterns = [
    /(address|delivery address|alamat|地址)\s*[:#-]?\s*([^\n.]{10,120})/i,
    /(postcode|zip)\s*[:#-]?\s*([A-Z0-9\- ]{4,20}[^\n.]*)/i
  ];
  for (const pattern of patterns) {
    const match = raw.match(pattern);
    if (match) return match[2].trim();
  }
  const lines = raw.split(/\n|\./).map((item) => item.trim()).filter(Boolean);
  const guess = lines.find((line) => /(jalan|street|road|lorong|avenue|tower|unit|block|no\.|#)/i.test(line));
  return guess || '';
}

export function classifyAttachment(file = {}) {
  const ext = path.extname(file.originalname || file.filename || '').toLowerCase();
  const mime = String(file.mimetype || file.mimeType || '').toLowerCase();
  if (mime.startsWith('image/') || ['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
    return 'image';
  }
  if (mime === 'application/pdf' || ext === '.pdf') {
    return 'report';
  }
  if (ext === '.docx' || ext === '.doc') {
    return 'report';
  }
  if (/(damage|photo|image|picture|pic)/i.test(file.originalname || '')) {
    return 'damage_photo';
  }
  if (/(value|invoice|receipt|proof)/i.test(file.originalname || '')) {
    return 'value_proof';
  }
  if (/(sign|pod|delivery)/i.test(file.originalname || '')) {
    return 'proof_of_delivery';
  }
  return 'file';
}

function safeOcrField(text = '', max = 180) {
  const value = String(text || '').replace(/[\u0000\ufffd\u0080-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  const allowed = (value.match(/[A-Za-z\u4e00-\u9fff\d\s@:/#,+().-]/g) || []).length;
  if (!value || allowed / Math.max(value.length, 1) < 0.72) return '';
  return value.slice(0, max);
}

export function buildImageAnalysis(file = {}, extractedText = '') {
  const name = String(file.originalname || file.filename || '').toLowerCase();
  const text = safeOcrField(extractedText, 500).toLowerCase();
  const source = `${name} ${text}`;
  return {
    addressInfo: safeOcrField(extractAddressFragment(extractedText), 160),
    packageStatus: /(damaged|broken|wet|torn|dent|leaking|压痕|破损|rosak)/.test(source)
      ? 'Damaged visible'
      : /(delivered|signed|received|proof of delivery|pod|签收)/.test(source)
        ? 'Delivery / sign-off evidence'
        : /(label|address|postcode|delivery address|地址|postcode)/.test(source)
          ? 'Address / label evidence'
          : 'General image evidence',
    hasVisibleDamage: /(damaged|broken|wet|torn|dent|leaking|破损|损坏|rosak)/.test(source),
    signoffText: /(signed|signature|received by|proof of delivery|pod|签收)/.test(source)
      ? safeOcrField(extractedText, 180)
      : ''
  };
}

export function buildAttachmentMeta(file, extractedText = '') {
  const filename = path.basename(file.path || file.filename || file.originalname || '');
  const category = classifyAttachment(file);
  return {
    id: `att_${Math.random().toString(36).slice(2, 10)}`,
    originalName: file.originalname,
    filename,
    mimeType: file.mimetype,
    size: file.size,
    url: `/uploads/${filename}`,
    category,
    extractedTextPreview: safeOcrField(extractedText, 240),
    imageAnalysis: category === 'image' || category === 'damage_photo'
      ? buildImageAnalysis(file, extractedText)
      : null
  };
}

export function calculateCompensation(incident = {}) {
  const shippingFee = Number(incident.shippingFee || 0);
  const declaredValue = Number(incident.declaredValue || 0);
  const insured = Boolean(incident.insured);
  const type = incident.incidentType || 'Other';

  if (type === 'Delay') {
    const amount = Number((shippingFee * (insured ? 1 : 0.5)).toFixed(2));
    return {
      amount,
      ruleRef: 'rule_delay_v1',
      explanation: 'Delay cases suggest a shipping-fee-based goodwill compensation.'
    };
  }

  if (type === 'Lost') {
    const amount = insured
      ? Number((declaredValue || shippingFee * 5).toFixed(2))
      : Number((Math.min(declaredValue || shippingFee * 3, shippingFee * 5 || declaredValue || 0)).toFixed(2));
    return {
      amount,
      ruleRef: 'rule_lost_v1',
      explanation: insured
        ? 'Lost insured shipment uses declared value as the baseline.'
        : 'Lost uninsured shipment uses a declared-value cap or shipping-fee multiple as the baseline.'
    };
  }

  if (type === 'Damaged') {
    const baseline = declaredValue || shippingFee * 2;
    const amount = Number((insured ? baseline * 0.4 : baseline * 0.25).toFixed(2));
    return {
      amount,
      ruleRef: 'rule_damaged_v1',
      explanation: 'Damaged parcel cases suggest partial value compensation or repair-equivalent support.'
    };
  }

  if (type === 'Address Issue') {
    const amount = Number((shippingFee * 0.2).toFixed(2));
    return {
      amount,
      ruleRef: 'rule_address_v1',
      explanation: 'Address issue cases usually suggest limited goodwill compensation unless extra loss is proven.'
    };
  }

  const amount = Number((shippingFee * 0.5).toFixed(2));
  return {
    amount,
    ruleRef: 'rule_general_v1',
    explanation: 'General cases suggest manual review with a limited goodwill baseline.'
  };
}

export function canAccessIncident(user, incident) {
  if (!user || !incident) return false;
  if (['reviewer', 'manager', 'bot'].includes(user.role)) return !(incident.sourceChannel === 'Customer Portal' && incident.createdBy?.id === 'portal' && incident.status === 'draft');
  return user.role === 'agent' && (incident.createdBy?.id === user.id || incident.sourceChannel === 'Customer Portal' || incident.status === 'reviewed' || incident.status === 'published');
}

export function canEditBody(user, incident) {
  return user?.role === 'agent' && (incident?.createdBy?.id === user.id || (incident?.sourceChannel === 'Customer Portal' && incident?.createdBy?.id === 'portal' && incident?.status === 'draft'));
}

export function canUploadAttachment(user, incident) {
  if (!user || !incident) return false;
  if (['reviewer', 'manager', 'bot'].includes(user.role)) return true;
  return canEditBody(user, incident);
}

export function ensureIncidentShape(item = {}) {
  const now = new Date().toISOString();
  const sourceChannel = SOURCE_CHANNELS.includes(item.sourceChannel) ? item.sourceChannel : ({ Chat: 'WhatsApp', 'Phone Note': 'Phone', Manual: 'Manual Upload' }[item.sourceChannel] || item.sourceChannel || 'Email');
  const incident = {
    id: item.id || `inc_${Math.random().toString(36).slice(2, 10)}`,
    title: item.title || '',
    summary: item.summary || '',
    description: item.description || '',
    incidentType: INCIDENT_TYPES.includes(item.incidentType) ? item.incidentType : 'Other',
    priority: PRIORITIES.includes(item.priority) ? item.priority : 'Medium',
    status: VALID_STATUSES.includes(item.status) ? item.status : 'draft',
    department: item.department || 'Operations',
    tags: Array.isArray(item.tags) ? item.tags : [],
    steps: normalizeSteps(item.steps || []),
    attachments: Array.isArray(item.attachments) ? item.attachments : [],
    createdBy: item.createdBy || null,
    sourceChannel,
    sourceLanguage: item.sourceLanguage || item.aiMeta?.language || item.language || 'en',
    slaDeadline: item.slaDeadline || '',
    overdueAt: item.overdueAt || '',
    legalWarningAt: item.legalWarningAt || '',
    isOverdue: Boolean(item.isOverdue),
    legalDeadlineWarning: Boolean(item.legalDeadlineWarning),
    slaRiskLevel: item.slaRiskLevel || 'normal',
    escalationLevel: Number(item.escalationLevel || 0),
    claimStatus: CLAIM_STATUSES.includes(item.claimStatus || '') ? (item.claimStatus || '') : '',
    claimAmountSuggested: Number(item.claimAmountSuggested || item.suggestedCompensation || 0),
    suggestedCompensation: Number(item.suggestedCompensation || item.claimAmountSuggested || 0),
    compensationRuleRef: item.compensationRuleRef || '',
    compensationExplanation: item.compensationExplanation || '',
    insured: Boolean(item.insured),
    shippingFee: Number(item.shippingFee || 0),
    declaredValue: Number(item.declaredValue || 0),
    customerName: item.customerName || '',
    customerContact: item.customerContact || '',
    orderNumber: item.orderNumber || '',
    trackingNumber: item.trackingNumber || '',
    addressFragment: item.addressFragment || '',
    customerSentiment: item.customerSentiment || 'neutral',
    priorityHint: item.priorityHint || item.priority || 'Medium',
    translations: item.translations || {},
    specialIssueReason: item.specialIssueReason || item.flaggedReason || '',
    flaggedReason: item.flaggedReason || item.specialIssueReason || '',
    aiMeta: item.aiMeta || { language: item.sourceLanguage || 'en', conflictWarnings: item.conflictWarnings || [] },
    duplicateHash: item.duplicateHash || '',
    history: Array.isArray(item.history) ? item.history : [],
    handlingNotes: Array.isArray(item.handlingNotes) ? item.handlingNotes : [],
    knowledgeCandidate: Boolean(item.knowledgeCandidate),
    reviewerAlerted: Boolean(item.reviewerAlerted),
    managerAlerted: Boolean(item.managerAlerted),
    portalFeedback: item.portalFeedback || null,
    rpa: item.rpa || null,
    duplicateCheck: item.duplicateCheck || null,
    sourceFile: item.sourceFile || '',
    resolvedAt: item.resolvedAt || '',
    reviewedAt: item.reviewedAt || '',
    version: Number(item.version || 1),
    createdAt: item.createdAt || now,
    updatedAt: item.updatedAt || item.createdAt || now
  };
  return incident;
}

export function applyIncidentAutomation(item = {}) {
  const incident = ensureIncidentShape(item);
  incident.customerSentiment = incident.customerSentiment || inferSentimentFromText([incident.summary, incident.description].join(' '));
  incident.priorityHint = inferPriorityHint(incident);
  if (!incident.addressFragment) incident.addressFragment = extractAddressFragment([incident.summary, incident.description].join('\n'));
  const slaBase = incident.sourceChannel === 'Customer Portal' && incident.createdBy?.id !== 'portal' && incident.reviewedAt ? incident.reviewedAt : incident.createdAt;
  incident.slaDeadline = computeSlaDeadline(slaBase, incident.priority);
  incident.overdueAt = incident.slaDeadline;
  incident.legalWarningAt = computeLegalWarningAt(slaBase);

  const compensation = calculateCompensation(incident);
  incident.claimAmountSuggested = compensation.amount;
  incident.suggestedCompensation = compensation.amount;
  incident.compensationRuleRef = compensation.ruleRef;
  incident.compensationExplanation = compensation.explanation;

  const now = Date.now();
  const deadline = new Date(incident.slaDeadline).getTime();
  const legalWarningAt = new Date(incident.legalWarningAt).getTime();
  const remaining = deadline - now;
  const overdue = remaining < 0 && incident.status !== 'published';
  const atRiskWindow = Math.min(getSlaHours(incident.priority) * 60 * 60 * 1000 * 0.25, 6 * 60 * 60 * 1000);

  incident.isOverdue = overdue;
  incident.slaRiskLevel = overdue ? 'overdue' : remaining <= atRiskWindow ? 'at_risk' : 'normal';
  incident.legalDeadlineWarning = now >= legalWarningAt;

  if (overdue) {
    if (!incident.reviewerAlerted) incident.reviewerAlerted = true;
    if (['reviewed', 'special_issue'].includes(incident.status) && !incident.managerAlerted) incident.managerAlerted = true;
    if (incident.escalationLevel < 1) incident.escalationLevel = 1;
    const bumped = nextPriority(incident.priority);
    if (bumped !== incident.priority) incident.priority = bumped;
  }

  if (incident.status === 'published' && !incident.resolvedAt) {
    incident.resolvedAt = incident.updatedAt || new Date().toISOString();
  }
  if (incident.status !== 'published' && item.status === 'published' && !incident.resolvedAt) {
    incident.resolvedAt = item.resolvedAt || '';
  }

  return incident;
}

export function normalizeIncident(item) {
  return applyIncidentAutomation(item);
}

export function refreshIncidents(target) {
  if (Array.isArray(target)) {
    return target.map((item) => applyIncidentAutomation(item));
  }
  if (Array.isArray(target?.incidents)) {
    target.incidents = target.incidents.map((item) => applyIncidentAutomation(item));
  }
  return target;
}

export function applyFilters(results, query = {}, user) {
  let filtered = (Array.isArray(results) ? results : []).map(normalizeIncident);
  if (user?.role === 'agent') filtered = filtered.filter((item) => item.createdBy?.id === user.id || item.sourceChannel === 'Customer Portal' || item.status === 'reviewed' || item.status === 'published');
  if (['reviewer', 'manager'].includes(user?.role)) filtered = filtered.filter((item) => !(item.sourceChannel === 'Customer Portal' && item.createdBy?.id === 'portal' && item.status === 'draft'));

  const {
    search = '',
    status,
    priority,
    department,
    creator,
    dateFrom,
    dateTo,
    language,
    queue,
    sourceChannel,
    claimStatus,
    incidentType,
    slaState
  } = query;

  if (search) {
    const q = String(search).toLowerCase();
    filtered = filtered.filter((item) => [
      item.title,
      item.summary,
      item.description,
      item.department,
      item.incidentType,
      item.customerName,
      item.customerContact,
      item.orderNumber,
      item.trackingNumber,
      item.addressFragment,
      ...(item.tags || [])
    ].join(' ').toLowerCase().includes(q));
  }
  if (status) filtered = filtered.filter((item) => item.status === status);
  if (priority) filtered = filtered.filter((item) => item.priority === priority);
  if (department) filtered = filtered.filter((item) => item.department === department);
  if (creator) filtered = filtered.filter((item) => item.createdBy?.name?.toLowerCase().includes(String(creator).toLowerCase()));
  if (language) filtered = filtered.filter((item) => (item.sourceLanguage || item.aiMeta?.language || 'en') === language);
  if (sourceChannel) filtered = filtered.filter((item) => item.sourceChannel === sourceChannel);
  if (claimStatus) filtered = filtered.filter((item) => item.claimStatus === claimStatus);
  if (incidentType) filtered = filtered.filter((item) => item.incidentType === incidentType);
  if (dateFrom) filtered = filtered.filter((item) => new Date(item.createdAt) >= new Date(dateFrom));
  if (dateTo) filtered = filtered.filter((item) => new Date(item.createdAt) <= new Date(`${dateTo}T23:59:59`));
  if (slaState === 'atRisk') filtered = filtered.filter((item) => item.slaRiskLevel === 'at_risk');
  if (slaState === 'overdue') filtered = filtered.filter((item) => item.isOverdue);
  if (slaState === 'normal') filtered = filtered.filter((item) => item.slaRiskLevel === 'normal' && !item.isOverdue);

  if (queue === 'need-review') filtered = filtered.filter((item) => item.status === 'draft' && !(item.sourceChannel === 'Customer Portal' && item.createdBy?.id === 'portal'));
  if (queue === 'customer-pending') filtered = filtered.filter((item) => item.sourceChannel === 'Customer Portal' && item.createdBy?.id === 'portal' && item.status === 'draft');
  if (queue === 'my-reports') filtered = filtered.filter((item) => item.createdBy?.id === user?.id);
  if (queue === 'all-agent-visible') filtered = filtered.filter((item) => !(item.sourceChannel === 'Customer Portal' && item.createdBy?.id === 'portal'));
  if (queue === 'manager-all') filtered = filtered.filter((item) => !(item.sourceChannel === 'Customer Portal' && item.createdBy?.id === 'portal'));
  if (queue === 'confirmed-mine') filtered = filtered.filter((item) => item.createdBy?.id === user?.id && item.status === 'published');
  if (queue === 'reviewed') filtered = filtered.filter((item) => item.status === 'reviewed');
  if (queue === 'published') filtered = filtered.filter((item) => item.status === 'published');
  if (queue === 'special' || queue === 'special_issue') filtered = filtered.filter((item) => item.status === 'special_issue');
  if (queue === 'urgent') filtered = filtered.filter((item) => ['Critical', 'High'].includes(item.priority) && item.status !== 'published');
  if (queue === 'my-open') filtered = filtered.filter((item) => item.createdBy?.id === user?.id && ['draft', 'reviewed', 'special_issue'].includes(item.status));
  if (queue === 'awaiting-confirm') filtered = filtered.filter((item) => item.createdBy?.id === user?.id && item.status === 'reviewed');
  if (queue === 'claims') filtered = filtered.filter((item) => Boolean(item.claimStatus));
  if (queue === 'overdue') filtered = filtered.filter((item) => item.isOverdue);

  filtered.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
  return filtered;
}

export function buildKnowledgeCandidate(incident = {}) {
  const title = incident.incidentType === 'Damaged'
    ? 'Damaged parcel claim checklist'
    : incident.incidentType === 'Delay'
      ? 'Delay case follow-up reply'
      : incident.incidentType === 'Address Issue'
        ? 'Address issue handling'
        : incident.incidentType === 'Lost'
          ? 'Lost parcel compensation rule'
          : 'Special issue closure template';

  const answerBase = incident.incidentType === 'Damaged'
    ? 'Collect damage photos, proof of item value, proof of delivery or signature image, and any warehouse or handling record that explains the damage point.'
    : incident.incidentType === 'Delay'
      ? 'Acknowledge the delay, confirm the latest scan, share the current follow-up action, and provide the next promised update time.'
      : incident.incidentType === 'Address Issue'
        ? 'Verify the address fragment, postcode, and contact number with the customer first. If the courier still cannot attempt delivery, correct the address in the system and advise the next delivery window.'
        : incident.incidentType === 'Lost'
          ? 'If the shipment is insured, use the declared value as the baseline. Without insurance, use the declared value cap or a multiple of the shipping fee, then review the final case manually.'
          : 'A special issue can be closed after the root cause has been reviewed, the final action or compensation decision has been documented, and the customer-facing resolution has been confirmed.';

  return {
    id: `kb_${Math.random().toString(36).slice(2, 8)}`,
    title,
    question: incident.summary || incident.title,
    answer: answerBase,
    kind: incident.incidentType === 'Lost' ? 'compensation_rule' : 'faq',
    status: 'draft',
    incidentType: incident.incidentType || 'Other',
    keywords: [incident.incidentType, ...(incident.tags || [])].filter(Boolean).slice(0, 6),
    linkedIncidentIds: [incident.id].filter(Boolean),
    source: 'Resolved incident auto-capture',
    usageCount: 0,
    createdBy: incident.createdBy?.name || 'System Bot',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

export function ensureKnowledgeCandidate(db, incident) {
  if (!db || !incident) return;
  db.knowledgeBase = Array.isArray(db.knowledgeBase) ? db.knowledgeBase : [];
  const exists = db.knowledgeBase.find((item) => (item.linkedIncidentIds || []).includes(incident.id));
  if (!exists) {
    db.knowledgeBase.unshift(buildKnowledgeCandidate(incident));
  }
  incident.knowledgeCandidate = true;
}

export function publicIncidentView(incident = {}) {
  const item = normalizeIncident(incident);
  return {
    id: item.id,
    title: item.title,
    summary: item.summary,
    incidentType: item.incidentType,
    priority: item.priority,
    status: item.status,
    claimStatus: item.claimStatus,
    sourceChannel: item.sourceChannel,
    trackingNumber: item.trackingNumber,
    orderNumber: item.orderNumber,
    customerName: item.customerName,
    slaDeadline: item.slaDeadline,
    isOverdue: item.isOverdue,
    legalDeadlineWarning: item.legalDeadlineWarning,
    updatedAt: item.updatedAt,
    createdAt: item.createdAt,
    portalFeedback: item.portalFeedback || null
  };
}
