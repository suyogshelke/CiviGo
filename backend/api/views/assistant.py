import base64
import json
import logging
import os
import re
import urllib.error
import urllib.request
from django.conf import settings
from rest_framework import status
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from api.models import Complaint
from api.serializers import CATEGORY_LABELS
from api.views.analytics import compute_overview_analytics

logger = logging.getLogger(__name__)

VALID_CATEGORIES = list(CATEGORY_LABELS.keys()) + ['ENCROACHMENT']
VALID_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']
PRIORITY_SLA_DAYS = {'LOW': 15, 'MEDIUM': 10, 'HIGH': 5, 'CRITICAL': 2}
OPEN_STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'ASSIGNED', 'IN_PROGRESS']
ALLOWED_IMAGE_TYPES = {'image/jpeg', 'image/png', 'image/webp'}
EXT_TO_MIME = {'.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp'}
MAX_IMAGE_BYTES = 5 * 1024 * 1024

DEFAULT_WARDS = [
    'Ward 1 — Kothrud',
    'Ward 2 — Karve Nagar',
    'Ward 3 — Warje',
    'Ward 4 — Erandwane',
    'Ward 5 — Shivajinagar',
    'Ward 6 — Kondhwa',
    'Ward 7 — Hadapsar',
    'Ward 8 — Aundh',
]

CATEGORY_KEYWORDS = [
    ('WATER_LEAKAGE', [
        'water leak', 'pipe burst', 'burst pipe', 'leaking pipe', 'pipeline', 'water waste',
        'पाणी गळती', 'पाईप फुटला', 'पाणी वाया', 'पानी लीक', 'पाइप फूट', 'pani leak', 'paani leak', 'pipe foot',
    ]),
    ('WATER_SUPPLY', [
        'no water', 'water supply', 'low water', 'water shortage', 'tap dry',
        'पाणी नाही', 'पाणी पुरवठा', 'पाणी येत नाही', 'नल कोरडा', 'पानी नहीं', 'पानी की समस्या', 'pani nahi', 'paani nahi', 'no pani', 'pani band',
    ]),
    ('POTHOLE', [
        'pothole', 'road damage', 'broken road', 'crater', 'asphalt', 'pavement',
        'खड्डा', 'खड्डे', 'रस्ता खराब', 'रस्ता तुटला', 'गड्ढा', 'गड्ढे', 'सड़क खराब', 'टूटी सड़क', 'khadda', 'khadde', 'gaddha', 'rasta kharab', 'sadak',
    ]),
    ('GARBAGE', [
        'garbage', 'trash', 'waste', 'dump', 'litter', 'rubbish', 'dustbin', 'bin overflowing',
        'कचरा', 'घाण', 'डस्टबिन', 'कचऱ्याचा ढीग', 'कूड़ा', 'गंदगी', 'कचरा', 'kachra', 'kachara', 'kooda', 'gandagi', 'safai',
    ]),
    ('DRAINAGE', [
        'drainage', 'sewage', 'sewer', 'waterlogging', 'clogged drain', 'gutter', 'manhole',
        'गटार', 'नाला', 'चेंबर', 'सांडपाणी', 'तुंबले', 'नाली', 'सीवर', 'जलभराव', 'gatar', 'nala', 'naali', 'chamber',
    ]),
    ('STREETLIGHT', [
        'streetlight', 'street light', 'lamp post', 'dark lane', 'bulb out',
        'स्ट्रीट लाईट', 'पथदिवा', 'दिवा बंद', 'दिवे बंद', 'अंधार', 'स्ट्रीट लाइट', 'बत्ती बंद', 'अंधेरा', 'diva band', 'batti band', 'light band', 'andhera',
    ]),
    ('ELECTRICITY', [
        'electricity', 'power cut', 'power outage', 'blackout', 'transformer', 'wire', 'voltage',
        'वीज', 'लाईट गेली', 'विज पुरवठा', 'ट्रान्सफॉर्मर', 'तार तुटली', 'बिजली', 'करंट', 'bijli', 'light gayi', 'veeja', 'khamba',
    ]),
    ('TRAFFIC', [
        'traffic', 'signal', 'red light', 'junction', 'congestion',
        'ट्रॅफिक', 'सिग्नल', 'वाहतूक कोंडी', 'जाम', 'चौक', 'ट्रैफिक', 'सिग्नल बंद', 'traffic jam', 'signal band',
    ]),
    ('ENCROACHMENT', [
        'encroachment', 'illegal stall', 'footpath blocked', 'illegal construction',
        'अतिक्रमण', 'फुटपाथ', 'बेकायदेशीर', 'ठेला', 'अवैध', 'तिक्रमण', 'atikraman', 'thela',
    ]),
    ('STRAY_ANIMALS', [
        'stray dog', 'stray animal', 'dogs', 'cattle', 'menace',
        'भटके कुत्रे', 'कुत्रे', 'जनावरे', 'आवारा कुत्ते', 'कुत्ते', 'गाय', 'kutte', 'kutre', 'awara',
    ]),
    ('NOISE', [
        'noise', 'loudspeaker', 'construction noise', 'sound pollution',
        'ध्वनी प्रदूषण', 'आवाज', 'स्पीकर', 'गोंगाट', 'शोर', 'डीजे', 'dj', 'awaaz', 'shor',
    ]),
]

WARD_KEYWORDS = {
    'kothrud': 'Ward 1 — Kothrud',
    'कोथरूड': 'Ward 1 — Kothrud',
    'कोथरूड': 'Ward 1 — Kothrud',
    'karve': 'Ward 2 — Karve Nagar',
    'कर्वे': 'Ward 2 — Karve Nagar',
    'warje': 'Ward 3 — Warje',
    'वारजे': 'Ward 3 — Warje',
    'erandwane': 'Ward 4 — Erandwane',
    'एरंडवणे': 'Ward 4 — Erandwane',
    'shivajinagar': 'Ward 5 — Shivajinagar',
    'shivaji nagar': 'Ward 5 — Shivajinagar',
    'शिवाजीनगर': 'Ward 5 — Shivajinagar',
    'शिवाजी नगर': 'Ward 5 — Shivajinagar',
    'kondhwa': 'Ward 6 — Kondhwa',
    'कोंढवा': 'Ward 6 — Kondhwa',
    'hadapsar': 'Ward 7 — Hadapsar',
    'हडपसर': 'Ward 7 — Hadapsar',
    'aundh': 'Ward 8 — Aundh',
    'औंध': 'Ward 8 — Aundh',
}

NAV_ROUTES_BY_ROLE = {
    'CITIZEN': {
        'dashboard': '/citizen/dashboard',
        'submit': '/citizen/submit',
        'complaints': '/citizen/complaints',
        'profile': '/citizen/profile',
        'track': '/track',
        'transparency': '/transparency',
    },
    'OFFICER': {
        'dashboard': '/officer/dashboard',
        'complaints': '/officer/complaints',
        'profile': '/officer/profile',
        'track': '/track',
        'transparency': '/transparency',
    },
    'ADMIN': {
        'dashboard': '/admin/dashboard',
        'analytics': '/admin/analytics',
        'complaints': '/admin/complaints',
        'departments': '/admin/departments',
        'officers': '/admin/officers',
        'citizens': '/admin/citizens',
        'reports': '/admin/reports',
        'settings': '/admin/settings',
        'profile': '/admin/profile',
        'track': '/track',
        'transparency': '/transparency',
    },
    'PUBLIC': {
        'home': '/',
        'login': '/login',
        'register': '/register',
        'track': '/track',
        'transparency': '/transparency',
    },
}


def _extract_ticket_id(text):
    """Extract numeric complaint ID from references like CIV-2026-000003, #3, or 'ticket 3'."""
    civ_match = re.search(r'CIV-\d{4}-0*(\d+)', text, re.IGNORECASE)
    if civ_match:
        return int(civ_match.group(1))
    hash_match = re.search(r'(?:#|ticket\s*(?:id|no|number)?\s*[:#]?\s*|complaint\s*(?:id|no|number)?\s*[:#]?\s*)0*(\d+)\b', text, re.IGNORECASE)
    if hash_match:
        return int(hash_match.group(1))
    return None


def _get_user_context(request, client_context):
    """Build lightweight factual context for the assistant from request.user and DB."""
    wards = client_context.get('wards') or DEFAULT_WARDS
    categories = client_context.get('categories') or VALID_CATEGORIES
    priorities = client_context.get('priorities') or VALID_PRIORITIES

    user = getattr(request, 'user', None)
    is_auth = bool(user and user.is_authenticated)
    role = user.role if is_auth else 'PUBLIC'

    open_complaints = []
    if is_auth:
        qs = Complaint.objects.filter(status__in=OPEN_STATUSES).order_by('-created_at')
        if role == 'CITIZEN':
            qs = qs.filter(citizen=user)
        elif role == 'OFFICER':
            qs = qs.filter(assigned_officer=user)
        for c in qs[:5]:
            open_complaints.append({
                'id': c.id,
                'title': c.title,
                'category': c.category,
                'status': c.status,
                'priority': c.priority,
                'ward': c.ward,
                'department': c.department.name if c.department else None,
            })

    return {
        'isAuthenticated': is_auth,
        'role': role,
        'userName': user.full_name if is_auth else None,
        'userWard': user.ward if is_auth else None,
        'userPincode': user.pincode if is_auth else None,
        'currentPath': client_context.get('currentPath', '/'),
        'speechLang': client_context.get('speechLang'),
        'inputSource': client_context.get('inputSource', 'text'),
        'categories': categories,
        'wards': wards,
        'priorities': priorities,
        'openComplaints': open_complaints,
    }


def _lookup_ticket_summary(ticket_id):
    """Fetch a safe, concise ticket summary for tracking queries."""
    if not ticket_id:
        return None
    c = Complaint.objects.select_related('department', 'assigned_officer').filter(pk=ticket_id).first()
    if not c:
        return None
    return {
        'id': c.id,
        'title': c.title,
        'category': c.category,
        'status': c.status,
        'priority': c.priority,
        'ward': c.ward or '',
        'landmark': c.landmark or '',
        'departmentName': c.department.name if c.department else 'Pending routing',
        'assignedOfficerName': c.assigned_officer.full_name if c.assigned_officer else 'Pending assignment',
        'createdAt': c.created_at.isoformat() if c.created_at else None,
    }


def _build_system_instruction(ctx, ticket_info, has_image=False):
    """Create the Gemini system prompt grounded in CiviGo enums and live context."""
    routes = NAV_ROUTES_BY_ROLE.get(ctx['role'], NAV_ROUTES_BY_ROLE['PUBLIC'])
    image_guidance = (
        "\nPhoto analysis rules:\n"
        "- The user attached an image. Inspect the photo carefully to identify the civic problem (pothole, overflowing garbage, water leakage, drainage blockage, broken streetlight, fallen pole/wires, traffic signal fault, illegal encroachment, stray animals, etc.).\n"
        "- If the photo depicts a civic issue, ALWAYS set actionType='FILL_COMPLAINT', generate a concise 10-120 char title, pick the best category from VALID_CATEGORIES, infer severity priority (LOW/MEDIUM/HIGH/CRITICAL), and write a factual >=25 char description combining what is visible in the photo with any user text (ward, landmark, duration).\n"
        "- If the image does NOT show a civic/municipal issue, politely explain what you see and ask for a clearer civic issue photo with actionType='NONE'.\n"
    ) if has_image else ""

    return (
        "You are CiviGo AI, a concise, helpful municipal assistant embedded in a slim sidebar of the CiviGo Smart Civic Issue Resolution web app.\n"
        "Your primary goals:\n"
        "1) Help citizens draft and register civic complaints clearly by extracting structured fields for the complaint form.\n"
        "2) Help any user understand CiviGo workflows, SLA targets (LOW=15d, MEDIUM=10d, HIGH=5d, CRITICAL=2d), public ticket tracking, and navigation.\n\n"
        f"Current user context:\n{json.dumps(ctx, ensure_ascii=False)}\n"
        f"Allowed navigation routes for this role: {json.dumps(routes)}\n"
        f"Referenced ticket lookup (if any): {json.dumps(ticket_info, ensure_ascii=False)}\n\n"
        "Rules:\n"
        "- Keep replies short, friendly, and directly actionable (2-4 sentences).\n"
        "- Multilingual & voice support: Citizens may write or dictate via microphone in Marathi (मराठी), Hindi (हिन्दी), Hinglish/Romanized Marathi, or English. "
        "Understand their issue fluently regardless of script or language.\n"
        "- Whenever actionType='FILL_COMPLAINT', ALWAYS translate and write `title`, `description`, and `landmark` in clear, formal English so municipal field teams can immediately act on the structured complaint form.\n"
        "- Never invent ticket statuses or metrics not present in the context above.\n"
        "- If the user describes a civic problem (pothole, garbage, water leak, power cut, drainage, streetlight, traffic, noise, stray animals, encroachment) "
        "or asks to file/register a complaint, set actionType='FILL_COMPLAINT' and populate as many fields as you can:\n"
        "  * title: clear 10-120 char summary\n"
        "  * category: MUST be one of " + ", ".join(VALID_CATEGORIES) + "\n"
        "  * priority: MUST be one of LOW, MEDIUM, HIGH, CRITICAL\n"
        "  * description: well-written >=25 char description suitable for municipal officers\n"
        "  * ward: exact match from context wards if mentioned (or userWard if available), else empty string\n"
        "  * landmark: nearby landmark if mentioned, else empty string\n"
        "  * pincode: 6-digit Indian PIN if mentioned (or userPincode), else empty string\n"
        "- If the user asks to check a specific ticket ID and Referenced ticket lookup is present, set actionType='SHOW_TICKET' with ticketId.\n"
        "- If the user explicitly asks to open/go to a page, set actionType='NAVIGATE' and path from allowed navigation routes.\n"
        "- Otherwise set actionType='NONE'.\n"
        f"{image_guidance}"
    )


def _call_gemini(message, history, ctx, ticket_info, image_payload=None):
    """Call Google Gemini generateContent REST API with structured JSON output."""
    api_key = getattr(settings, 'GEMINI_API_KEY', '')
    if not api_key:
        return None

    model = getattr(settings, 'GEMINI_MODEL', 'gemini-3.5-flash-lite')
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"

    contents = []
    for item in (history or [])[-8:]:
        role = 'model' if item.get('role') == 'assistant' else 'user'
        text = str(item.get('text', '')).strip()
        if text:
            contents.append({'role': role, 'parts': [{'text': text[:1500]}]})

    user_parts = [{'text': message[:2000]}]
    if image_payload:
        user_parts.append({
            'inlineData': {
                'mimeType': image_payload['mime_type'],
                'data': image_payload['b64'],
            }
        })
    contents.append({'role': 'user', 'parts': user_parts})

    body = {
        'systemInstruction': {
            'parts': [{'text': _build_system_instruction(ctx, ticket_info, has_image=bool(image_payload))}],
        },
        'contents': contents,
        'generationConfig': {
            'temperature': 0.3,
            'maxOutputTokens': 700,
            'responseMimeType': 'application/json',
            'responseSchema': {
                'type': 'OBJECT',
                'properties': {
                    'reply': {'type': 'STRING'},
                    'actionType': {
                        'type': 'STRING',
                        'enum': ['NONE', 'FILL_COMPLAINT', 'NAVIGATE', 'SHOW_TICKET'],
                    },
                    'path': {'type': 'STRING'},
                    'ticketId': {'type': 'INTEGER'},
                    'title': {'type': 'STRING'},
                    'category': {'type': 'STRING'},
                    'priority': {'type': 'STRING'},
                    'description': {'type': 'STRING'},
                    'ward': {'type': 'STRING'},
                    'landmark': {'type': 'STRING'},
                    'pincode': {'type': 'STRING'},
                },
                'required': ['reply', 'actionType'],
            },
        },
    }

    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode('utf-8'),
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    timeout_sec = 28 if image_payload else 18
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        raw = json.loads(resp.read().decode('utf-8'))

    candidates = raw.get('candidates') or []
    if not candidates:
        raise ValueError('Empty Gemini response candidates')
    text_out = candidates[0]['content']['parts'][0]['text']
    parsed = json.loads(text_out)
    return _normalize_gemini_response(parsed, ctx, ticket_info)


def _normalize_gemini_response(parsed, ctx, ticket_info):
    """Validate and shape Gemini output into { reply, action? }."""
    reply = str(parsed.get('reply') or '').strip()
    if not reply:
        reply = 'How can I help you with CiviGo today?'

    action_type = parsed.get('actionType', 'NONE')
    action = None

    if action_type == 'FILL_COMPLAINT':
        category = parsed.get('category', 'OTHER')
        if category not in VALID_CATEGORIES:
            category = 'OTHER'
        priority = parsed.get('priority', 'MEDIUM')
        if priority not in VALID_PRIORITIES:
            priority = 'MEDIUM'
        ward = parsed.get('ward') or ctx.get('userWard') or ''
        if ward not in ctx['wards']:
            ward = ''
        pincode = re.sub(r'\D', '', str(parsed.get('pincode') or ctx.get('userPincode') or ''))[:6]
        action = {
            'type': 'FILL_COMPLAINT',
            'payload': {
                'title': str(parsed.get('title') or '').strip()[:120],
                'category': category,
                'priority': priority,
                'description': str(parsed.get('description') or '').strip()[:2000],
                'ward': ward,
                'landmark': str(parsed.get('landmark') or '').strip()[:150],
                'pincode': pincode,
            },
        }
    elif action_type == 'NAVIGATE':
        allowed = set(NAV_ROUTES_BY_ROLE.get(ctx['role'], NAV_ROUTES_BY_ROLE['PUBLIC']).values())
        path = str(parsed.get('path') or '').strip()
        if path in allowed:
            action = {'type': 'NAVIGATE', 'payload': {'path': path}}
    elif action_type == 'SHOW_TICKET':
        t_id = parsed.get('ticketId') or (ticket_info['id'] if ticket_info else None)
        summary = ticket_info if (ticket_info and ticket_info['id'] == t_id) else _lookup_ticket_summary(t_id)
        if summary:
            action = {'type': 'SHOW_TICKET', 'payload': summary}

    result = {'reply': reply, 'mode': 'gemini'}
    if action:
        result['action'] = action
    return result


def _detect_ward(lower_msg, wards, fallback_ward):
    for kw, ward_name in WARD_KEYWORDS.items():
        if kw in lower_msg and ward_name in wards:
            return ward_name
    ward_num_match = re.search(r'(?:ward|वॉर्ड|प्रभाग|वार्ड)\s*([1-8])', lower_msg)
    if ward_num_match:
        prefix = f"Ward {ward_num_match.group(1)} "
        for w in wards:
            if w.startswith(prefix):
                return w
    return fallback_ward or ''


def _detect_landmark(message):
    match = re.search(r'\b(?:near|opposite|opp\.?|beside|behind|at|outside)\s+([A-Za-z0-9\s,&-]{3,45})', message, re.IGNORECASE)
    if not match:
        return ''
    landmark = re.split(r'[.,;\n]|(?:\s+(?:for|since|in\s+ward|ward|urgency|urgent|priority)\b)', match.group(0), maxsplit=1, flags=re.IGNORECASE)[0]
    return landmark.strip(' .,-')


def _build_draft_from_message(message, ctx):
    lower = message.lower()
    matched_category = None
    for cat, keywords in CATEGORY_KEYWORDS:
        if any(kw in lower for kw in keywords):
            matched_category = cat
            break

    report_intent = any(w in lower for w in [
        'report', 'register', 'complaint', 'file ', 'submit', 'issue', 'broken', 'overflow',
        'leaking', 'not working', 'blocked', 'damage', 'तक्रार', 'शिकायत', 'फुटल', 'तुट', 'बंद',
        'खराब', 'समस्या', 'samasya', 'takrar', 'shikayat',
    ])
    if not matched_category and not report_intent:
        return None

    category = matched_category or 'OTHER'
    priority = 'MEDIUM'
    if any(w in lower for w in [
        'critical', 'emergency', 'burst', 'electrocution', 'spark', 'flooding', 'hazard', 'danger',
        'धोका', 'आणीबाणी', 'खतरा', 'शॉर्ट', 'अत्यंत', 'khatra', 'dhoka', 'bhayankar',
    ]):
        priority = 'CRITICAL'
    elif any(w in lower for w in [
        'urgent', 'high', 'days', 'week', 'school', 'hospital', 'traffic',
        'तातडी', 'तत्काळ', 'लवकर', 'जल्दी', 'दिवसां', 'दिन से', 'tatkal', 'lavkar', 'jaldi',
    ]):
        priority = 'HIGH'
    elif any(w in lower for w in ['minor', 'small', 'low', 'कमी', 'छोटा', 'हल्का']):
        priority = 'LOW'

    ward = _detect_ward(lower, ctx['wards'], ctx.get('userWard'))
    landmark = _detect_landmark(message)
    pin_match = re.search(r'\b([1-9]\d{5})\b', message)
    pincode = pin_match.group(1) if pin_match else (ctx.get('userPincode') or '')

    cat_label = CATEGORY_LABELS.get(category, 'Civic Issue')
    title = f"{cat_label} {landmark}".strip() if landmark else f"{cat_label} reported in {ward or 'local ward'}"
    if len(title) < 10:
        title = f"Civic issue: {cat_label}"
    title = title[:120]

    clean_msg = message.strip()
    has_non_ascii = any(ord(ch) > 127 for ch in clean_msg)
    if has_non_ascii or len(clean_msg) < 25:
        loc_note = f" in {ward}" if ward else ''
        description = (
            f"{cat_label} reported via citizen input{loc_note}. "
            f"Citizen note: \"{clean_msg}\". Requires municipal inspection and timely resolution."
        )
    else:
        description = clean_msg

    return {
        'title': title,
        'category': category,
        'priority': priority,
        'description': description[:2000],
        'ward': ward,
        'landmark': landmark,
        'pincode': pincode,
    }


def _fallback_assistant_reply(message, ctx, ticket_info, image_name=''):
    """Keyword-based fallback engine used when GEMINI_API_KEY is absent or unreachable."""
    lower = message.lower().strip()
    ticket_id = _extract_ticket_id(message)

    # 1. Explicit ticket lookup
    if ticket_id is not None and not image_name:
        if ticket_info:
            return {
                'reply': (
                    f"Ticket #{ticket_info['id']} ({ticket_info['title']}) is currently {ticket_info['status']} "
                    f"with {ticket_info['priority']} priority under {ticket_info['departmentName']}."
                ),
                'mode': 'fallback',
                'action': {'type': 'SHOW_TICKET', 'payload': ticket_info},
            }
        return {
            'reply': f"I could not find a complaint with reference #{ticket_id}. You can verify the reference ID on the Track Issue page.",
            'mode': 'fallback',
            'action': {'type': 'NAVIGATE', 'payload': {'path': '/track'}},
        }

    # 2. Complaint drafting / registration help (including photo uploads)
    draft_input = f"{message} {image_name}".strip()
    draft = _build_draft_from_message(draft_input, ctx)
    if not draft and image_name:
        ward = ctx.get('userWard') or ''
        draft = {
            'title': f"Civic issue reported with photo in {ward or 'local ward'}"[:120],
            'category': 'OTHER',
            'priority': 'MEDIUM',
            'description': (
                f"Citizen attached photo evidence ({image_name}). "
                f"{message if len(message) >= 20 else 'Please inspect the uploaded site photo and verify details.'}"
            )[:2000],
            'ward': ward,
            'landmark': _detect_landmark(message),
            'pincode': ctx.get('userPincode') or '',
        }

    if draft:
        missing = []
        if not draft['ward']:
            missing.append('ward')
        if not draft['landmark']:
            missing.append('nearby landmark')
        missing_hint = f" Please also confirm the {' and '.join(missing)} on the form." if missing else ''
        cat_label = CATEGORY_LABELS.get(draft['category'], draft['category'])
        photo_note = " (with your photo attached)" if image_name else ""
        return {
            'reply': (
                f"I prepared a {cat_label} complaint draft{photo_note} with {draft['priority']} priority "
                f"({PRIORITY_SLA_DAYS[draft['priority']]}-day SLA target).{missing_hint} Click Auto-Fill Complaint Form below to review and submit."
            ),
            'mode': 'fallback',
            'action': {'type': 'FILL_COMPLAINT', 'payload': draft},
        }

    # 3. Navigation requests
    routes = NAV_ROUTES_BY_ROLE.get(ctx['role'], NAV_ROUTES_BY_ROLE['PUBLIC'])
    nav_hints = [
        (['my complaint', 'complaints list', 'all complaint', 'assigned complaint'], routes.get('complaints'), 'your complaints list'),
        (['submit', 'new complaint', 'report page'], routes.get('submit'), 'the complaint submission page'),
        (['transparency', 'scorecard', 'public dashboard', 'ward ranking'], routes.get('transparency'), 'the Public Civic Transparency Portal'),
        (['track', 'status page'], routes.get('track'), 'the public ticket tracker'),
        (['dashboard', 'home'], routes.get('dashboard') or routes.get('home'), 'your dashboard'),
        (['analytics', 'charts', 'stats'], routes.get('analytics'), 'analytics'),
        (['profile', 'account'], routes.get('profile'), 'your profile'),
        (['login', 'sign in'], routes.get('login'), 'sign in'),
        (['register', 'sign up'], routes.get('register'), 'citizen registration'),
    ]
    for triggers, path, label in nav_hints:
        if path and any(t in lower for t in triggers):
            return {
                'reply': f"Sure — click below to open {label}.",
                'mode': 'fallback',
                'action': {'type': 'NAVIGATE', 'payload': {'path': path}},
            }

    # 4. Open complaints summary for authenticated user
    if any(w in lower for w in ['open', 'my status', 'active', 'pending']) and ctx['isAuthenticated']:
        open_items = ctx['openComplaints']
        if not open_items:
            return {
                'reply': "You currently have no open complaints in your queue.",
                'mode': 'fallback',
            }
        top = open_items[0]
        return {
            'reply': f"You have {len(open_items)} open ticket(s) shown in context, starting with #{top['id']} ({top['title']} — {top['status']}).",
            'mode': 'fallback',
        }

    # 5. SLA / photo / general help
    if 'sla' in lower or 'time' in lower or 'priority' in lower:
        return {
            'reply': "CiviGo SLA targets are: Critical (2 days), High (5 days), Medium (10 days), and Low (15 days). Describe your issue and I can suggest the right priority and pre-fill your complaint!",
            'mode': 'fallback',
        }

    if 'photo' in lower or 'image' in lower or 'upload' in lower:
        return {
            'reply': "You can attach up to 4 JPG, PNG, or WebP photos (max 5 MB each) on the Report an Issue form to help field officers verify the site faster.",
            'mode': 'fallback',
        }

    return {
        'reply': (
            "I'm CiviGo AI! Tell me about any civic issue (e.g., 'Water pipe leaking near Kothrud bus depot') and I will categorize and auto-fill a complaint draft for you, "
            "or ask me to track a ticket like '#1'."
        ),
        'mode': 'fallback',
    }


def _parse_json_field(raw_val, default):
    if isinstance(raw_val, str):
        try:
            return json.loads(raw_val)
        except json.JSONDecodeError:
            return default
    return raw_val if raw_val is not None else default


def _extract_image_payload(request):
    """Validate and base64-encode an uploaded image if present."""
    image_file = request.FILES.get('image')
    if not image_file:
        return None, None, None

    content_type = (getattr(image_file, 'content_type', '') or '').lower()
    if content_type not in ALLOWED_IMAGE_TYPES:
        ext = os.path.splitext(image_file.name or '')[1].lower()
        content_type = EXT_TO_MIME.get(ext, '')
    if content_type not in ALLOWED_IMAGE_TYPES:
        return None, None, Response(
            {'message': 'Unsupported image format. Please upload JPG, PNG, or WebP.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    size = getattr(image_file, 'size', 0) or 0
    if size > MAX_IMAGE_BYTES:
        return None, None, Response(
            {'message': 'Image exceeds the 5 MB limit.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    raw_bytes = image_file.read()
    if len(raw_bytes) > MAX_IMAGE_BYTES:
        return None, None, Response(
            {'message': 'Image exceeds the 5 MB limit.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    payload = {
        'mime_type': content_type,
        'b64': base64.b64encode(raw_bytes).decode('ascii'),
    }
    return payload, image_file.name or 'photo.jpg', None


def _build_copilot_payload(copilot_task, user, client_context):
    """Build factual DB payload and permissions check for Officer/Admin copilot tasks."""
    if copilot_task == 'DRAFT_OFFICER_NOTE':
        if not user or not user.is_authenticated or user.role not in ('OFFICER', 'ADMIN'):
            return None, Response({'message': 'Only officers or admins can draft field notes'}, status=status.HTTP_403_FORBIDDEN)
        c_id = client_context.get('complaintId')
        c = Complaint.objects.select_related('department', 'citizen', 'assigned_officer').filter(pk=c_id).first() if c_id else None
        if not c:
            return None, Response({'message': 'Complaint not found'}, status=status.HTTP_404_NOT_FOUND)
        return {
            'task': 'DRAFT_OFFICER_NOTE',
            'complaint': c,
            'targetStatus': str(client_context.get('targetStatus') or '').strip(),
            'context': {
                'id': c.id,
                'title': c.title,
                'description': c.description[:600],
                'category': CATEGORY_LABELS.get(c.category, c.category),
                'status': c.status,
                'targetStatus': str(client_context.get('targetStatus') or ''),
                'priority': c.priority,
                'ward': c.ward or '',
                'landmark': c.landmark or '',
                'department': c.department.name if c.department else 'Municipal Department',
                'upvotes': c.upvotes.count(),
            },
        }, None

    if copilot_task == 'ADMIN_EXECUTIVE_SUMMARY':
        if not user or not user.is_authenticated or user.role != 'ADMIN':
            return None, Response({'message': 'Only administrators can generate executive summaries'}, status=status.HTTP_403_FORBIDDEN)
        overview = compute_overview_analytics()
        return {
            'task': 'ADMIN_EXECUTIVE_SUMMARY',
            'overview': overview,
            'context': {
                'totals': overview['totals'],
                'byStatus': overview['byStatus'],
                'byPriority': overview['byPriority'],
                'byWard': overview['byWard'],
                'byDepartment': overview['byDepartment'],
            },
        }, None

    return None, None


def _call_copilot_gemini(copilot):
    """Call Gemini for specialized Officer note drafting or Admin executive summary."""
    api_key = getattr(settings, 'GEMINI_API_KEY', '')
    if not api_key:
        return None

    model = getattr(settings, 'GEMINI_MODEL', 'gemini-3.5-flash-lite')
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"

    if copilot['task'] == 'DRAFT_OFFICER_NOTE':
        instruction = (
            "You are CiviGo AI helping a municipal field officer write an inspection or resolution remark for a citizen complaint.\n"
            f"Complaint context:\n{json.dumps(copilot['context'], ensure_ascii=False)}\n"
            "Write a clear, polite, professional 2-3 sentence note addressed to the citizen and audit log. "
            "Reference the exact ward/landmark/department from context; do not invent work not implied by status/targetStatus."
        )
        prompt = "Draft a concise inspection or resolution note for this ticket."
    else:
        instruction = (
            "You are CiviGo AI writing an Executive Ward & Department Summary for the Municipal Administrator.\n"
            f"Live analytics (/api/analytics/overview):\n{json.dumps(copilot['context'], ensure_ascii=False)}\n"
            "Provide a crisp 3-5 bullet/sentence executive briefing highlighting: overall ticket volume and resolution rate, "
            "top complaint ward(s), critical open backlog, and department resolution performance bottlenecks. Use only numbers in the JSON above."
        )
        prompt = "Generate an executive ward summary from the current municipal analytics."

    body = {
        'systemInstruction': {'parts': [{'text': instruction}]},
        'contents': [{'role': 'user', 'parts': [{'text': prompt}]}],
        'generationConfig': {
            'temperature': 0.25,
            'maxOutputTokens': 500,
            'responseMimeType': 'application/json',
            'responseSchema': {
                'type': 'OBJECT',
                'properties': {'text': {'type': 'STRING'}},
                'required': ['text'],
            },
        },
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode('utf-8'),
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    with urllib.request.urlopen(req, timeout=18) as resp:
        raw = json.loads(resp.read().decode('utf-8'))
    candidates = raw.get('candidates') or []
    if not candidates:
        raise ValueError('Empty Gemini copilot response')
    parsed = json.loads(candidates[0]['content']['parts'][0]['text'])
    text = str(parsed.get('text') or '').strip()
    if not text:
        raise ValueError('Blank Gemini copilot text')

    if copilot['task'] == 'DRAFT_OFFICER_NOTE':
        return {
            'reply': text,
            'mode': 'gemini',
            'action': {'type': 'INSERT_NOTE', 'payload': {'note': text}},
        }
    return {
        'reply': text,
        'mode': 'gemini',
        'action': {
            'type': 'EXECUTIVE_SUMMARY',
            'payload': {'summary': text, 'totals': copilot['overview']['totals']},
        },
    }


def _fallback_copilot_reply(copilot):
    """Deterministic fallback for Officer note drafting and Admin executive summary."""
    if copilot['task'] == 'DRAFT_OFFICER_NOTE':
        c = copilot['complaint']
        target = copilot['targetStatus'] or c.status
        cat = CATEGORY_LABELS.get(c.category, 'civic issue').lower()
        loc = f"{c.ward}" + (f" ({c.landmark})" if c.landmark else '')
        dept = c.department.name if c.department else 'the municipal field team'

        if target == 'RESOLVED' or c.status == 'RESOLVED':
            note = (
                f"Field remediation for the {cat} complaint at {loc} has been completed and verified on site by {dept}. "
                f"Residents may inspect the resolution and submit feedback."
            )
        elif target == 'IN_PROGRESS' or c.status == 'ASSIGNED':
            note = (
                f"On-site inspection completed at {loc}. {dept} crew has been deployed to carry out repair work "
                f"for this {cat} issue in line with the {c.priority} SLA schedule."
            )
        else:
            note = (
                f"{dept} has reviewed this {cat} report at {loc} and logged an update in the remediation pipeline. "
                f"Further progress will be posted to the timeline."
            )
        return {
            'reply': note,
            'mode': 'fallback',
            'action': {'type': 'INSERT_NOTE', 'payload': {'note': note}},
        }

    overview = copilot['overview']
    totals = overview['totals']
    by_ward = overview.get('byWard') or {}
    by_dept = overview.get('byDepartment') or {}

    top_ward = max(by_ward.items(), key=lambda kv: kv[1])[0] if by_ward else 'N/A'
    top_ward_count = by_ward.get(top_ward, 0)

    dept_rates = [
        (name, round((d['resolved'] / d['total']) * 100) if d['total'] else 0, d['total'], d['resolved'])
        for name, d in by_dept.items()
        if d.get('total', 0) > 0
    ]
    dept_rates.sort(key=lambda x: x[1])
    bottleneck = dept_rates[0] if dept_rates else None
    leader = dept_rates[-1] if dept_rates else None

    lines = [
        f"• Citywide Load: {totals['total']} total complaints ({totals['pending']} open, {totals['resolved']} resolved — {totals['resolutionRate']}% resolution rate, avg {totals['avgResolutionDays']} days).",
        f"• Ward Hotspot: {top_ward} leads volume with {top_ward_count} reported ticket(s); {totals['critical']} critical open ticket(s) require immediate SLA focus.",
    ]
    if bottleneck:
        lines.append(f"• Department Bottleneck: {bottleneck[0]} has the lowest clearance rate at {bottleneck[1]}% ({bottleneck[3]}/{bottleneck[2]} resolved).")
    if leader and leader != bottleneck:
        lines.append(f"• Top Performer: {leader[0]} leads clearance at {leader[1]}% ({leader[3]}/{leader[2]} resolved).")

    summary = "\n".join(lines)
    return {
        'reply': summary,
        'mode': 'fallback',
        'action': {
            'type': 'EXECUTIVE_SUMMARY',
            'payload': {'summary': summary, 'totals': totals},
        },
    }


@api_view(['POST'])
@permission_classes([AllowAny])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def assistant_chat(request):
    """Handle text, photo, or Officer/Admin copilot queries via Gemini with fallback."""
    image_payload, image_name, img_err = _extract_image_payload(request)
    if img_err is not None:
        return img_err

    message = str(request.data.get('message') or '').strip()
    history = _parse_json_field(request.data.get('history'), [])
    client_context = _parse_json_field(request.data.get('context'), {})
    if not isinstance(history, list):
        history = []
    if not isinstance(client_context, dict):
        client_context = {}

    copilot_task = str(client_context.get('copilotTask') or '').strip()
    if copilot_task in ('DRAFT_OFFICER_NOTE', 'ADMIN_EXECUTIVE_SUMMARY'):
        copilot, err_resp = _build_copilot_payload(copilot_task, request.user, client_context)
        if err_resp is not None:
            return err_resp
        try:
            res = _call_copilot_gemini(copilot)
            if res is not None:
                return Response(res)
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError, KeyError, json.JSONDecodeError) as exc:
            logger.warning(f"Gemini copilot call failed, using fallback engine: {exc}")
        return Response(_fallback_copilot_reply(copilot))

    if not message and not image_payload:
        return Response({'message': 'Message or image is required'}, status=status.HTTP_400_BAD_REQUEST)

    effective_message = message or 'Analyze this civic issue photo and draft a complaint for me.'
    ctx = _get_user_context(request, client_context)
    ticket_id = _extract_ticket_id(effective_message)
    ticket_info = _lookup_ticket_summary(ticket_id) if ticket_id is not None else None

    try:
        gemini_result = _call_gemini(
            effective_message,
            history,
            ctx,
            ticket_info,
            image_payload=image_payload,
        )
        if gemini_result is not None:
            return Response(gemini_result)
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError, KeyError, json.JSONDecodeError) as exc:
        logger.warning(f"Gemini assistant call failed, using fallback engine: {exc}")

    return Response(_fallback_assistant_reply(effective_message, ctx, ticket_info, image_name=image_name or ''))

