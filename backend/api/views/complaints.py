import math
import os
from django.conf import settings
from django.core.files.storage import default_storage
from django.db.models import Count, Q
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, parser_classes
from rest_framework.parsers import MultiPartParser, FormParser, JSONParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from api.models import Complaint, Attachment, ComplaintUpdate, ComplaintUpvote, Feedback, User, Department
from api.serializers import ComplaintSerializer, FeedbackSerializer
from api.db_utils import reset_db_sequences
from api.storage import save_complaint_attachment

OPEN_STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'ASSIGNED', 'IN_PROGRESS']
UPVOTE_HIGH_THRESHOLD = 5
UPVOTE_CRITICAL_THRESHOLD = 15
PRIORITY_RANK = {'LOW': 1, 'MEDIUM': 2, 'HIGH': 3, 'CRITICAL': 4}

CATEGORY_DEPT_CODE = {
    'POTHOLE': 'PWD',
    'GARBAGE': 'SAN',
    'WATER_LEAKAGE': 'WTR',
    'WATER_SUPPLY': 'WTR',
    'DRAINAGE': 'DRN',
    'ELECTRICITY': 'ELE',
    'STREETLIGHT': 'ELE',
    'TRAFFIC': 'RTO',
    'STRAY_ANIMALS': 'SAN',
    'NOISE': 'SAN',
}

def _attach_upvote_meta(items, user):
    """Populate _user_upvoted_ids on a list/queryset of complaints to avoid N+1 queries."""
    items = list(items)
    if user and user.is_authenticated and items:
        upvoted_ids = set(
            ComplaintUpvote.objects.filter(
                user=user, complaint_id__in=[c.id for c in items]
            ).values_list('complaint_id', flat=True)
        )
    else:
        upvoted_ids = set()
    for item in items:
        item._user_upvoted_ids = upvoted_ids
    return items


def _haversine_km(lat1, lng1, lat2, lng2):
    """Compute great-circle distance in kilometers between two coordinates."""
    earth_radius_km = 6371.0
    p1, p2 = math.radians(float(lat1)), math.radians(float(lat2))
    dp = math.radians(float(lat2) - float(lat1))
    dl = math.radians(float(lng2) - float(lng1))
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * earth_radius_km * math.atan2(math.sqrt(a), math.sqrt(1 - a))


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def complaints(request):
    if request.method == 'GET':
        qs = (
            Complaint.objects.select_related('department', 'citizen', 'assigned_officer', 'feedback')
            .prefetch_related('attachments', 'timeline')
            .annotate(upvote_count=Count('upvotes', distinct=True))
            .order_by('-created_at')
        )

        community = str(request.query_params.get('community', '')).lower() == 'true'
        if request.user.role == 'CITIZEN':
            if community:
                qs = qs.filter(status__in=OPEN_STATUSES)
            else:
                qs = qs.filter(citizen=request.user)
        elif request.user.role == 'OFFICER':
            qs = qs.filter(assigned_officer=request.user)

        # Filters
        status_filter = request.query_params.get('status')
        if status_filter:
            qs = qs.filter(status=status_filter)

        priority_filter = request.query_params.get('priority')
        if priority_filter:
            qs = qs.filter(priority=priority_filter)

        category_filter = request.query_params.get('category')
        if category_filter:
            qs = qs.filter(category=category_filter)

        ward_filter = request.query_params.get('ward')
        if ward_filter:
            qs = qs.filter(ward=ward_filter)

        dept_id = request.query_params.get('departmentId')
        if dept_id:
            qs = qs.filter(department_id=dept_id)

        citizen_id = request.query_params.get('citizenId')
        if citizen_id and request.user.role == 'ADMIN':
            qs = qs.filter(citizen_id=citizen_id)

        officer_id = request.query_params.get('assignedOfficerId') or request.query_params.get('officerId')
        if officer_id:
            qs = qs.filter(assigned_officer_id=officer_id)

        search = request.query_params.get('search')
        if search:
            search = search.strip()
            num = ''.join(filter(str.isdigit, search))
            q_filter = Q(title__icontains=search) | Q(description__icontains=search) | Q(ward__icontains=search)
            if num:
                q_filter |= Q(id=int(num))
            qs = qs.filter(q_filter)

        items = _attach_upvote_meta(qs, request.user)
        return Response(ComplaintSerializer(items, many=True, context={'request': request}).data)

    elif request.method == 'POST':
        if request.user.role != 'CITIZEN':
            return Response({'message': 'Only citizens can submit complaints'}, status=status.HTTP_403_FORBIDDEN)

        data = request.data
        title = data.get('title')
        description = data.get('description')
        category = data.get('category', 'OTHER')

        if not title or not description:
            return Response({'message': 'Title and description are required'}, status=status.HTTP_400_BAD_REQUEST)

        # Resolve department
        department = None
        dept_id = data.get('departmentId')
        if dept_id:
            try:
                department = Department.objects.get(pk=dept_id)
            except Department.DoesNotExist:
                pass
        if not department and category in CATEGORY_DEPT_CODE:
            department = Department.objects.filter(code=CATEGORY_DEPT_CODE[category]).first()

        def do_create_complaint():
            complaint_obj = Complaint.objects.create(
                title=title,
                description=description,
                category=category,
                priority=data.get('priority', 'MEDIUM'),
                ward=data.get('ward', request.user.ward or ''),
                landmark=data.get('landmark', ''),
                pincode=data.get('pincode', request.user.pincode or ''),
                latitude=data.get('latitude') if data.get('latitude') not in [None, ''] else None,
                longitude=data.get('longitude') if data.get('longitude') not in [None, ''] else None,
                citizen=request.user,
                department=department,
                status='SUBMITTED'
            )
            ComplaintUpdate.objects.create(
                complaint=complaint_obj,
                from_status=None,
                to_status='SUBMITTED',
                remark='Complaint submitted by citizen.',
                by_user_id=request.user.id,
                by_name=request.user.full_name,
                by_role=request.user.role
            )
            return complaint_obj

        try:
            c = do_create_complaint()
        except Exception:
            reset_db_sequences()
            try:
                c = do_create_complaint()
            except Exception as exc:
                return Response({'message': f'Failed to create complaint: {str(exc)}'}, status=status.HTTP_400_BAD_REQUEST)

        # Handle uploaded attachments
        files = request.FILES.getlist('files')
        for f in files:
            filename, file_url = save_complaint_attachment(f)
            Attachment.objects.create(
                complaint=c,
                file_name=filename,
                content_type=getattr(f, 'content_type', 'image/jpeg'),
                size=getattr(f, 'size', 0),
                url=file_url
            )

        return Response(ComplaintSerializer(c, context={'request': request}).data, status=status.HTTP_201_CREATED)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def nearby_complaints(request):
    """Return open complaints matching the same ward+category or within GPS radius."""
    ward = (request.query_params.get('ward') or '').strip()
    category = (request.query_params.get('category') or '').strip()
    lat_raw = request.query_params.get('lat')
    lng_raw = request.query_params.get('lng')

    lat = lng = None
    if lat_raw not in (None, '') and lng_raw not in (None, ''):
        try:
            lat, lng = float(lat_raw), float(lng_raw)
        except (TypeError, ValueError):
            lat = lng = None

    has_gps = lat is not None and lng is not None
    has_ward_category = bool(ward and category)
    if not has_gps and not has_ward_category:
        return Response([])

    try:
        radius_km = min(max(float(request.query_params.get('radiusKm', 1.5)), 0.1), 15.0)
    except (TypeError, ValueError):
        radius_km = 1.5

    try:
        limit = min(max(int(request.query_params.get('limit', 5)), 1), 20)
    except (TypeError, ValueError):
        limit = 5

    open_qs = (
        Complaint.objects.filter(status__in=OPEN_STATUSES)
        .select_related('department', 'citizen', 'assigned_officer', 'feedback')
        .prefetch_related('attachments', 'timeline')
        .annotate(upvote_count=Count('upvotes', distinct=True))
    )
    if category:
        open_qs = open_qs.filter(category=category)

    matches = []
    for item in open_qs:
        dist = None
        if has_gps and item.latitude is not None and item.longitude is not None:
            dist = _haversine_km(lat, lng, item.latitude, item.longitude)

        ward_match = bool(ward and item.ward == ward)
        gps_match = dist is not None and dist <= radius_km

        if (has_ward_category and ward_match) or gps_match:
            item._distance_km = dist
            matches.append(item)

    matches.sort(
        key=lambda c: (
            c._distance_km if c._distance_km is not None else 9999.0,
            -getattr(c, 'upvote_count', 0),
            -c.created_at.timestamp(),
        )
    )
    top_matches = _attach_upvote_meta(matches[:limit], request.user)
    return Response(ComplaintSerializer(top_matches, many=True, context={'request': request}).data)

@api_view(['GET'])
@permission_classes([AllowAny])
def complaint_detail(request, pk):
    try:
        c = Complaint.objects.get(pk=pk)
    except Complaint.DoesNotExist:
        return Response({'message': 'Complaint not found'}, status=status.HTTP_404_NOT_FOUND)

    # If requested by citizen user, ensure proper access or let public track
    return Response(ComplaintSerializer(c, context={'request': request}).data)

@api_view(['PATCH'])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def update_complaint_status(request, pk):
    if request.user.role not in ['OFFICER', 'ADMIN']:
        return Response({'message': 'Access forbidden'}, status=status.HTTP_403_FORBIDDEN)

    try:
        c = Complaint.objects.get(pk=pk)
    except Complaint.DoesNotExist:
        return Response({'message': 'Complaint not found'}, status=status.HTTP_404_NOT_FOUND)

    to_status = request.data.get('toStatus') or request.data.get('status')
    raw_remark = request.data.get('resolutionNote') or request.data.get('remark')
    remark = raw_remark or (f'Status updated to {to_status}.' if to_status else '')

    if to_status and to_status != c.status:
        from_status = c.status
        c.status = to_status
        if to_status == 'RESOLVED' and not c.resolved_at:
            c.resolved_at = timezone.now()
        c.save()

        ComplaintUpdate.objects.create(
            complaint=c,
            from_status=from_status,
            to_status=to_status,
            remark=remark,
            by_user_id=request.user.id,
            by_name=request.user.full_name,
            by_role=request.user.role
        )
    elif raw_remark and str(raw_remark).strip():
        c.save(update_fields=['updated_at'])
        ComplaintUpdate.objects.create(
            complaint=c,
            from_status=c.status,
            to_status=c.status,
            remark=str(raw_remark).strip(),
            by_user_id=request.user.id,
            by_name=request.user.full_name,
            by_role=request.user.role
        )

    # Handle resolution file attachments
    files = request.FILES.getlist('files')
    for f in files:
        filename, file_url = save_complaint_attachment(f)
        Attachment.objects.create(
            complaint=c,
            file_name=filename,
            content_type=getattr(f, 'content_type', 'image/jpeg'),
            size=getattr(f, 'size', 0),
            url=file_url,
            resolution='RESOLUTION'
        )

    return Response(ComplaintSerializer(c, context={'request': request}).data)

@api_view(['PATCH'])
@permission_classes([IsAuthenticated])
def update_complaint_priority(request, pk):
    if request.user.role not in ['OFFICER', 'ADMIN']:
        return Response({'message': 'Access forbidden'}, status=status.HTTP_403_FORBIDDEN)
    try:
        c = Complaint.objects.get(pk=pk)
        new_priority = request.data.get('priority')
        if new_priority:
            c.priority = new_priority
            c.save()
        return Response(ComplaintSerializer(c, context={'request': request}).data)
    except Complaint.DoesNotExist:
        return Response({'message': 'Complaint not found'}, status=status.HTTP_404_NOT_FOUND)

@api_view(['PATCH'])
@permission_classes([IsAuthenticated])
def assign_complaint(request, pk):
    if request.user.role != 'ADMIN':
        return Response({'message': 'Access forbidden'}, status=status.HTTP_403_FORBIDDEN)
    try:
        c = Complaint.objects.get(pk=pk)
    except Complaint.DoesNotExist:
        return Response({'message': 'Complaint not found'}, status=status.HTTP_404_NOT_FOUND)

    officer_id = request.data.get('officerId')
    try:
        officer = User.objects.get(pk=officer_id, role='OFFICER', is_active=True)
    except User.DoesNotExist:
        return Response({'message': 'Selected officer does not exist'}, status=status.HTTP_400_BAD_REQUEST)

    c.assigned_officer = officer
    if officer.department:
        c.department = officer.department
    from_status = c.status
    if c.status in ['SUBMITTED', 'UNDER_REVIEW']:
        c.status = 'ASSIGNED'
    c.save()

    remark = request.data.get('remark') or f'Complaint assigned to {officer.full_name}.'
    ComplaintUpdate.objects.create(
        complaint=c,
        from_status=from_status,
        to_status=c.status,
        remark=remark,
        by_user_id=request.user.id,
        by_name=request.user.full_name,
        by_role=request.user.role
    )

    return Response(ComplaintSerializer(c, context={'request': request}).data)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def toggle_complaint_upvote(request, pk):
    """Toggle a citizen 'Me Too' upvote and auto-escalate priority at 5 / 15 upvotes."""
    if request.user.role != 'CITIZEN':
        return Response({'message': 'Only citizens can upvote open complaints'}, status=status.HTTP_403_FORBIDDEN)

    try:
        c = Complaint.objects.get(pk=pk)
    except Complaint.DoesNotExist:
        return Response({'message': 'Complaint not found'}, status=status.HTTP_404_NOT_FOUND)

    if c.status not in OPEN_STATUSES:
        return Response({'message': 'Only open complaints can be upvoted'}, status=status.HTTP_400_BAD_REQUEST)

    if c.citizen_id == request.user.id:
        return Response({'message': 'You already reported this issue'}, status=status.HTTP_400_BAD_REQUEST)

    existing = ComplaintUpvote.objects.filter(complaint=c, user=request.user).first()
    escalated = False
    if existing:
        existing.delete()
        upvoted = False
    else:
        ComplaintUpvote.objects.create(complaint=c, user=request.user)
        upvoted = True
        upvote_count = c.upvotes.count()

        target_priority = None
        if upvote_count >= UPVOTE_CRITICAL_THRESHOLD and PRIORITY_RANK.get(c.priority, 0) < PRIORITY_RANK['CRITICAL']:
            target_priority = 'CRITICAL'
        elif upvote_count >= UPVOTE_HIGH_THRESHOLD and PRIORITY_RANK.get(c.priority, 0) < PRIORITY_RANK['HIGH']:
            target_priority = 'HIGH'

        if target_priority:
            old_priority = c.priority
            c.priority = target_priority
            c.save()
            escalated = True
            ComplaintUpdate.objects.create(
                complaint=c,
                from_status=c.status,
                to_status=c.status,
                remark=f'Priority auto-escalated from {old_priority} to {target_priority} after reaching {upvote_count} citizen upvotes.',
                by_user_id=request.user.id,
                by_name='System Auto-Escalation',
                by_role='SYSTEM',
            )

    data = ComplaintSerializer(c, context={'request': request}).data
    data['upvoted'] = upvoted
    data['escalated'] = escalated
    return Response(data)

@api_view(['POST'])
@permission_classes([IsAuthenticated])
def submit_feedback(request, pk):
    if request.user.role != 'CITIZEN':
        return Response({'message': 'Only citizens can submit feedback'}, status=status.HTTP_403_FORBIDDEN)
    try:
        c = Complaint.objects.get(pk=pk, citizen=request.user)
    except Complaint.DoesNotExist:
        return Response({'message': 'You can only rate your own complaints'}, status=status.HTTP_403_FORBIDDEN)

    rating = request.data.get('rating')
    if not rating:
        return Response({'message': 'Rating is required'}, status=status.HTTP_400_BAD_REQUEST)

    feedback, _ = Feedback.objects.update_or_create(
        complaint=c,
        defaults={
            'citizen': request.user,
            'citizen_name': request.user.full_name,
            'rating': int(rating),
            'comment': request.data.get('comment', '')
        }
    )
    return Response(FeedbackSerializer(feedback).data)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def add_complaint_comment(request, pk):
    """Allow the complaint reporter (or officer/admin) to post a follow-up remark & photos."""
    try:
        c = Complaint.objects.get(pk=pk)
    except Complaint.DoesNotExist:
        return Response({'message': 'Complaint not found'}, status=status.HTTP_404_NOT_FOUND)

    if request.user.role == 'CITIZEN' and c.citizen_id != request.user.id:
        return Response({'message': 'You can only comment on your own complaints'}, status=status.HTTP_403_FORBIDDEN)

    if request.user.role == 'CITIZEN' and c.status in ['CLOSED', 'REJECTED']:
        return Response({'message': 'Closed or rejected complaints cannot be updated'}, status=status.HTTP_400_BAD_REQUEST)

    remark = str(request.data.get('remark') or '').strip()
    files = request.FILES.getlist('files')
    if not remark and not files:
        return Response({'message': 'Please provide a follow-up remark or photo'}, status=status.HTTP_400_BAD_REQUEST)

    is_officer_or_admin = request.user.role in ['OFFICER', 'ADMIN']
    for f in files:
        filename, file_url = save_complaint_attachment(f)
        Attachment.objects.create(
            complaint=c,
            file_name=filename,
            content_type=getattr(f, 'content_type', 'image/jpeg'),
            size=getattr(f, 'size', 0),
            url=file_url,
            resolution='RESOLUTION' if is_officer_or_admin else None,
        )

    c.save(update_fields=['updated_at'])
    ComplaintUpdate.objects.create(
        complaint=c,
        from_status=c.status,
        to_status=c.status,
        remark=remark or 'Added follow-up photo evidence.',
        by_user_id=request.user.id,
        by_name=request.user.full_name,
        by_role=request.user.role,
    )
    return Response(ComplaintSerializer(c, context={'request': request}).data)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def reopen_complaint(request, pk):
    """Reopen a RESOLVED complaint back to IN_PROGRESS if the issue persists."""
    try:
        c = Complaint.objects.get(pk=pk)
    except Complaint.DoesNotExist:
        return Response({'message': 'Complaint not found'}, status=status.HTTP_404_NOT_FOUND)

    if request.user.role == 'CITIZEN' and c.citizen_id != request.user.id:
        return Response({'message': 'You can only reopen your own complaints'}, status=status.HTTP_403_FORBIDDEN)
    if request.user.role == 'OFFICER':
        return Response({'message': 'Use status transition to move to In Progress'}, status=status.HTTP_403_FORBIDDEN)

    if c.status != 'RESOLVED':
        return Response({'message': 'Only resolved complaints can be reopened'}, status=status.HTTP_400_BAD_REQUEST)

    remark = str(request.data.get('remark') or '').strip()
    if not remark:
        return Response({'message': 'Please explain why the issue needs to be reopened'}, status=status.HTTP_400_BAD_REQUEST)

    files = request.FILES.getlist('files')
    for f in files:
        filename, file_url = save_complaint_attachment(f)
        Attachment.objects.create(
            complaint=c,
            file_name=filename,
            content_type=getattr(f, 'content_type', 'image/jpeg'),
            size=getattr(f, 'size', 0),
            url=file_url,
        )

    c.status = 'IN_PROGRESS'
    c.resolved_at = None
    c.save()

    ComplaintUpdate.objects.create(
        complaint=c,
        from_status='RESOLVED',
        to_status='IN_PROGRESS',
        remark=f'Reopened by {request.user.role.lower()}: {remark}',
        by_user_id=request.user.id,
        by_name=request.user.full_name,
        by_role=request.user.role,
    )
    return Response(ComplaintSerializer(c, context={'request': request}).data)
