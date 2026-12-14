import hashlib
import json
import logging
import os
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from django.core.files.storage import default_storage

logger = logging.getLogger(__name__)


def _parse_cloudinary_config():
    """Return (cloud_name, api_key, api_secret) if Cloudinary env vars are set."""
    cloudinary_url = os.environ.get('CLOUDINARY_URL', '').strip()
    if cloudinary_url.startswith('cloudinary://'):
        parsed = urllib.parse.urlparse(cloudinary_url)
        if parsed.username and parsed.password and parsed.hostname:
            return parsed.hostname, parsed.username, parsed.password

    cloud_name = os.environ.get('CLOUDINARY_CLOUD_NAME', '').strip()
    api_key = os.environ.get('CLOUDINARY_API_KEY', '').strip()
    api_secret = os.environ.get('CLOUDINARY_API_SECRET', '').strip()
    if cloud_name and api_key and api_secret:
        return cloud_name, api_key, api_secret
    return None


def _encode_multipart(fields, file_field_name, filename, content_type, file_bytes):
    """Build a multipart/form-data body using only Python standard library."""
    boundary = f"----CiviGoBoundary{uuid.uuid4().hex}"
    parts = []
    for key, val in fields.items():
        parts.append(f"--{boundary}\r\n".encode('utf-8'))
        parts.append(f'Content-Disposition: form-data; name="{key}"\r\n\r\n{val}\r\n'.encode('utf-8'))

    parts.append(f"--{boundary}\r\n".encode('utf-8'))
    parts.append(
        f'Content-Disposition: form-data; name="{file_field_name}"; filename="{filename}"\r\n'
        f'Content-Type: {content_type}\r\n\r\n'.encode('utf-8')
    )
    parts.append(file_bytes)
    parts.append(f"\r\n--{boundary}--\r\n".encode('utf-8'))
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def _upload_to_cloudinary(uploaded_file, safe_name, content_type, file_bytes):
    cfg = _parse_cloudinary_config()
    if not cfg:
        return None
    cloud_name, api_key, api_secret = cfg
    timestamp = str(int(time.time()))
    folder = 'civigo'
    sig_base = f"folder={folder}&timestamp={timestamp}{api_secret}"
    signature = hashlib.sha1(sig_base.encode('utf-8')).hexdigest()

    body, content_hdr = _encode_multipart(
        {
            'api_key': api_key,
            'folder': folder,
            'timestamp': timestamp,
            'signature': signature,
        },
        'file',
        safe_name,
        content_type,
        file_bytes,
    )
    url = f"https://api.cloudinary.com/v1_1/{cloud_name}/auto/upload"
    req = urllib.request.Request(url, data=body, headers={'Content-Type': content_hdr}, method='POST')
    with urllib.request.urlopen(req, timeout=25) as resp:
        data = json.loads(resp.read().decode('utf-8'))
    return data.get('secure_url') or data.get('url')


def _upload_to_supabase(safe_name, content_type, file_bytes):
    supabase_url = os.environ.get('SUPABASE_URL', '').strip().rstrip('/')
    service_key = os.environ.get('SUPABASE_SERVICE_KEY', '').strip()
    if not supabase_url or not service_key:
        return None

    bucket = os.environ.get('SUPABASE_BUCKET', 'civigo-uploads').strip() or 'civigo-uploads'
    object_path = f"complaints/{uuid.uuid4().hex[:12]}_{safe_name}"
    encoded_path = urllib.parse.quote(object_path, safe='/')
    upload_url = f"{supabase_url}/storage/v1/object/{bucket}/{encoded_path}"

    req = urllib.request.Request(
        upload_url,
        data=file_bytes,
        headers={
            'Authorization': f"Bearer {service_key}",
            'apikey': service_key,
            'Content-Type': content_type,
            'x-upsert': 'true',
        },
        method='POST',
    )
    with urllib.request.urlopen(req, timeout=25):
        pass
    return f"{supabase_url}/storage/v1/object/public/{bucket}/{encoded_path}"


def save_complaint_attachment(uploaded_file):
    """
    Persist an uploaded attachment and return (stored_filename, url).

    Prefers Cloudinary or Supabase Storage when credentials are configured
    (recommended for ephemeral hosts such as Render); otherwise saves directly
    under MEDIA_ROOT so `/api/files/<filename>` resolves reliably.
    """
    raw_name = os.path.basename(getattr(uploaded_file, 'name', '') or 'attachment.jpg')
    safe_name = raw_name.replace(' ', '_')
    content_type = getattr(uploaded_file, 'content_type', None) or 'image/jpeg'

    has_cloudinary = bool(_parse_cloudinary_config())
    has_supabase = bool(os.environ.get('SUPABASE_URL', '').strip() and os.environ.get('SUPABASE_SERVICE_KEY', '').strip())

    if has_cloudinary or has_supabase:
        file_bytes = uploaded_file.read()
        if hasattr(uploaded_file, 'seek'):
            uploaded_file.seek(0)

        if has_cloudinary:
            try:
                cloud_url = _upload_to_cloudinary(uploaded_file, safe_name, content_type, file_bytes)
                if cloud_url:
                    return safe_name, cloud_url
            except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError) as exc:
                logger.warning(f"Cloudinary upload failed, falling back: {exc}")

        if has_supabase:
            try:
                supa_url = _upload_to_supabase(safe_name, content_type, file_bytes)
                if supa_url:
                    return safe_name, supa_url
            except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError) as exc:
                logger.warning(f"Supabase Storage upload failed, falling back: {exc}")

    unique_name = f"{uuid.uuid4().hex[:8]}_{safe_name}"
    saved_path = default_storage.save(unique_name, uploaded_file)
    stored_filename = os.path.basename(saved_path)
    return stored_filename, f"/api/files/{stored_filename}"

