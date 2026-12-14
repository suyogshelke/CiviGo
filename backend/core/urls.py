import os
from django.contrib import admin
from django.urls import path, include, re_path
from django.conf import settings
from django.http import Http404, JsonResponse
from django.utils._os import safe_join
from django.views.static import serve


def root_view(request):
    return JsonResponse({
        "project": "CiviGo Smart Civic Issue Resolution API",
        "status": "online",
        "version": "1.0.0",
        "endpoints": {
            "admin": "/admin/",
            "api": "/api/",
        }
    })


def serve_media(request, path):
    """Serve MEDIA_ROOT files, checking legacy uploads/uploads/ path as fallback."""
    try:
        direct_path = safe_join(settings.MEDIA_ROOT, path)
    except ValueError as exc:
        raise Http404("Invalid media path") from exc
    if os.path.isfile(direct_path):
        return serve(request, path, document_root=settings.MEDIA_ROOT)
    legacy_root = os.path.join(settings.MEDIA_ROOT, 'uploads')
    return serve(request, path, document_root=legacy_root)


urlpatterns = [
    path('', root_view, name='root'),
    path('admin/', admin.site.urls),
    path('api/', include('api.urls')),
    re_path(r'^api/files/(?P<path>.*)$', serve_media),
]
