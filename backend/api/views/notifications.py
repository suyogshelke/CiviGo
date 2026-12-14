import math
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from api.models import Complaint, ComplaintUpdate, NotificationRead

OPEN_STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'ASSIGNED', 'IN_PROGRESS']
PRIORITY_SLA_DAYS = {'LOW': 15, 'MEDIUM': 10, 'HIGH': 5, 'CRITICAL': 2}
WARNING_WINDOW_DAYS = {'LOW': 4, 'MEDIUM': 3, 'HIGH': 2, 'CRITICAL': 1}
STATUS_LABELS = {
    'SUBMITTED': 'Submitted',
    'UNDER_REVIEW': 'Under Review',
    'ASSIGNED': 'Assigned',
    'IN_PROGRESS': 'In Progress',
    'RESOLVED': 'Resolved',
    'CLOSED': 'Closed',
    'REJECTED': 'Rejected',
}


def _format_ticket(complaint):
    year = complaint.created_at.year if complaint.created_at else timezone.now().year
    return f"CIV-{year}-{complaint.id:06d}"


def _sla_metrics(complaint, now):
    sla_days = PRIORITY_SLA_DAYS.get(complaint.priority, 10)
    warn_window = WARNING_WINDOW_DAYS.get(complaint.priority, 2)
    age_days = max(0.0, (now - complaint.created_at).total_seconds() / 86400.0)
    remaining_days = sla_days - age_days
    overdue = age_days > sla_days
    approaching = (not overdue) and (remaining_days <= warn_window)
    return sla_days, age_days, remaining_days, overdue, approaching


def _build_citizen_notifications(user, read_keys):
    updates = (
        ComplaintUpdate.objects.filter(complaint__citizen=user)
        .exclude(Q(by_user_id=user.id, by_role='CITIZEN'))
        .select_related('complaint')
        .order_by('-created_at')[:20]
    )
    items = []
    for u in updates:
        c = u.complaint
        ticket_ref = _format_ticket(c)
        if u.by_role == 'SYSTEM':
            notif_type = 'ESCALATION'
            severity = 'warning'
            title = f"Priority Escalated · {ticket_ref}"
        else:
            notif_type = 'STATUS_UPDATE'
            status_label = STATUS_LABELS.get(u.to_status, u.to_status)
            title = f"{ticket_ref} → {status_label}"
            if u.to_status in ('RESOLVED', 'CLOSED'):
                severity = 'success'
            elif u.to_status == 'REJECTED':
                severity = 'danger'
            else:
                severity = 'info'

        key = f"update:{u.id}"
        items.append({
            'key': key,
            'type': notif_type,
            'severity': severity,
            'title': title,
            'message': f"{c.title} — {u.remark or 'Updated by municipal team.'}"[:180],
            'complaintId': c.id,
            'link': f"/citizen/complaints/{c.id}",
            'createdAt': u.created_at.isoformat(),
            'read': key in read_keys,
        })
    return items


def _build_officer_notifications(user, read_keys, now):
    open_assigned = (
        Complaint.objects.filter(assigned_officer=user, status__in=OPEN_STATUSES)
        .select_related('department')
        .order_by('-created_at')
    )
    sla_items = []
    for c in open_assigned:
        sla_days, age_days, remaining_days, overdue, approaching = _sla_metrics(c, now)
        ticket_ref = _format_ticket(c)
        if overdue:
            overdue_d = max(1, math.ceil(age_days - sla_days))
            key = f"officer_breach:{c.id}"
            sla_items.append({
                'key': key,
                'type': 'SLA_BREACH',
                'severity': 'danger',
                'title': f"SLA Overdue · {ticket_ref}",
                'message': f"{c.title} is overdue by {overdue_d}d ({c.priority} target: {sla_days}d).",
                'complaintId': c.id,
                'link': f"/officer/complaints/{c.id}",
                'createdAt': c.updated_at.isoformat() if c.updated_at else c.created_at.isoformat(),
                'read': key in read_keys,
                '_sort_rank': (0, -overdue_d),
            })
        elif approaching:
            rem_hours = max(1, math.ceil(remaining_days * 24))
            rem_label = f"{rem_hours}h" if rem_hours < 24 else f"{max(1, math.ceil(remaining_days))}d"
            key = f"officer_warn:{c.id}"
            sla_items.append({
                'key': key,
                'type': 'SLA_WARNING',
                'severity': 'warning',
                'title': f"Approaching SLA · {ticket_ref}",
                'message': f"{c.title} has ~{rem_label} left ({c.priority} SLA: {sla_days}d).",
                'complaintId': c.id,
                'link': f"/officer/complaints/{c.id}",
                'createdAt': c.updated_at.isoformat() if c.updated_at else c.created_at.isoformat(),
                'read': key in read_keys,
                '_sort_rank': (1, remaining_days),
            })

    assignments = (
        ComplaintUpdate.objects.filter(complaint__assigned_officer=user, to_status='ASSIGNED')
        .select_related('complaint')
        .order_by('-created_at')[:10]
    )
    assign_items = []
    for u in assignments:
        c = u.complaint
        key = f"assign:{u.id}"
        assign_items.append({
            'key': key,
            'type': 'ASSIGNED',
            'severity': 'info',
            'title': f"Assigned Ticket · {_format_ticket(c)}",
            'message': f"{c.title} ({c.priority} priority).",
            'complaintId': c.id,
            'link': f"/officer/complaints/{c.id}",
            'createdAt': u.created_at.isoformat(),
            'read': key in read_keys,
            '_sort_rank': (2, -u.created_at.timestamp()),
        })

    citizen_events = (
        ComplaintUpdate.objects.filter(complaint__assigned_officer=user, by_role='CITIZEN')
        .exclude(from_status__isnull=True, to_status='SUBMITTED')
        .select_related('complaint')
        .order_by('-created_at')[:12]
    )
    citizen_items = []
    for u in citizen_events:
        c = u.complaint
        is_reopen = u.from_status == 'RESOLVED' and u.to_status == 'IN_PROGRESS'
        key = f"{'reopen' if is_reopen else 'comment'}:{u.id}"
        citizen_items.append({
            'key': key,
            'type': 'REOPENED' if is_reopen else 'CITIZEN_COMMENT',
            'severity': 'danger' if is_reopen else 'info',
            'title': f"{'Ticket Reopened' if is_reopen else 'Citizen Reply'} · {_format_ticket(c)}",
            'message': f"{u.by_name}: {u.remark or 'Added a follow-up update.'}"[:180],
            'complaintId': c.id,
            'link': f"/officer/complaints/{c.id}",
            'createdAt': u.created_at.isoformat(),
            'read': key in read_keys,
            '_sort_rank': (0 if is_reopen else 1, -u.created_at.timestamp()),
        })

    combined = sla_items + citizen_items + assign_items
    combined.sort(key=lambda x: x['_sort_rank'])
    for item in combined:
        item.pop('_sort_rank', None)
    return combined[:25]


def _build_admin_notifications(read_keys, now):
    open_qs = (
        Complaint.objects.filter(status__in=OPEN_STATUSES)
        .select_related('department')
        .order_by('created_at')
    )
    items = []
    for c in open_qs:
        sla_days, age_days, remaining_days, overdue, approaching = _sla_metrics(c, now)
        ticket_ref = _format_ticket(c)
        dept_name = c.department.name if c.department else 'Unassigned Dept'
        if overdue:
            overdue_d = max(1, math.ceil(age_days - sla_days))
            key = f"admin_breach:{c.id}"
            items.append({
                'key': key,
                'type': 'SLA_BREACH',
                'severity': 'danger',
                'title': f"Overdue Ticket · {ticket_ref}",
                'message': f"{c.title} ({dept_name}) overdue by {overdue_d}d ({c.priority}).",
                'complaintId': c.id,
                'link': f"/admin/complaints/{c.id}",
                'createdAt': c.updated_at.isoformat() if c.updated_at else c.created_at.isoformat(),
                'read': key in read_keys,
                '_sort_rank': (0, -overdue_d),
            })
        elif approaching and c.priority in ('CRITICAL', 'HIGH'):
            rem_label = f"{max(1, math.ceil(remaining_days))}d"
            key = f"admin_warn:{c.id}"
            items.append({
                'key': key,
                'type': 'SLA_WARNING',
                'severity': 'warning',
                'title': f"SLA At Risk ({c.priority}) · {ticket_ref}",
                'message': f"{c.title} ({dept_name}) has ~{rem_label} remaining.",
                'complaintId': c.id,
                'link': f"/admin/complaints/{c.id}",
                'createdAt': c.updated_at.isoformat() if c.updated_at else c.created_at.isoformat(),
                'read': key in read_keys,
                '_sort_rank': (1, remaining_days),
            })

    reopens = (
        ComplaintUpdate.objects.filter(from_status='RESOLVED', to_status='IN_PROGRESS', by_role='CITIZEN')
        .select_related('complaint', 'complaint__department')
        .order_by('-created_at')[:8]
    )
    for u in reopens:
        c = u.complaint
        key = f"admin_reopen:{u.id}"
        items.append({
            'key': key,
            'type': 'REOPENED',
            'severity': 'danger',
            'title': f"Ticket Reopened · {_format_ticket(c)}",
            'message': f"{c.title} — {u.remark}"[:180],
            'complaintId': c.id,
            'link': f"/admin/complaints/{c.id}",
            'createdAt': u.created_at.isoformat(),
            'read': key in read_keys,
            '_sort_rank': (0, -u.created_at.timestamp()),
        })

    items.sort(key=lambda x: x['_sort_rank'])
    for item in items:
        item.pop('_sort_rank', None)
    return items[:25]


def _get_notifications_for_user(user):
    now = timezone.now()
    read_keys = set(
        NotificationRead.objects.filter(user=user).values_list('notification_key', flat=True)
    )
    if user.role == 'CITIZEN':
        items = _build_citizen_notifications(user, read_keys)
    elif user.role == 'OFFICER':
        items = _build_officer_notifications(user, read_keys, now)
    elif user.role == 'ADMIN':
        items = _build_admin_notifications(read_keys, now)
    else:
        items = []

    unread_count = sum(1 for item in items if not item['read'])
    return {'items': items, 'unreadCount': unread_count}


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def notifications_list(request):
    """Return role-tailored SLA alerts and ticket status notifications."""
    return Response(_get_notifications_for_user(request.user))


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def notifications_mark_read(request):
    """Mark a single key, a list of keys, or all current notifications as read."""
    mark_all = bool(request.data.get('all'))
    keys = []

    if mark_all:
        current = _get_notifications_for_user(request.user)
        keys = [item['key'] for item in current['items'] if not item['read']]
    else:
        single_key = request.data.get('key')
        if single_key:
            keys.append(str(single_key)[:120])
        raw_keys = request.data.get('keys') or []
        if isinstance(raw_keys, list):
            keys.extend(str(k)[:120] for k in raw_keys if k)

    if keys:
        NotificationRead.objects.bulk_create(
            [NotificationRead(user=request.user, notification_key=k) for k in set(keys)],
            ignore_conflicts=True,
        )

    return Response(_get_notifications_for_user(request.user), status=status.HTTP_200_OK)

