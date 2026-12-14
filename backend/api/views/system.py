import os
import platform
import time
import django
from django.conf import settings
from django.db import connection
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from api.emails import count_pending_sla_breaches, dispatch_sla_breach_emails
from api.models import Complaint, Department, User
from api.storage import _parse_cloudinary_config
from api.views.complaints import is_auto_dispatch_enabled


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def system_health(request):
    """Return live runtime health across Django, DB, Gemini AI, Cloud Storage, and Email."""
    if request.user.role != 'ADMIN':
        return Response({'message': 'Access forbidden'}, status=status.HTTP_403_FORBIDDEN)

    db_status = 'connected'
    db_error = None
    db_latency_ms = None
    db_engine_raw = settings.DATABASES.get('default', {}).get('ENGINE', '')
    db_engine = 'PostgreSQL' if 'postgresql' in db_engine_raw else 'SQLite'

    started = time.perf_counter()
    try:
        with connection.cursor() as cursor:
            cursor.execute('SELECT 1')
            cursor.fetchone()
        db_latency_ms = round((time.perf_counter() - started) * 1000, 1)
    except Exception as exc:  # pragma: no cover - defensive DB ping guard
        db_status = 'error'
        db_error = str(exc)

    cloudinary_cfg = _parse_cloudinary_config()
    has_supabase = bool(os.environ.get('SUPABASE_URL', '').strip() and os.environ.get('SUPABASE_SERVICE_KEY', '').strip())
    if cloudinary_cfg and has_supabase:
        storage_provider = 'Cloudinary + Supabase Storage'
    elif cloudinary_cfg:
        storage_provider = 'Cloudinary'
    elif has_supabase:
        storage_provider = 'Supabase Storage'
    else:
        storage_provider = 'Local Media Disk (MEDIA_ROOT)'
    storage_persistent = bool(cloudinary_cfg or has_supabase)

    gemini_key = bool(getattr(settings, 'GEMINI_API_KEY', '').strip())
    gemini_model = getattr(settings, 'GEMINI_MODEL', 'gemini-3.5-flash-lite')

    email_host = getattr(settings, 'EMAIL_HOST', '').strip()
    email_backend = getattr(settings, 'EMAIL_BACKEND', '')
    smtp_active = bool(email_host and 'smtp' in email_backend.lower())

    breached_items = count_pending_sla_breaches()

    return Response({
        'status': 'healthy' if db_status == 'connected' else 'degraded',
        'django': {
            'status': 'online',
            'version': django.get_version(),
            'pythonVersion': platform.python_version(),
            'debug': bool(settings.DEBUG),
            'autoDispatchEnabled': is_auto_dispatch_enabled(),
        },
        'database': {
            'status': db_status,
            'engine': db_engine,
            'latencyMs': db_latency_ms,
            'error': db_error,
            'counts': {
                'complaints': Complaint.objects.count(),
                'departments': Department.objects.count(),
                'users': User.objects.count(),
            },
        },
        'gemini': {
            'status': 'configured' if gemini_key else 'fallback',
            'configured': gemini_key,
            'model': gemini_model,
        },
        'storage': {
            'status': 'connected' if storage_persistent else 'ephemeral',
            'provider': storage_provider,
            'persistent': storage_persistent,
        },
        'email': {
            'status': 'configured' if smtp_active else 'console',
            'configured': smtp_active,
            'provider': 'SMTP' if smtp_active else 'Console Fallback',
            'host': email_host or 'console',
            'fromEmail': getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@civigo.local'),
            'pendingSlaBreaches': len(breached_items),
        },
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def send_sla_alerts(request):
    """Admin-triggered dispatch of real SLA breach alert emails."""
    if request.user.role != 'ADMIN':
        return Response({'message': 'Access forbidden'}, status=status.HTTP_403_FORBIDDEN)

    force = bool(request.data.get('force', False))
    summary = dispatch_sla_breach_emails(force=force)
    return Response(summary)

