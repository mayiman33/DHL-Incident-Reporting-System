function detectLanguage(text = '') {
  if (/[\u4e00-\u9fff]/.test(text)) return 'zh';
  const lowered = String(text).toLowerCase();
  if (/(saya|bungkusan|penghantaran|pelanggan|hilang|rosak|alamat|sila|terima kasih)/.test(lowered)) return 'ms';
  return 'en';
}

function normalizeWhitespace(text = '') {
  return String(text).replace(/\s+/g, ' ').trim();
}

function cleanSourceText(text = '') {
  return String(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => {
      const alpha = (line.match(/[A-Za-z\u4e00-\u9fff]/g) || []).length;
      const useful = /(tracking|order|awb|waybill|customer|contact|address|phone|delay|lost|damaged|delivered|claim|email|telegram|whatsapp|运单|订单|客户|地址|签收|破损|理赔)/i.test(line);
      const noisy = /[^A-Za-z\u4e00-\u9fff\d\s@:/#,+().-]{6,}/.test(line);
      return useful || (!noisy && alpha >= 2) || (alpha === 0 && /\d{6,}/.test(line));
    })
    .filter((line, index, arr) => arr.findIndex((item) => item.toLowerCase() === line.toLowerCase()) === index)
    .join('\n');
}

function inferType(text) {
  const value = text.toLowerCase();
  if (/(late|delay|stuck|no update|missing update|没有更新|未更新|lambat|tertangguh)/.test(value)) return 'Delay';
  if (/(lost|missing parcel|parcel missing|hilang|遗失|失踪)/.test(value)) return 'Lost';
  if (/(damage|broken|wet|torn|损坏|破损|rosak|dent)/.test(value)) return 'Damaged';
  if (/(address|wrong address|postcode|alamat|地址)/.test(value)) return 'Address Issue';
  return 'Other';
}

function inferPriority(text) {
  const value = text.toLowerCase();
  if (/(critical|urgent|vip|lost|hilang|遗失|legal|complaint to regulator|missing parcel)/.test(value)) return 'Critical';
  if (/(damage|complaint|delay|stuck|3 days|three days|rosak|投诉)/.test(value)) return 'High';
  if (/(question|asking|bertanya|询问|follow up)/.test(value)) return 'Low';
  return 'Medium';
}

function inferDepartment(text) {
  const value = text.toLowerCase();
  if (/(damage|warehouse|sorting|hub|rosak|仓库)/.test(value)) return 'Operations';
  if (/(address|alamat|地址|customer)/.test(value)) return 'Customer Service';
  if (/(customs|clearance|duty)/.test(value)) return 'Clearance';
  return 'Last Mile';
}

function extractField(text = '', pattern) {
  const match = String(text).match(pattern);
  return match ? String(match[1] || '').trim() : '';
}

function extractLabeledLine(text = '', patterns = []) {
  const lines = String(text).split(/\r?\n+/).map((line) => line.trim()).filter(Boolean);
  for (const line of lines) {
    for (const pattern of patterns) {
      const match = line.match(pattern);
      if (match?.[1]) return String(match[1]).trim();
    }
  }
  return '';
}

function extractOrderNumber(text = '') {
  return extractLabeledLine(text, [
    /^(?:order number|order no\.?|order|订单号)\s*[:#-]?\s*([A-Z0-9-]{4,})$/i
  ]) || extractField(text, /(?:order number|order no\.?|order|订单号)\s*[:#-]?\s*([A-Z0-9-]{4,})/i);
}

function extractTrackingNumber(text = '') {
  return extractLabeledLine(text, [
    /^(?:tracking number|tracking|waybill|awb|运单号)\s*[:#-]?\s*([A-Z0-9-]{6,})$/i
  ]) || extractField(text, /(?:tracking number|tracking|waybill|awb|运单号)\s*[:#-]?\s*([A-Z0-9-]{6,})/i);
}

function extractCustomerName(text = '') {
  return extractLabeledLine(text, [
    /^(?:customer name|customer|name|客户姓名)\s*[:#-]?\s*([A-Za-z .'-]{2,40})$/i
  ]) || extractField(text, /(?:customer name|customer|name|客户姓名)\s*[:#-]?\s*([A-Za-z .'-]{2,40})/i);
}

function extractCustomerContact(text = '') {
  return extractLabeledLine(text, [
    /^(?:contact|phone|mobile|tel|whatsapp|联系方式)\s*[:#-]?\s*(.+)$/i
  ]) || extractField(text, /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i) || extractField(text, /((?:\+?\d[\d -]{7,}))/i);
}

function detectSourceChannel(text = '') {
  const value = String(text).toLowerCase();
  if (/(telegram)/.test(value)) return 'Telegram';
  if (/(whatsapp)/.test(value)) return 'WhatsApp';
  if (/(phone|called|call note|station call)/.test(value)) return 'Phone';
  if (/(rpa|robot|bot import|automation)/.test(value)) return 'RPA Import';
  if (/(email|subject:|from:|sent:)/.test(value)) return 'Email';
  return 'Manual Upload';
}

function extractAddressFragment(text = '') {
  const match = String(text).match(/(?:address|delivery address|alamat|地址)\s*[:#-]?\s*([^\n.]{10,120})/i);
  return match ? String(match[1]).trim() : '';
}

function inferSentiment(text = '') {
  const value = String(text).toLowerCase();
  if (/(angry|frustrated|complaint|赔偿|投诉|furious|terrible|refund now)/.test(value)) return 'negative';
  if (/(thanks|thank you|resolved|感谢|terima kasih)/.test(value)) return 'positive';
  return 'neutral';
}

function inferPriorityHint(text = '') {
  const base = inferPriority(text);
  return base;
}


function summarizeIncidentTitle(text = '', type = 'Other', language = 'en') {
  const value = String(text || '').toLowerCase();
  const isZh = language === 'zh' || /[\u4e00-\u9fff]/.test(text);
  const isMs = language === 'ms';
  if (type === 'Damaged') {
    if (/(outer|outside|external|packaging|box|carton|外包|外箱|包装)/i.test(text)) return isZh ? '外包装破损' : isMs ? 'Pembungkusan rosak' : 'Damaged outer packaging';
    return isZh ? '包裹破损' : isMs ? 'Bungkusan rosak' : 'Damaged parcel';
  }
  if (type === 'Lost') return isZh ? '包裹丢失' : isMs ? 'Bungkusan hilang' : 'Lost parcel';
  if (type === 'Delay') return isZh ? '派送延误' : isMs ? 'Penghantaran tertangguh' : 'Delivery delay';
  if (type === 'Address Issue') return isZh ? '地址异常' : isMs ? 'Isu alamat penghantaran' : 'Delivery address issue';
  if (/(not found|didn't find|cannot find|找不到|未找到|tidak jumpa)/i.test(text)) return isZh ? '包裹未找到' : isMs ? 'Bungkusan tidak dijumpai' : 'Parcel not found';
  if (/(claim|compensation|赔偿|理赔|pampasan)/i.test(text)) return isZh ? '理赔申请' : isMs ? 'Permintaan pampasan' : 'Claim request';
  return isZh ? '客户事件待处理' : isMs ? 'Insiden pelanggan perlu disemak' : 'Customer incident review';
}

function buildHelpfulSteps(language, type, priority) {
  const base = {
    en: [
      'Check the latest tracking scan and confirm where the parcel was last seen.',
      'Contact the responsible hub or team and request a clear action update.',
      'Reply to the customer with the next step and expected follow-up time.'
    ],
    zh: [
      '先检查最新物流扫描记录，确认包裹最后出现的位置。',
      '联系负责网点或处理团队，要求给出明确的处理进展。',
      '回复客户下一步安排，并告知预计更新时间。'
    ],
    ms: [
      'Semak imbasan penjejakan terkini dan sahkan lokasi terakhir bungkusan.',
      'Hubungi hub atau pasukan yang bertanggungjawab untuk mendapatkan tindakan yang jelas.',
      'Balas kepada pelanggan dengan langkah seterusnya dan jangka masa kemas kini.'
    ]
  };

  const steps = [...(base[language] || base.en)];
  if (type === 'Damaged') {
    steps[0] = language === 'zh'
      ? '先检查照片或现场记录，确认包裹损坏程度。'
      : language === 'ms'
        ? 'Semak foto atau rekod lapangan untuk mengesahkan tahap kerosakan.'
        : 'Review the photos or handling notes to confirm the damage level.';
  }
  if (type === 'Lost') {
    steps[0] = language === 'zh'
      ? '先核对最后一次扫描，并向责任网点发起包裹追踪。'
      : language === 'ms'
        ? 'Semak imbasan terakhir dan buka permintaan jejak untuk bungkusan yang hilang.'
        : 'Confirm the last scan and open an urgent trace request for the missing parcel.';
  }
  if (priority === 'Critical') {
    steps.push(language === 'zh'
      ? '如果存在遗失或投诉升级风险，立即升级给主管。'
      : language === 'ms'
        ? 'Jika terdapat risiko kehilangan atau aduan serius, eskalasi segera kepada penyelia.'
        : 'Escalate to a supervisor immediately if there is a loss risk or severe complaint.');
  }
  return steps;
}

function heuristicAiDraft(text) {
  const raw = cleanSourceText(String(text || ''));
  const cleaned = normalizeWhitespace(raw);
  const language = detectLanguage(cleaned);
  const firstSentence = cleaned.split(/[.!?。！？]/).find(Boolean) || (language === 'zh' ? '需要处理新的客户事件' : language === 'ms' ? 'Insiden pelanggan baharu memerlukan semakan' : 'New customer incident requires review');
  const tags = [...new Set((cleaned.match(/[\p{L}]{2,}/gu) || []).map((w) => w.toLowerCase()).filter((w) => w.length > 2).slice(0, 8))];
  const incidentType = inferType(cleaned);
  const priority = inferPriority(cleaned);
  const department = inferDepartment(cleaned);
  const sourceLanguage = language;
  const sourceChannel = detectSourceChannel(raw || cleaned);

  return {
    title: summarizeIncidentTitle(cleaned, incidentType, language),
    summary: cleaned.slice(0, 260) || (language === 'zh' ? '系统暂时无法生成摘要。' : language === 'ms' ? 'Sistem belum dapat menjana ringkasan.' : 'System could not generate a summary.'),
    description: cleaned.slice(0, 1200),
    incidentType,
    priority,
    department,
    tags,
    steps: buildHelpfulSteps(language, incidentType, priority),
    language,
    sourceLanguage,
    orderNumber: extractOrderNumber(raw) || extractOrderNumber(cleaned),
    trackingNumber: extractTrackingNumber(raw) || extractTrackingNumber(cleaned),
    customerName: extractCustomerName(raw) || extractCustomerName(cleaned),
    customerContact: extractCustomerContact(raw) || extractCustomerContact(cleaned),
    sourceChannel,
    addressFragment: extractAddressFragment(raw) || extractAddressFragment(cleaned),
    customerSentiment: inferSentiment(cleaned),
    priorityHint: inferPriorityHint(cleaned),
    conflictWarnings: []
  };
}

async function openRouterJson(prompt) {
  const key = process.env.OPENROUTER_API_KEY;
  const model = process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini';
  if (!key) return null;

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      response_format: { type: 'json_object' }
    })
  });

  if (!response.ok) return null;
  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) return null;
  return JSON.parse(content);
}

export async function generateIncidentDraft(text, publishedIncidents = []) {
  const prompt = `You are helping a logistics customer support team. Return valid JSON only with keys: title, summary, description, incidentType, priority, department, tags, steps, language, sourceLanguage, orderNumber, trackingNumber, customerName, customerContact, sourceChannel, addressFragment, customerSentiment, priorityHint, conflictWarnings. The title must be a short incident-summary phrase such as Damaged parcel, Lost parcel, Delivery delay, 包裹破损, 包裹丢失; never copy the first extracted sentence or raw OCR text as the title. Use incidentType from: Delay, Lost, Damaged, Address Issue, Other. Use sourceChannel from: Email, Telegram, Phone, WhatsApp, Manual Upload, RPA Import. Text:\n${String(text).slice(0, 6000)}`;
  const ai = (await openRouterJson(prompt)) || heuristicAiDraft(text);
  const normalized = {
    ...heuristicAiDraft(text),
    ...ai,
    incidentType: ['Delay', 'Lost', 'Damaged', 'Address Issue', 'Other'].includes(ai?.incidentType) ? ai.incidentType : heuristicAiDraft(text).incidentType,
    sourceChannel: ['Email', 'Telegram', 'Phone', 'WhatsApp', 'Manual Upload', 'RPA Import'].includes(ai?.sourceChannel) ? ai.sourceChannel : heuristicAiDraft(text).sourceChannel
  };
  normalized.title = summarizeIncidentTitle(text, normalized.incidentType, normalized.language || normalized.sourceLanguage || detectLanguage(text));
  const conflicts = (publishedIncidents || [])
    .filter((item) => item.status === 'published')
    .filter((item) => item.incidentType === normalized.incidentType || String(item.title || '').toLowerCase().includes(String(normalized.incidentType || '').toLowerCase().split(' ')[0]))
    .slice(0, 3)
    .map((item) => `Possible overlap with existing published guidance: ${item.title}`);

  return {
    ...normalized,
    conflictWarnings: [...(normalized.conflictWarnings || []), ...conflicts]
  };
}

export async function translateIncidentText(text, targetLanguage = 'zh') {
  const sourceLanguage = detectLanguage(text);
  if (!text?.trim()) {
    return { translatedText: '', sourceLanguage, targetLanguage };
  }

  const mappedTarget = ['en', 'zh', 'ms'].includes(targetLanguage) ? targetLanguage : 'zh';
  if (sourceLanguage === mappedTarget) {
    return { translatedText: text, sourceLanguage, targetLanguage: mappedTarget };
  }

  const aiResult = await openRouterJson(`Translate the following customer support text into ${mappedTarget}. Return valid JSON only with keys: translatedText, sourceLanguage, targetLanguage. Preserve parcel codes, email addresses, URLs, times, and names exactly. Text:\n${String(text).slice(0, 6000)}`);
  if (aiResult?.translatedText) {
    return {
      translatedText: aiResult.translatedText,
      sourceLanguage: aiResult.sourceLanguage || sourceLanguage,
      targetLanguage: aiResult.targetLanguage || mappedTarget
    };
  }

  const fallbackNote = mappedTarget === 'zh'
    ? '（未配置在线翻译服务，当前显示原文）\n'
    : mappedTarget === 'ms'
      ? '(Perkhidmatan terjemahan belum dikonfigurasi, teks asal dipaparkan)\n'
      : '(Online translation service is not configured, showing original text)\n';

  return {
    translatedText: `${fallbackNote}${text}`,
    sourceLanguage,
    targetLanguage: mappedTarget
  };
}

export { detectLanguage };
