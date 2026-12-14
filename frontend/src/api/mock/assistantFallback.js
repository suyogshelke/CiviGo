import { CATEGORIES, PRIORITY_META, WARDS, ROLES } from '../../utils/constants';
import { getDb } from './db';

const CATEGORY_KEYWORDS = [
  ['WATER_LEAKAGE', [
    'water leak', 'pipe burst', 'burst pipe', 'leaking pipe', 'pipeline', 'water waste',
    'पाणी गळती', 'पाईप फुटला', 'पाणी वाया', 'पानी लीक', 'पाइप फूट', 'pani leak', 'paani leak', 'pipe foot',
  ]],
  ['WATER_SUPPLY', [
    'no water', 'water supply', 'low water', 'water shortage', 'tap dry',
    'पाणी नाही', 'पाणी पुरवठा', 'पाणी येत नाही', 'पानी नहीं', 'पानी की समस्या', 'pani nahi', 'paani nahi', 'no pani', 'pani band',
  ]],
  ['POTHOLE', [
    'pothole', 'road damage', 'broken road', 'crater', 'asphalt', 'pavement',
    'खड्डा', 'खड्डे', 'रस्ता खराब', 'रस्ता तुटला', 'गड्ढा', 'गड्ढे', 'सड़क खराब', 'khadda', 'khadde', 'gaddha', 'rasta kharab', 'sadak',
  ]],
  ['GARBAGE', [
    'garbage', 'trash', 'waste', 'dump', 'litter', 'rubbish', 'dustbin', 'bin overflowing',
    'कचरा', 'घाण', 'डस्टबिन', 'कचऱ्याचा ढीग', 'कूड़ा', 'गंदगी', 'कचरा', 'kachra', 'kachara', 'kooda', 'gandagi', 'safai',
  ]],
  ['DRAINAGE', [
    'drainage', 'sewage', 'sewer', 'waterlogging', 'clogged drain', 'gutter', 'manhole',
    'गटार', 'नाला', 'चेंबर', 'सांडपाणी', 'तुंबले', 'नाली', 'सीवर', 'gatar', 'nala', 'naali', 'chamber',
  ]],
  ['STREETLIGHT', [
    'streetlight', 'street light', 'lamp post', 'dark lane', 'bulb out',
    'स्ट्रीट लाईट', 'पथदिवा', 'दिवा बंद', 'दिवे बंद', 'अंधार', 'स्ट्रीट लाइट', 'बत्ती बंद', 'अंधेरा', 'diva band', 'batti band', 'light band',
  ]],
  ['ELECTRICITY', [
    'electricity', 'power cut', 'power outage', 'blackout', 'transformer', 'wire', 'voltage',
    'वीज', 'लाईट गेली', 'विज पुरवठा', 'ट्रान्सफॉर्मर', 'बिजली', 'करंट', 'bijli', 'light gayi', 'veeja',
  ]],
  ['TRAFFIC', [
    'traffic', 'signal', 'red light', 'junction', 'congestion',
    'ट्रॅफिक', 'सिग्नल', 'वाहतूक कोंडी', 'जाम', 'ट्रैफिक', 'सिग्नल बंद', 'traffic jam', 'signal band',
  ]],
  ['ENCROACHMENT', [
    'encroachment', 'illegal stall', 'footpath blocked', 'illegal construction',
    'अतिक्रमण', 'फुटपाथ', 'बेकायदेशीर', 'ठेला', 'अवैध', 'atikraman', 'thela',
  ]],
  ['STRAY_ANIMALS', [
    'stray dog', 'stray animal', 'dogs', 'cattle', 'menace',
    'भटके कुत्रे', 'कुत्रे', 'जनावरे', 'आवारा कुत्ते', 'कुत्ते', 'kutte', 'kutre', 'awara',
  ]],
  ['NOISE', [
    'noise', 'loudspeaker', 'construction noise', 'sound pollution',
    'ध्वनी प्रदूषण', 'आवाज', 'स्पीकर', 'शोर', 'डीजे', 'dj', 'awaaz', 'shor',
  ]],
];

const WARD_KEYWORDS = {
  kothrud: 'Ward 1 — Kothrud',
  'कोथरूड': 'Ward 1 — Kothrud',
  karve: 'Ward 2 — Karve Nagar',
  'कर्वे': 'Ward 2 — Karve Nagar',
  warje: 'Ward 3 — Warje',
  'वारजे': 'Ward 3 — Warje',
  erandwane: 'Ward 4 — Erandwane',
  'एरंडवणे': 'Ward 4 — Erandwane',
  shivajinagar: 'Ward 5 — Shivajinagar',
  'shivaji nagar': 'Ward 5 — Shivajinagar',
  'शिवाजीनगर': 'Ward 5 — Shivajinagar',
  'शिवाजी नगर': 'Ward 5 — Shivajinagar',
  kondhwa: 'Ward 6 — Kondhwa',
  'कोंढवा': 'Ward 6 — Kondhwa',
  hadapsar: 'Ward 7 — Hadapsar',
  'हडपसर': 'Ward 7 — Hadapsar',
  aundh: 'Ward 8 — Aundh',
  'औंध': 'Ward 8 — Aundh',
};

const NAV_BY_ROLE = {
  [ROLES.CITIZEN]: {
    dashboard: '/citizen/dashboard',
    submit: '/citizen/submit',
    complaints: '/citizen/complaints',
    profile: '/citizen/profile',
    track: '/track',
    transparency: '/transparency',
  },
  [ROLES.OFFICER]: {
    dashboard: '/officer/dashboard',
    complaints: '/officer/complaints',
    profile: '/officer/profile',
    track: '/track',
    transparency: '/transparency',
  },
  [ROLES.ADMIN]: {
    dashboard: '/admin/dashboard',
    analytics: '/admin/analytics',
    complaints: '/admin/complaints',
    departments: '/admin/departments',
    officers: '/admin/officers',
    citizens: '/admin/citizens',
    reports: '/admin/reports',
    settings: '/admin/settings',
    profile: '/admin/profile',
    track: '/track',
    transparency: '/transparency',
  },
  PUBLIC: {
    home: '/',
    login: '/login',
    register: '/register',
    track: '/track',
    transparency: '/transparency',
  },
};

function extractTicketId(text) {
  const civ = text.match(/CIV-\d{4}-0*(\d+)/i);
  if (civ) return Number(civ[1]);
  const ref = text.match(/(?:#|ticket\s*(?:id|no|number)?\s*[:#]?\s*|complaint\s*(?:id|no|number)?\s*[:#]?\s*)0*(\d+)\b/i);
  return ref ? Number(ref[1]) : null;
}

function detectWard(lower, userWard) {
  for (const [kw, wardName] of Object.entries(WARD_KEYWORDS)) {
    if (lower.includes(kw)) return wardName;
  }
  const numMatch = lower.match(/(?:ward|वॉर्ड|प्रभाग|वार्ड)\s*([1-8])/);
  if (numMatch) {
    const prefix = `Ward ${numMatch[1]} `;
    const found = WARDS.find((w) => w.startsWith(prefix));
    if (found) return found;
  }
  return userWard || '';
}

function detectLandmark(message) {
  const match = message.match(/\b(?:near|opposite|opp\.?|beside|behind|at|outside)\s+([A-Za-z0-9\s,&-]{3,45})/i);
  if (!match) return '';
  return match[0]
    .split(/[.,;\n]|\s+(?:for|since|in\s+ward|ward|urgency|urgent|priority)\b/i)[0]
    .trim()
    .replace(/[.,-]+$/, '');
}

function buildDraft(message, context) {
  const lower = message.toLowerCase();
  let matchedCategory = null;
  for (const [cat, keywords] of CATEGORY_KEYWORDS) {
    if (keywords.some((kw) => lower.includes(kw))) {
      matchedCategory = cat;
      break;
    }
  }

  const reportIntent = [
    'report', 'register', 'complaint', 'file ', 'submit', 'issue', 'broken', 'overflow',
    'leaking', 'not working', 'blocked', 'damage', 'तक्रार', 'शिकायत', 'फुटल', 'तुट', 'बंद',
    'खराब', 'समस्या', 'samasya', 'takrar', 'shikayat',
  ].some((w) => lower.includes(w));

  if (!matchedCategory && !reportIntent) return null;

  const category = matchedCategory || 'OTHER';
  let priority = 'MEDIUM';
  if ([
    'critical', 'emergency', 'burst', 'electrocution', 'spark', 'flooding', 'hazard', 'danger',
    'धोका', 'आणीबाणी', 'खतरा', 'शॉर्ट', 'अत्यंत', 'khatra', 'dhoka', 'bhayankar',
  ].some((w) => lower.includes(w))) {
    priority = 'CRITICAL';
  } else if ([
    'urgent', 'high', 'days', 'week', 'school', 'hospital', 'traffic',
    'तातडी', 'तत्काळ', 'लवकर', 'जल्दी', 'दिवसां', 'दिन से', 'tatkal', 'lavkar', 'jaldi',
  ].some((w) => lower.includes(w))) {
    priority = 'HIGH';
  } else if (['minor', 'small', 'low', 'कमी', 'छोटा', 'हल्का'].some((w) => lower.includes(w))) {
    priority = 'LOW';
  }

  const ward = detectWard(lower, context?.userWard);
  const landmark = detectLandmark(message);
  const pinMatch = message.match(/\b([1-9]\d{5})\b/);
  const pincode = pinMatch ? pinMatch[1] : (context?.userPincode || '');

  const label = CATEGORIES[category]?.label || 'Civic Issue';
  let title = landmark ? `${label} ${landmark}` : `${label} reported in ${ward || 'local ward'}`;
  if (title.length < 10) title = `Civic issue: ${label}`;
  title = title.slice(0, 120);

  const trimmed = message.trim();
  const hasNonAscii = Array.from(trimmed).some((ch) => ch.charCodeAt(0) > 127);
  const description = !hasNonAscii && trimmed.length >= 25
    ? trimmed.slice(0, 2000)
    : `${label} reported via citizen input${ward ? ` in ${ward}` : ''}. Citizen note: "${trimmed}". Requires municipal inspection and timely resolution.`.slice(0, 2000);

  return { title, category, priority, description, ward, landmark, pincode };
}

function buildCopilotFallback(context) {
  if (context.copilotTask === 'DRAFT_OFFICER_NOTE') {
    const db = getDb();
    const c = db.complaints.find((x) => x.id === Number(context.complaintId));
    const cat = CATEGORIES[c?.category || context.category]?.label?.toLowerCase() || 'civic issue';
    const ward = c?.wardName || context.ward || 'the reported ward';
    const landmark = c?.landmark || context.landmark || '';
    const loc = landmark ? `${ward} (${landmark})` : ward;
    const dept = (c && db.departments.find((d) => d.id === c.departmentId)?.name) || context.departmentName || 'the municipal field team';
    const target = context.targetStatus || c?.status;
    const priority = c?.priority || context.priority || 'MEDIUM';

    let note;
    if (target === 'RESOLVED') {
      note = `Field remediation for the ${cat} complaint at ${loc} has been completed and verified on site by ${dept}. Residents may review the outcome and submit feedback.`;
    } else if (target === 'IN_PROGRESS') {
      note = `On-site inspection completed at ${loc}. ${dept} crew has been deployed to resolve this ${cat} issue within the ${priority} SLA schedule.`;
    } else {
      note = `${dept} reviewed this ${cat} report at ${loc} and logged an update in the remediation pipeline.`;
    }
    return { reply: note, mode: 'fallback', action: { type: 'INSERT_NOTE', payload: { note } } };
  }

  if (context.copilotTask === 'ADMIN_EXECUTIVE_SUMMARY') {
    const ov = context.overview || {};
    const t = ov.totals || { total: 0, pending: 0, resolved: 0, resolutionRate: 0, avgResolutionDays: '0.0', critical: 0 };
    const byWard = ov.byWard || {};
    const byDept = ov.byDepartment || {};
    const wardsSorted = Object.entries(byWard).sort((a, b) => b[1] - a[1]);
    const topWard = wardsSorted[0];
    const deptRates = Object.entries(byDept)
      .filter(([, d]) => d.total > 0)
      .map(([name, d]) => ({ name, rate: Math.round((d.resolved / d.total) * 100), total: d.total, resolved: d.resolved }))
      .sort((a, b) => a.rate - b.rate);

    const lines = [
      `• Citywide Load: ${t.total} total complaints (${t.pending} open, ${t.resolved} resolved — ${t.resolutionRate}% resolution rate, avg ${t.avgResolutionDays} days).`,
      `• Ward Hotspot: ${topWard ? `${topWard[0]} (${topWard[1]} tickets)` : 'N/A'}; ${t.critical} critical open ticket(s) require priority SLA focus.`,
    ];
    if (deptRates.length > 0) {
      const low = deptRates[0];
      lines.push(`• Department Bottleneck: ${low.name} has the lowest clearance at ${low.rate}% (${low.resolved}/${low.total} resolved).`);
    }
    if (deptRates.length > 1) {
      const high = deptRates[deptRates.length - 1];
      lines.push(`• Top Performer: ${high.name} leads clearance at ${high.rate}% (${high.resolved}/${high.total} resolved).`);
    }
    const summary = lines.join('\n');
    return { reply: summary, mode: 'fallback', action: { type: 'EXECUTIVE_SUMMARY', payload: { summary, totals: t } } };
  }
  return null;
}

/**
 * Deterministic keyword-based assistant used in offline mock mode or when
 * the live API / LLM key is unavailable.
 */
export function runAssistantFallback(message, context = {}, { lookupMockDb = false, imageName = '' } = {}) {
  if (context.copilotTask) {
    const copilotRes = buildCopilotFallback(context);
    if (copilotRes) return copilotRes;
  }

  const clean = String(message || '').trim();
  const lower = clean.toLowerCase();
  const role = context.role || 'PUBLIC';
  const routes = NAV_BY_ROLE[role] || NAV_BY_ROLE.PUBLIC;

  const ticketId = extractTicketId(clean);
  if (ticketId && !imageName) {
    if (lookupMockDb) {
      const found = getDb().complaints.find((c) => c.id === ticketId);
      if (found) {
        return {
          reply: `Ticket #${found.id} (${found.title}) is currently ${found.status} with ${found.priority} priority under ${found.departmentName || 'Pending routing'}.`,
          mode: 'fallback',
          action: {
            type: 'SHOW_TICKET',
            payload: {
              id: found.id,
              title: found.title,
              category: found.category,
              status: found.status,
              priority: found.priority,
              ward: found.wardName || '',
              departmentName: found.departmentName || 'Pending routing',
              createdAt: found.createdAt,
            },
          },
        };
      }
    }
    return {
      reply: `You can inspect ticket #${ticketId} directly on the Track Issue page.`,
      mode: 'fallback',
      action: { type: 'NAVIGATE', payload: { path: '/track' } },
    };
  }

  const draftInput = `${clean} ${imageName}`.trim();
  let draft = buildDraft(draftInput, context);
  if (!draft && imageName) {
    const ward = context?.userWard || '';
    draft = {
      title: `Civic issue reported with photo in ${ward || 'local ward'}`.slice(0, 120),
      category: 'OTHER',
      priority: 'MEDIUM',
      description: `Citizen attached photo evidence (${imageName}). ${clean.length >= 20 ? clean : 'Please inspect the uploaded site photo and verify details.'}`.slice(0, 2000),
      ward,
      landmark: detectLandmark(clean),
      pincode: context?.userPincode || '',
    };
  }

  if (draft) {
    const missing = [];
    if (!draft.ward) missing.push('ward');
    if (!draft.landmark) missing.push('nearby landmark');
    const missingHint = missing.length ? ` Please verify the ${missing.join(' and ')} on the form.` : '';
    const catLabel = CATEGORIES[draft.category]?.label || draft.category;
    const slaDays = PRIORITY_META[draft.priority]?.slaDays || 10;
    const photoNote = imageName ? ' (with your photo attached)' : '';

    return {
      reply: `I prepared a ${catLabel} complaint draft${photoNote} with ${draft.priority} priority (${slaDays}-day SLA target).${missingHint} Click Auto-Fill Complaint Form below to review and submit.`,
      mode: 'fallback',
      action: { type: 'FILL_COMPLAINT', payload: draft },
    };
  }

  const navHints = [
    [['my complaint', 'complaints list', 'all complaint', 'assigned complaint'], routes.complaints, 'your complaints list'],
    [['submit', 'new complaint', 'report page'], routes.submit, 'the complaint submission page'],
    [['transparency', 'scorecard', 'public dashboard', 'ward ranking'], routes.transparency, 'the Public Civic Transparency Portal'],
    [['track', 'status page'], routes.track, 'the public ticket tracker'],
    [['dashboard', 'home'], routes.dashboard || routes.home, 'your dashboard'],
    [['analytics', 'charts', 'stats'], routes.analytics, 'analytics'],
    [['profile', 'account'], routes.profile, 'your profile'],
    [['login', 'sign in'], routes.login, 'sign in'],
    [['register', 'sign up'], routes.register, 'citizen registration'],
  ];
  for (const [triggers, path, label] of navHints) {
    if (path && triggers.some((t) => lower.includes(t))) {
      return {
        reply: `Sure — click below to open ${label}.`,
        mode: 'fallback',
        action: { type: 'NAVIGATE', payload: { path } },
      };
    }
  }

  if (lower.includes('sla') || lower.includes('time') || lower.includes('priority')) {
    return {
      reply: 'CiviGo SLA targets are: Critical (2 days), High (5 days), Medium (10 days), and Low (15 days). Describe your issue and I can suggest the right priority and pre-fill your complaint!',
      mode: 'fallback',
    };
  }

  if (lower.includes('photo') || lower.includes('image') || lower.includes('upload')) {
    return {
      reply: 'You can attach up to 4 JPG, PNG, or WebP photos (max 5 MB each) on the Report an Issue form to help officers verify the site faster.',
      mode: 'fallback',
    };
  }

  return {
    reply: "I'm CiviGo AI! Describe any civic issue (e.g., 'Pothole near Kothrud bus depot') and I will categorize and auto-fill a complaint draft for you, or ask me to track a ticket like '#1'.",
    mode: 'fallback',
  };
}

