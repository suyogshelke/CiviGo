from datetime import timedelta
from django.db.models import Avg, Count, Q
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from api.models import Complaint, Department, Feedback, User
from api.serializers import AttachmentSerializer, CATEGORY_LABELS

PRIORITY_META = {
    'LOW': {'label': 'Low', 'variant': 'success', 'icon': 'bi-arrow-down', 'slaDays': 15, 'weight': 1},
    'MEDIUM': {'label': 'Medium', 'variant': 'info', 'icon': 'bi-dash', 'slaDays': 10, 'weight': 2},
    'HIGH': {'label': 'High', 'variant': 'warning', 'icon': 'bi-arrow-up', 'slaDays': 5, 'weight': 3},
    'CRITICAL': {'label': 'Critical', 'variant': 'danger', 'icon': 'bi-exclamation-triangle', 'slaDays': 2, 'weight': 4},
}

OPEN_STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'ASSIGNED', 'IN_PROGRESS']
RESOLVED_STATUSES = ['RESOLVED', 'CLOSED']

def compute_overview_analytics():
    """Compute city-wide overview telemetry shared by /api/analytics/overview and AI summary."""
    all_complaints = Complaint.objects.all()
    total = all_complaints.count()

    pending = all_complaints.filter(status__in=OPEN_STATUSES).count()
    resolved = all_complaints.filter(status__in=RESOLVED_STATUSES).count()
    resolution_rate = round((resolved / total) * 100) if total else 0

    # byStatus
    by_status = {}
    for item in all_complaints.values('status').annotate(count=Count('id')):
        by_status[item['status']] = item['count']

    # byCategory
    by_category = {}
    for item in all_complaints.values('category').annotate(count=Count('id')):
        by_category[item['category']] = item['count']

    # byPriority
    by_priority = {}
    for item in all_complaints.values('priority').annotate(count=Count('id')):
        by_priority[item['priority']] = item['count']

    # byWard
    by_ward = {}
    for item in all_complaints.exclude(ward='').values('ward').annotate(count=Count('id')):
        by_ward[item['ward']] = item['count']

    # byDepartment
    by_department = {}
    for dept in Department.objects.all():
        dept_complaints = all_complaints.filter(department=dept)
        by_department[dept.name] = {
            'total': dept_complaints.count(),
            'resolved': dept_complaints.filter(status__in=RESOLVED_STATUSES).count(),
        }
    # Unassigned complaints
    unassigned = all_complaints.filter(department__isnull=True)
    if unassigned.exists():
        by_department['Unassigned'] = {
            'total': unassigned.count(),
            'resolved': unassigned.filter(status__in=RESOLVED_STATUSES).count(),
        }

    # Resolution time
    resolved_complaints = all_complaints.filter(status__in=RESOLVED_STATUSES, resolved_at__isnull=False)
    resolution_days = [
        max(0, (c.resolved_at - c.created_at).total_seconds() / 86400)
        for c in resolved_complaints
    ]
    avg_resolution_days = f"{sum(resolution_days) / len(resolution_days):.1f}" if resolution_days else "0.0"

    # Feedback rating
    feedbacks = Feedback.objects.all()
    avg_rating_val = feedbacks.aggregate(avg=Avg('rating'))['avg']
    avg_rating = f"{avg_rating_val:.1f}" if avg_rating_val else "0.0"

    # 6-month trend
    trend = []
    now = timezone.now()
    for i in range(5, -1, -1):
        # Calculate month range
        year = now.year
        month = now.month - i
        while month <= 0:
            month += 12
            year -= 1
        month_label = timezone.datetime(year, month, 1).strftime('%b')
        submitted_count = all_complaints.filter(
            created_at__year=year,
            created_at__month=month
        ).count()
        resolved_count = all_complaints.filter(
            resolved_at__year=year,
            resolved_at__month=month
        ).count()
        trend.append({
            'month': month_label,
            'submitted': submitted_count,
            'resolved': resolved_count,
        })

    critical = all_complaints.filter(priority='CRITICAL', status__in=OPEN_STATUSES).count()
    dept_count = Department.objects.count()
    officer_count = User.objects.filter(role='OFFICER').count()
    citizen_count = User.objects.filter(role='CITIZEN').count()

    return {
        'totals': {
            'total': total,
            'pending': pending,
            'resolved': resolved,
            'resolutionRate': resolution_rate,
            'avgResolutionDays': avg_resolution_days,
            'avgRating': avg_rating,
            'critical': critical,
            'departments': dept_count,
            'officers': officer_count,
            'citizens': citizen_count,
        },
        'byStatus': by_status,
        'byCategory': by_category,
        'byPriority': by_priority,
        'byWard': by_ward,
        'byDepartment': by_department,
        'trend': trend,
        'priorityMeta': PRIORITY_META,
    }


def compute_transparency_analytics():
    """Compute public, PII-free citywide KPIs, department SLA scorecards, ward heat rankings, and proof gallery."""
    overview = compute_overview_analytics()
    all_complaints = list(
        Complaint.objects.select_related('department', 'feedback')
        .prefetch_related('attachments', 'timeline')
        .annotate(upvote_count=Count('upvotes', distinct=True))
    )

    sla_days_map = {k: v['slaDays'] for k, v in PRIORITY_META.items()}

    def is_sla_met(complaint):
        if not complaint.resolved_at or not complaint.created_at:
            return False
        sla_days = sla_days_map.get(complaint.priority, 10)
        elapsed_days = max(0.0, (complaint.resolved_at - complaint.created_at).total_seconds() / 86400)
        return elapsed_days <= sla_days

    resolved_all = [c for c in all_complaints if c.status in RESOLVED_STATUSES]
    sla_measurable = [c for c in resolved_all if c.resolved_at is not None]
    sla_met_total = sum(1 for c in sla_measurable if is_sla_met(c))
    overall_sla_rate = round((sla_met_total / len(sla_measurable)) * 100) if sla_measurable else (100 if not resolved_all else 0)
    total_upvotes = sum(getattr(c, 'upvote_count', 0) for c in all_complaints)

    # Department SLA scorecard
    dept_scorecard = []
    for dept in Department.objects.filter(active=True).order_by('name'):
        dept_items = [c for c in all_complaints if c.department_id == dept.id]
        dept_resolved = [c for c in dept_items if c.status in RESOLVED_STATUSES]
        dept_open = [c for c in dept_items if c.status in OPEN_STATUSES]
        dept_sla_items = [c for c in dept_resolved if c.resolved_at is not None]
        dept_sla_met = sum(1 for c in dept_sla_items if is_sla_met(c))
        days_list = [
            max(0.0, (c.resolved_at - c.created_at).total_seconds() / 86400)
            for c in dept_sla_items
        ]
        ratings = [c.feedback.rating for c in dept_items if getattr(c, 'feedback', None)]
        total_cnt = len(dept_items)
        dept_scorecard.append({
            'id': dept.id,
            'name': dept.name,
            'code': dept.code,
            'total': total_cnt,
            'open': len(dept_open),
            'resolved': len(dept_resolved),
            'resolutionRate': round((len(dept_resolved) / total_cnt) * 100) if total_cnt else 0,
            'slaMetCount': dept_sla_met,
            'slaComplianceRate': round((dept_sla_met / len(dept_sla_items)) * 100) if dept_sla_items else (100 if not dept_resolved else 0),
            'avgResolutionDays': f"{sum(days_list) / len(days_list):.1f}" if days_list else '0.0',
            'avgRating': f"{sum(ratings) / len(ratings):.1f}" if ratings else None,
        })
    dept_scorecard.sort(key=lambda d: (-d['slaComplianceRate'], -d['resolutionRate'], -d['total'], d['name']))

    # Ward-wise heat rankings
    ward_buckets = {}
    for c in all_complaints:
        w = (c.ward or '').strip()
        if not w:
            continue
        bucket = ward_buckets.setdefault(w, {
            'ward': w,
            'total': 0,
            'open': 0,
            'resolved': 0,
            'critical': 0,
            'upvotes': 0,
            'days': [],
        })
        bucket['total'] += 1
        bucket['upvotes'] += getattr(c, 'upvote_count', 0)
        if c.status in OPEN_STATUSES:
            bucket['open'] += 1
            if c.priority == 'CRITICAL':
                bucket['critical'] += 1
        if c.status in RESOLVED_STATUSES:
            bucket['resolved'] += 1
            if c.resolved_at:
                bucket['days'].append(max(0.0, (c.resolved_at - c.created_at).total_seconds() / 86400))

    max_ward_total = max((b['total'] for b in ward_buckets.values()), default=1) or 1
    ward_rankings = []
    for b in ward_buckets.values():
        t_cnt = b['total']
        res_rate = round((b['resolved'] / t_cnt) * 100) if t_cnt else 0
        heat_score = round((t_cnt / max_ward_total) * 100)
        avg_d = f"{sum(b['days']) / len(b['days']):.1f}" if b['days'] else '0.0'
        ward_rankings.append({
            'ward': b['ward'],
            'total': t_cnt,
            'open': b['open'],
            'resolved': b['resolved'],
            'critical': b['critical'],
            'upvotes': b['upvotes'],
            'resolutionRate': res_rate,
            'avgResolutionDays': avg_d,
            'heatScore': heat_score,
        })
    ward_rankings.sort(key=lambda w: (-w['open'], -w['total'], -w['upvotes'], w['ward']))

    # Recently resolved showcase with before & after proof photos (preferring tickets that have attachments)
    resolved_sorted = sorted(
        resolved_all,
        key=lambda c: (
            1 if len(c.attachments.all()) > 0 else 0,
            c.resolved_at.timestamp() if c.resolved_at else c.updated_at.timestamp(),
        ),
        reverse=True,
    )
    recent_resolutions = []
    for c in resolved_sorted[:6]:
        atts = list(c.attachments.all())
        before = [a for a in atts if not a.resolution]
        after = [a for a in atts if a.resolution]
        res_updates = [u for u in c.timeline.all() if u.to_status == 'RESOLVED']
        latest_res_note = res_updates[-1].remark if res_updates else ''
        fb = getattr(c, 'feedback', None)
        turnaround_days = (
            round(max(0.0, (c.resolved_at - c.created_at).total_seconds() / 86400), 1)
            if c.resolved_at and c.created_at else None
        )
        recent_resolutions.append({
            'id': c.id,
            'title': c.title,
            'category': c.category,
            'categoryLabel': CATEGORY_LABELS.get(c.category, c.category.replace('_', ' ').title() if c.category else ''),
            'priority': c.priority,
            'ward': c.ward or '',
            'departmentName': c.department.name if c.department else 'Municipal Operations',
            'upvoteCount': getattr(c, 'upvote_count', 0),
            'createdAt': c.created_at.isoformat() if c.created_at else None,
            'resolvedAt': c.resolved_at.isoformat() if c.resolved_at else None,
            'turnaroundDays': turnaround_days,
            'resolutionNote': latest_res_note,
            'rating': fb.rating if fb else None,
            'beforePhotos': AttachmentSerializer(before, many=True).data,
            'afterPhotos': AttachmentSerializer(after, many=True).data,
        })

    totals = {
        **overview['totals'],
        'slaComplianceRate': overall_sla_rate,
        'totalUpvotes': total_upvotes,
    }

    return {
        'totals': totals,
        'departmentScorecard': dept_scorecard,
        'wardRankings': ward_rankings,
        'recentResolutions': recent_resolutions,
        'trend': overview['trend'],
        'byStatus': overview['byStatus'],
        'priorityMeta': PRIORITY_META,
    }


@api_view(['GET'])
@permission_classes([AllowAny])
def analytics_transparency(request):
    """Public no-login civic transparency scorecard, ward rankings, and proof gallery."""
    return Response(compute_transparency_analytics())


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def analytics_overview(request):
    if request.user.role != 'ADMIN':
        return Response({'message': 'Access forbidden'}, status=status.HTTP_403_FORBIDDEN)
    return Response(compute_overview_analytics())

@api_view(['GET'])
@permission_classes([IsAuthenticated])
def analytics_officer(request):
    if request.user.role != 'OFFICER':
        return Response({'message': 'Access forbidden'}, status=status.HTTP_403_FORBIDDEN)
    qs = Complaint.objects.filter(assigned_officer=request.user)
    return Response({
        'assigned': qs.count(),
        'inProgress': qs.filter(status='IN_PROGRESS').count(),
        'resolved': qs.filter(status__in=RESOLVED_STATUSES).count(),
        'pending': qs.filter(status__in=['ASSIGNED', 'IN_PROGRESS']).count(),
    })

@api_view(['GET'])
@permission_classes([IsAuthenticated])
def analytics_citizen(request):
    if request.user.role != 'CITIZEN':
        return Response({'message': 'Access forbidden'}, status=status.HTTP_403_FORBIDDEN)
    qs = Complaint.objects.filter(citizen=request.user)
    return Response({
        'total': qs.count(),
        'open': qs.filter(status__in=OPEN_STATUSES).count(),
        'resolved': qs.filter(status__in=RESOLVED_STATUSES).count(),
        'awaitingFeedback': qs.filter(status='RESOLVED', feedback__isnull=True).count(),
    })
