import html
import logging
from django.conf import settings
from django.core.mail import send_mail
from django.utils import timezone

from api.models import Complaint, SystemSetting, User

logger = logging.getLogger(__name__)

OPEN_STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'ASSIGNED', 'IN_PROGRESS']
PRIORITY_SLA_DAYS = {'LOW': 15, 'MEDIUM': 10, 'HIGH': 5, 'CRITICAL': 2}
FRONTEND_ORIGIN = 'https://civigo.web.app'


def _format_ticket(complaint):
    year = complaint.created_at.year if complaint.created_at else timezone.now().year
    return f"CIV-{year}-{str(complaint.id).zfill(6)}"


def _wrap_html(title, intro, details_rows, cta_url, cta_label):
    rows_html = ''.join(
        f"<tr><td style='padding:6px 10px;color:#64748b;font-size:13px;'>{html.escape(k)}</td>"
        f"<td style='padding:6px 10px;color:#0f172a;font-weight:600;font-size:13px;'>{html.escape(str(v))}</td></tr>"
        for k, v in details_rows if v not in (None, '')
    )
    return (
        "<div style='font-family:Inter,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#f8fafc;border-radius:12px;'>"
        "<div style='background:#0b1120;color:#ffffff;padding:16px 20px;border-radius:10px 10px 0 0;'>"
        "<strong style='color:#38bdf8;font-size:16px;'>CiviGo</strong> "
        "<span style='color:#94a3b8;font-size:12px;'>· Smart Civic Operations</span>"
        "</div>"
        "<div style='background:#ffffff;padding:20px;border:1px solid #e2e8f0;border-top:0;border-radius:0 0 10px 10px;'>"
        f"<h2 style='margin:0 0 8px;color:#0f172a;font-size:18px;'>{html.escape(title)}</h2>"
        f"<p style='margin:0 0 16px;color:#334155;font-size:14px;line-height:1.5;'>{html.escape(intro)}</p>"
        f"<table style='width:100%;border-collapse:collapse;background:#f8fafc;border-radius:8px;margin-bottom:16px;'>{rows_html}</table>"
        f"<a href='{html.escape(cta_url)}' style='display:inline-block;padding:10px 18px;background:#0284c7;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:13px;'>"
        f"{html.escape(cta_label)}</a>"
        "</div></div>"
    )


def _send_civigo_mail(subject, text_body, html_body, recipients):
    """Send transactional email safely without breaking API responses on SMTP errors."""
    clean_recipients = sorted({r.strip() for r in (recipients or []) if r and '@' in r})
    if not clean_recipients:
        return False
    try:
        send_mail(
            subject=subject,
            message=text_body,
            from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@civigo.local'),
            recipient_list=clean_recipients,
            fail_silently=False,
            html_message=html_body,
        )
        return True
    except Exception as exc:  # pragma: no cover - SMTP transport guard
        logger.warning(f"Failed sending CiviGo email '{subject}': {exc}")
        return False


def send_resolution_email(complaint, resolution_note=''):
    """Notify the reporting citizen via email when their civic ticket is marked RESOLVED."""
    citizen = getattr(complaint, 'citizen', None)
    if not citizen or not citizen.email:
        return False

    ticket_ref = _format_ticket(complaint)
    dept_name = complaint.department.name if complaint.department else 'Municipal Operations'
    note = (resolution_note or '').strip() or 'Remediation work has been completed.'
    url = f"{FRONTEND_ORIGIN}/citizen/complaints/{complaint.id}"

    subject = f"[CiviGo] {ticket_ref} Resolved: {complaint.title}"
    text_body = (
        f"Hello {citizen.full_name},\n\n"
        f"Your civic complaint {ticket_ref} ({complaint.title}) has been marked RESOLVED by {dept_name}.\n\n"
        f"Resolution Note: {note}\n"
        f"Ward: {complaint.ward or 'N/A'}\n\n"
        f"Review photos or submit feedback / reopen if needed:\n{url}\n"
    )
    html_body = _wrap_html(
        f"Ticket {ticket_ref} Resolved",
        f"Hello {citizen.full_name}, the municipal team has completed remediation for your reported issue.",
        [
            ('Reference', ticket_ref),
            ('Title', complaint.title),
            ('Department', dept_name),
            ('Ward', complaint.ward or 'N/A'),
            ('Resolution Note', note),
        ],
        url,
        'Review Fix & Rate Resolution',
    )
    return _send_civigo_mail(subject, text_body, html_body, [citizen.email])


def count_pending_sla_breaches():
    """Return list of (complaint, overdue_days, sla_days) for open SLA-breached tickets."""
    now = timezone.now()
    open_qs = (
        Complaint.objects.filter(status__in=OPEN_STATUSES)
        .select_related('assigned_officer', 'department')
        .order_by('created_at')
    )
    breached = []
    for c in open_qs:
        sla_days = PRIORITY_SLA_DAYS.get(c.priority, 10)
        elapsed_days = max(0.0, (now - c.created_at).total_seconds() / 86400) if c.created_at else 0.0
        if elapsed_days > sla_days:
            overdue_days = max(1, int(elapsed_days - sla_days))
            breached.append((c, overdue_days, sla_days))
    return breached


def dispatch_sla_breach_emails(force=False):
    """Send deduplicated SLA breach alert emails to assigned officers and active admins."""
    breached = count_pending_sla_breaches()
    admin_emails = list(
        User.objects.filter(role='ADMIN', is_active=True).values_list('email', flat=True)
    )
    emails_sent = 0
    skipped = 0
    notified_ticket_ids = []

    for c, overdue_days, sla_days in breached:
        setting_key = f"sla_email_alert:{c.id}"
        existing = SystemSetting.objects.filter(key=setting_key).first()
        if existing and not force:
            skipped += 1
            continue

        recipients = list(admin_emails)
        if c.assigned_officer and c.assigned_officer.email:
            recipients.append(c.assigned_officer.email)

        ticket_ref = _format_ticket(c)
        dept_name = c.department.name if c.department else 'Unassigned Dept'
        officer_name = c.assigned_officer.full_name if c.assigned_officer else 'Unassigned'
        url = f"{FRONTEND_ORIGIN}/admin/complaints/{c.id}"

        subject = f"[CiviGo SLA BREACH] {ticket_ref} ({c.priority}) overdue by {overdue_days}d"
        text_body = (
            f"SLA Breach Alert for {ticket_ref}\n\n"
            f"Title: {c.title}\n"
            f"Department: {dept_name}\n"
            f"Assigned Officer: {officer_name}\n"
            f"Priority: {c.priority} ({sla_days}d target) — Overdue by {overdue_days}d\n"
            f"Ward: {c.ward or 'N/A'}\n\n"
            f"Inspect ticket: {url}\n"
        )
        html_body = _wrap_html(
            f"SLA Breach Alert · {ticket_ref}",
            f"This open complaint exceeded its {sla_days}-day {c.priority} SLA target by {overdue_days} day(s).",
            [
                ('Reference', ticket_ref),
                ('Title', c.title),
                ('Department', dept_name),
                ('Assigned Officer', officer_name),
                ('Priority / Target', f"{c.priority} ({sla_days}d SLA)"),
                ('Overdue By', f"{overdue_days} day(s)"),
            ],
            url,
            'Open Ticket Console',
        )
        if _send_civigo_mail(subject, text_body, html_body, recipients):
            emails_sent += 1
            notified_ticket_ids.append(c.id)
            SystemSetting.objects.update_or_create(
                key=setting_key,
                defaults={'value': timezone.now().isoformat()},
            )

    return {
        'breachedCount': len(breached),
        'emailsSent': emails_sent,
        'skippedCount': skipped,
        'notifiedTicketIds': notified_ticket_ids,
        'emailMode': 'SMTP' if 'smtp' in getattr(settings, 'EMAIL_BACKEND', '').lower() else 'CONSOLE',
    }

