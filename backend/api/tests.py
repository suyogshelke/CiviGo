from datetime import timedelta
import json
import os
import tempfile
from unittest.mock import MagicMock, patch
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient
from api.models import Complaint, ComplaintUpdate, ComplaintUpvote, Department, User


@override_settings(GEMINI_API_KEY='')
class AssistantChatTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.dept = Department.objects.create(name='Public Works', code='PWD')
        self.citizen = User.objects.create_user(
            email='citizen@test.in',
            password='Password123',
            full_name='Test Citizen',
            ward='Ward 1 — Kothrud',
            pincode='411038',
            role='CITIZEN',
        )
        self.complaint = Complaint.objects.create(
            title='Deep pothole at depot',
            description='Large pothole causing traffic slowdown near the depot.',
            category='POTHOLE',
            status='IN_PROGRESS',
            priority='HIGH',
            ward='Ward 1 — Kothrud',
            landmark='near Depot',
            citizen=self.citizen,
            department=self.dept,
        )

    def test_empty_message_returns_400(self):
        res = self.client.post('/api/assistant/chat', {'message': '   '}, format='json')
        self.assertEqual(res.status_code, 400)

    def test_fallback_classifies_pothole_complaint_draft(self):
        res = self.client.post(
            '/api/assistant/chat',
            {'message': 'Large pothole near Kothrud bus depot causing traffic'},
            format='json',
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['mode'], 'fallback')
        self.assertEqual(data['action']['type'], 'FILL_COMPLAINT')
        payload = data['action']['payload']
        self.assertEqual(payload['category'], 'POTHOLE')
        self.assertEqual(payload['ward'], 'Ward 1 — Kothrud')
        self.assertGreaterEqual(len(payload['title']), 10)
        self.assertGreaterEqual(len(payload['description']), 25)

    def test_fallback_ticket_lookup(self):
        res = self.client.post(
            '/api/assistant/chat',
            {'message': f'Check status of ticket #{self.complaint.id}'},
            format='json',
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['action']['type'], 'SHOW_TICKET')
        self.assertEqual(data['action']['payload']['id'], self.complaint.id)
        self.assertEqual(data['action']['payload']['status'], 'IN_PROGRESS')

    @override_settings(GEMINI_API_KEY='fake-test-key', GEMINI_MODEL='gemini-3.5-flash-lite')
    @patch('api.views.assistant.urllib.request.urlopen')
    def test_gemini_structured_response_is_normalized(self, mock_urlopen):
        mock_resp = MagicMock()
        mock_resp.__enter__.return_value.read.return_value = json.dumps({
            'candidates': [{
                'content': {
                    'parts': [{
                        'text': json.dumps({
                            'reply': 'I drafted your water leakage complaint.',
                            'actionType': 'FILL_COMPLAINT',
                            'title': 'Burst water pipeline in Erandwane',
                            'category': 'WATER_LEAKAGE',
                            'priority': 'CRITICAL',
                            'description': 'Main water pipeline burst beside the school, flooding the street.',
                            'ward': 'Ward 4 — Erandwane',
                            'landmark': 'beside Government School',
                            'pincode': '411004',
                        }),
                    }],
                },
            }],
        }).encode('utf-8')
        mock_urlopen.return_value = mock_resp

        self.client.force_authenticate(user=self.citizen)
        res = self.client.post(
            '/api/assistant/chat',
            {'message': 'Water pipe burst in Erandwane beside school'},
            format='json',
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['mode'], 'gemini')
        self.assertEqual(data['action']['type'], 'FILL_COMPLAINT')
        self.assertEqual(data['action']['payload']['category'], 'WATER_LEAKAGE')
        self.assertEqual(data['action']['payload']['priority'], 'CRITICAL')
        self.assertEqual(data['action']['payload']['ward'], 'Ward 4 — Erandwane')

    def test_photo_only_fallback_creates_draft(self):
        img = SimpleUploadedFile('garbage_overflow.jpg', b'\xff\xd8\xff\xe0fakejpg', content_type='image/jpeg')
        res = self.client.post('/api/assistant/chat', {'image': img}, format='multipart')
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['mode'], 'fallback')
        self.assertEqual(data['action']['type'], 'FILL_COMPLAINT')
        self.assertEqual(data['action']['payload']['category'], 'GARBAGE')

    def test_unsupported_image_type_returns_400(self):
        bad = SimpleUploadedFile('notes.txt', b'not an image', content_type='text/plain')
        res = self.client.post('/api/assistant/chat', {'image': bad}, format='multipart')
        self.assertEqual(res.status_code, 400)

    @override_settings(GEMINI_API_KEY='fake-test-key', GEMINI_MODEL='gemini-3.5-flash-lite')
    @patch('api.views.assistant.urllib.request.urlopen')
    def test_multimodal_gemini_receives_inline_data(self, mock_urlopen):
        mock_resp = MagicMock()
        mock_resp.__enter__.return_value.read.return_value = json.dumps({
            'candidates': [{
                'content': {
                    'parts': [{
                        'text': json.dumps({
                            'reply': 'I see a damaged road pothole in your photo and drafted the complaint.',
                            'actionType': 'FILL_COMPLAINT',
                            'title': 'Deep pothole on neighborhood street',
                            'category': 'POTHOLE',
                            'priority': 'HIGH',
                            'description': 'Photo shows a deep asphalt pothole creating a hazard for vehicles and two-wheelers.',
                            'ward': 'Ward 1 — Kothrud',
                            'landmark': '',
                            'pincode': '411038',
                        }),
                    }],
                },
            }],
        }).encode('utf-8')
        mock_urlopen.return_value = mock_resp

        img = SimpleUploadedFile('site.webp', b'RIFFfakewebp', content_type='image/webp')
        res = self.client.post(
            '/api/assistant/chat',
            {'message': 'Near Kothrud', 'image': img},
            format='multipart',
        )
        self.assertEqual(res.status_code, 200)
        req_arg = mock_urlopen.call_args[0][0]
        sent_body = json.loads(req_arg.data.decode('utf-8'))
        last_parts = sent_body['contents'][-1]['parts']
        self.assertEqual(last_parts[1]['inlineData']['mimeType'], 'image/webp')
        self.assertEqual(res.json()['mode'], 'gemini')
        self.assertEqual(res.json()['action']['payload']['category'], 'POTHOLE')

    def test_copilot_tasks_enforce_role_permissions(self):
        self.client.force_authenticate(user=self.citizen)
        res_note = self.client.post('/api/assistant/chat', {
            'message': 'Draft note',
            'context': {'copilotTask': 'DRAFT_OFFICER_NOTE', 'complaintId': self.complaint.id},
        }, format='json')
        self.assertEqual(res_note.status_code, 403)

        officer = User.objects.create_user(
            email='off_c@test.in', password='Password123', full_name='Officer C', role='OFFICER', department=self.dept
        )
        self.client.force_authenticate(user=officer)
        res_sum = self.client.post('/api/assistant/chat', {
            'message': 'Summary',
            'context': {'copilotTask': 'ADMIN_EXECUTIVE_SUMMARY'},
        }, format='json')
        self.assertEqual(res_sum.status_code, 403)

    def test_officer_copilot_drafts_note_in_fallback_mode(self):
        officer = User.objects.create_user(
            email='off_d@test.in', password='Password123', full_name='Officer D', role='OFFICER', department=self.dept
        )
        self.client.force_authenticate(user=officer)
        res = self.client.post('/api/assistant/chat', {
            'message': 'Draft resolution note',
            'context': {
                'copilotTask': 'DRAFT_OFFICER_NOTE',
                'complaintId': self.complaint.id,
                'targetStatus': 'RESOLVED',
            },
        }, format='json')
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['mode'], 'fallback')
        self.assertEqual(data['action']['type'], 'INSERT_NOTE')
        self.assertIn('Ward 1', data['action']['payload']['note'])

    def test_admin_copilot_generates_executive_summary_from_live_analytics(self):
        admin = User.objects.create_user(
            email='adm_c@test.in', password='Password123', full_name='Admin C', role='ADMIN'
        )
        self.client.force_authenticate(user=admin)
        res = self.client.post('/api/assistant/chat', {
            'message': 'Executive summary',
            'context': {'copilotTask': 'ADMIN_EXECUTIVE_SUMMARY'},
        }, format='json')
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['mode'], 'fallback')
        self.assertEqual(data['action']['type'], 'EXECUTIVE_SUMMARY')
        self.assertIn('Ward 1', data['action']['payload']['summary'])
        self.assertEqual(data['action']['payload']['totals']['total'], 1)

    @override_settings(GEMINI_API_KEY='fake-test-key', GEMINI_MODEL='gemini-3.5-flash-lite')
    @patch('api.views.assistant.urllib.request.urlopen')
    def test_officer_copilot_uses_gemini_when_configured(self, mock_urlopen):
        mock_resp = MagicMock()
        mock_resp.__enter__.return_value.read.return_value = json.dumps({
            'candidates': [{
                'content': {
                    'parts': [{
                        'text': json.dumps({
                            'text': 'Site inspection near Depot verified. Repair crew has restored the road surface.',
                        }),
                    }],
                },
            }],
        }).encode('utf-8')
        mock_urlopen.return_value = mock_resp

        officer = User.objects.create_user(
            email='off_g@test.in', password='Password123', full_name='Officer G', role='OFFICER', department=self.dept
        )
        self.client.force_authenticate(user=officer)
        res = self.client.post('/api/assistant/chat', {
            'message': 'Draft resolution note',
            'context': {'copilotTask': 'DRAFT_OFFICER_NOTE', 'complaintId': self.complaint.id, 'targetStatus': 'RESOLVED'},
        }, format='json')
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['mode'], 'gemini')
        self.assertEqual(data['action']['type'], 'INSERT_NOTE')
        self.assertIn('Repair crew', data['action']['payload']['note'])

    @override_settings(GEMINI_API_KEY='')
    def test_multilingual_marathi_hindi_voice_fallback_drafts_english_complaint(self):
        self.client.force_authenticate(user=self.citizen)
        res_mr = self.client.post('/api/assistant/chat', {
            'message': 'कोथरूड मध्ये रस्त्यावर मोठा खड्डा आहे, तातडीने दुरुस्ती करा',
            'context': {'speechLang': 'mr-IN', 'inputSource': 'voice'},
        }, format='json')
        self.assertEqual(res_mr.status_code, 200)
        mr_data = res_mr.json()
        self.assertEqual(mr_data['action']['type'], 'FILL_COMPLAINT')
        mr_payload = mr_data['action']['payload']
        self.assertEqual(mr_payload['category'], 'POTHOLE')
        self.assertEqual(mr_payload['priority'], 'HIGH')
        self.assertEqual(mr_payload['ward'], 'Ward 1 — Kothrud')
        self.assertIn('Pothole', mr_payload['title'])
        self.assertIn('Citizen note:', mr_payload['description'])

        res_hi = self.client.post('/api/assistant/chat', {
            'message': 'हडपसर में कचरा जमा है',
            'context': {'speechLang': 'hi-IN', 'inputSource': 'voice'},
        }, format='json')
        self.assertEqual(res_hi.status_code, 200)
        hi_payload = res_hi.json()['action']['payload']
        self.assertEqual(hi_payload['category'], 'GARBAGE')
        self.assertEqual(hi_payload['ward'], 'Ward 7 — Hadapsar')

    @override_settings(GEMINI_API_KEY='fake-test-key', GEMINI_MODEL='gemini-3.5-flash-lite')
    @patch('api.views.assistant.urllib.request.urlopen')
    def test_gemini_multilingual_voice_structures_english_complaint(self, mock_urlopen):
        mock_resp = MagicMock()
        mock_resp.__enter__.return_value.read.return_value = json.dumps({
            'candidates': [{
                'content': {
                    'parts': [{
                        'text': json.dumps({
                            'reply': 'I translated your Marathi report and prepared an English Pothole complaint draft.',
                            'actionType': 'FILL_COMPLAINT',
                            'title': 'Deep pothole damaging road near Kothrud bus stand',
                            'category': 'POTHOLE',
                            'priority': 'HIGH',
                            'description': 'Citizen reported a deep pothole causing traffic danger near Kothrud bus stand.',
                            'ward': 'Ward 1 — Kothrud',
                            'landmark': 'Kothrud bus stand',
                            'pincode': '411038',
                        }),
                    }],
                },
            }],
        }).encode('utf-8')
        mock_urlopen.return_value = mock_resp

        self.client.force_authenticate(user=self.citizen)
        res = self.client.post('/api/assistant/chat', {
            'message': 'कोथरूड बस स्टँड जवळ मोठा खड्डा आहे',
            'context': {'speechLang': 'mr-IN', 'inputSource': 'voice'},
        }, format='json')
        self.assertEqual(res.status_code, 200)
        req_arg = mock_urlopen.call_args[0][0]
        sent_body = json.loads(req_arg.data.decode('utf-8'))
        sys_text = sent_body['systemInstruction']['parts'][0]['text']
        self.assertIn('Marathi', sys_text)
        self.assertIn('mr-IN', sys_text)
        data = res.json()
        self.assertEqual(data['mode'], 'gemini')
        self.assertEqual(data['action']['type'], 'FILL_COMPLAINT')
        self.assertEqual(data['action']['payload']['category'], 'POTHOLE')
        self.assertEqual(data['action']['payload']['ward'], 'Ward 1 — Kothrud')


class ComplaintReliabilityTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.dept = Department.objects.create(name='Public Works', code='PWD')
        self.admin = User.objects.create_user(
            email='admin@test.in', password='Password123', full_name='Admin', role='ADMIN'
        )
        self.officer_a = User.objects.create_user(
            email='offa@test.in', password='Password123', full_name='Officer A', role='OFFICER', department=self.dept
        )
        self.officer_b = User.objects.create_user(
            email='offb@test.in', password='Password123', full_name='Officer B', role='OFFICER', department=self.dept
        )
        self.citizen = User.objects.create_user(
            email='cit@test.in', password='Password123', full_name='Citizen', role='CITIZEN'
        )
        self.c_a = Complaint.objects.create(
            title='Assigned to Officer A', description='Details for complaint A.', category='POTHOLE',
            ward='Ward 1 — Kothrud', citizen=self.citizen, assigned_officer=self.officer_a, department=self.dept
        )
        self.c_b = Complaint.objects.create(
            title='Assigned to Officer B', description='Details for complaint B.', category='POTHOLE',
            ward='Ward 1 — Kothrud', citizen=self.citizen, assigned_officer=self.officer_b, department=self.dept
        )

    def test_officer_list_is_scoped_to_assigned_officer(self):
        self.client.force_authenticate(user=self.officer_a)
        res = self.client.get('/api/complaints')
        self.assertEqual(res.status_code, 200)
        ids = [item['id'] for item in res.json()]
        self.assertEqual(ids, [self.c_a.id])

    def test_admin_supports_both_assignedOfficerId_and_officerId(self):
        self.client.force_authenticate(user=self.admin)
        res1 = self.client.get('/api/complaints', {'assignedOfficerId': self.officer_b.id})
        res2 = self.client.get('/api/complaints', {'officerId': self.officer_b.id})
        self.assertEqual([c['id'] for c in res1.json()], [self.c_b.id])
        self.assertEqual([c['id'] for c in res2.json()], [self.c_b.id])

    def test_local_attachment_upload_path_serves_cleanly(self):
        with tempfile.TemporaryDirectory() as tmp_media:
            with override_settings(MEDIA_ROOT=tmp_media):
                self.client.force_authenticate(user=self.citizen)
                img = SimpleUploadedFile('evidence.png', b'\x89PNG\r\n\x1a\nfakepng', content_type='image/png')
                res = self.client.post('/api/complaints', {
                    'title': 'Broken curb near gate',
                    'description': 'Concrete curb damaged near main gate entrance.',
                    'category': 'POTHOLE',
                    'ward': 'Ward 1 — Kothrud',
                    'files': img,
                }, format='multipart')
                self.assertEqual(res.status_code, 201)
                attachments = res.json()['attachments']
                self.assertEqual(len(attachments), 1)
                att_url = attachments[0]['url']
                self.assertTrue(att_url.startswith('/api/files/'))
                self.assertTrue(os.path.isfile(os.path.join(tmp_media, attachments[0]['fileName'])))
                dl = self.client.get(att_url)
                self.assertEqual(dl.status_code, 200)
                self.assertTrue(b''.join(dl.streaming_content))
                dl.close()

    def test_legacy_nested_uploads_fallback_serves_file(self):
        with tempfile.TemporaryDirectory() as tmp_media:
            legacy_dir = os.path.join(tmp_media, 'uploads')
            os.makedirs(legacy_dir, exist_ok=True)
            with open(os.path.join(legacy_dir, 'legacy.webp'), 'wb') as fh:
                fh.write(b'RIFFfakewebp')
            with override_settings(MEDIA_ROOT=tmp_media):
                dl = self.client.get('/api/files/legacy.webp')
                self.assertEqual(dl.status_code, 200)
                self.assertEqual(b''.join(dl.streaming_content), b'RIFFfakewebp')
                dl.close()

    @patch.dict(os.environ, {'CLOUDINARY_URL': 'cloudinary://12345:secretkey@mycloud'}, clear=False)
    @patch('api.storage.urllib.request.urlopen')
    def test_cloudinary_upload_returns_secure_url(self, mock_urlopen):
        mock_resp = MagicMock()
        mock_resp.__enter__.return_value.read.return_value = json.dumps({
            'secure_url': 'https://res.cloudinary.com/mycloud/image/upload/v1/civigo/evidence.png'
        }).encode('utf-8')
        mock_urlopen.return_value = mock_resp

        self.client.force_authenticate(user=self.citizen)
        img = SimpleUploadedFile('evidence.png', b'pngdata', content_type='image/png')
        res = self.client.post('/api/complaints', {
            'title': 'Cloud upload complaint test',
            'description': 'Testing Cloudinary attachment upload persistence.',
            'category': 'GARBAGE',
            'ward': 'Ward 2 — Karve Nagar',
            'files': img,
        }, format='multipart')
        self.assertEqual(res.status_code, 201)
        self.assertEqual(
            res.json()['attachments'][0]['url'],
            'https://res.cloudinary.com/mycloud/image/upload/v1/civigo/evidence.png',
        )


class NearbyAndUpvoteTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.dept = Department.objects.create(name='Water Supply', code='WTR')
        self.reporter = User.objects.create_user(
            email='rep@test.in', password='Password123', full_name='Reporter', role='CITIZEN'
        )
        self.voters = [
            User.objects.create_user(
                email=f'voter{i}@test.in', password='Password123', full_name=f'Voter {i}', role='CITIZEN'
            )
            for i in range(16)
        ]
        self.open_near = Complaint.objects.create(
            title='Burst pipe near Kothrud stand',
            description='Continuous water leak flooding the lane.',
            category='WATER_LEAKAGE',
            status='SUBMITTED',
            priority='MEDIUM',
            ward='Ward 1 — Kothrud',
            latitude=18.5074,
            longitude=73.8077,
            citizen=self.reporter,
            department=self.dept,
        )
        self.closed_same_ward = Complaint.objects.create(
            title='Resolved pipe issue',
            description='Already fixed last week.',
            category='WATER_LEAKAGE',
            status='RESOLVED',
            priority='LOW',
            ward='Ward 1 — Kothrud',
            latitude=18.5075,
            longitude=73.8078,
            citizen=self.reporter,
            department=self.dept,
        )
        self.far_open = Complaint.objects.create(
            title='Distant water leak',
            description='Far away in Hadapsar.',
            category='WATER_LEAKAGE',
            status='SUBMITTED',
            priority='LOW',
            ward='Ward 7 — Hadapsar',
            latitude=18.5089,
            longitude=73.9260,
            citizen=self.reporter,
            department=self.dept,
        )

    def test_nearby_by_ward_and_category_returns_only_open_matches(self):
        self.client.force_authenticate(user=self.voters[0])
        res = self.client.get('/api/complaints/nearby', {
            'ward': 'Ward 1 — Kothrud',
            'category': 'WATER_LEAKAGE',
        })
        self.assertEqual(res.status_code, 200)
        self.assertEqual([c['id'] for c in res.json()], [self.open_near.id])

    def test_nearby_by_gps_filters_within_radius_and_sets_distance(self):
        self.client.force_authenticate(user=self.voters[0])
        res = self.client.get('/api/complaints/nearby', {
            'lat': '18.5080',
            'lng': '73.8080',
            'radiusKm': '1.5',
        })
        self.assertEqual(res.status_code, 200)
        rows = res.json()
        self.assertEqual([c['id'] for c in rows], [self.open_near.id])
        self.assertIsNotNone(rows[0]['distanceKm'])
        self.assertLessEqual(rows[0]['distanceKm'], 1.5)

    def test_reporter_cannot_upvote_own_complaint(self):
        self.client.force_authenticate(user=self.reporter)
        res = self.client.post(f'/api/complaints/{self.open_near.id}/upvote')
        self.assertEqual(res.status_code, 400)

    def test_upvote_toggle_and_auto_escalation_at_5_and_15(self):
        # First 4 upvotes keep MEDIUM priority
        for v in self.voters[:4]:
            ComplaintUpvote.objects.create(complaint=self.open_near, user=v)

        self.client.force_authenticate(user=self.voters[4])
        res_5 = self.client.post(f'/api/complaints/{self.open_near.id}/upvote')
        self.assertEqual(res_5.status_code, 200)
        d5 = res_5.json()
        self.assertTrue(d5['upvoted'])
        self.assertTrue(d5['escalated'])
        self.assertEqual(d5['upvoteCount'], 5)
        self.assertEqual(d5['priority'], 'HIGH')

        # Un-upvote toggles off cleanly
        res_off = self.client.post(f'/api/complaints/{self.open_near.id}/upvote')
        self.assertEqual(res_off.status_code, 200)
        self.assertFalse(res_off.json()['upvoted'])
        self.assertEqual(res_off.json()['upvoteCount'], 4)

        # Reach 15 upvotes -> auto-escalates to CRITICAL
        for v in self.voters[4:14]:
            ComplaintUpvote.objects.get_or_create(complaint=self.open_near, user=v)
        self.client.force_authenticate(user=self.voters[14])
        res_15 = self.client.post(f'/api/complaints/{self.open_near.id}/upvote')
        self.assertEqual(res_15.status_code, 200)
        d15 = res_15.json()
        self.assertTrue(d15['escalated'])
        self.assertEqual(d15['upvoteCount'], 15)
        self.assertEqual(d15['priority'], 'CRITICAL')

    def test_community_flag_returns_open_ward_issues(self):
        self.client.force_authenticate(user=self.voters[0])
        res = self.client.get('/api/complaints', {'community': 'true', 'ward': 'Ward 1 — Kothrud'})
        self.assertEqual(res.status_code, 200)
        self.assertEqual([c['id'] for c in res.json()], [self.open_near.id])


class NotificationTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.dept = Department.objects.create(name='Electricity', code='ELE')
        self.admin = User.objects.create_user(
            email='adm_n@test.in', password='Password123', full_name='Admin', role='ADMIN'
        )
        self.officer = User.objects.create_user(
            email='off_n@test.in', password='Password123', full_name='Officer', role='OFFICER', department=self.dept
        )
        self.citizen = User.objects.create_user(
            email='cit_n@test.in', password='Password123', full_name='Citizen', role='CITIZEN'
        )

        now = timezone.now()
        self.approaching = Complaint.objects.create(
            title='Sparking feeder box', description='Needs quick inspection.', category='ELECTRICITY',
            status='IN_PROGRESS', priority='CRITICAL', ward='Ward 1 — Kothrud',
            citizen=self.citizen, assigned_officer=self.officer, department=self.dept
        )
        Complaint.objects.filter(pk=self.approaching.id).update(created_at=now - timedelta(days=1.5))

        self.overdue = Complaint.objects.create(
            title='Blackout on lane 4', description='Power out for days.', category='ELECTRICITY',
            status='ASSIGNED', priority='HIGH', ward='Ward 2 — Karve Nagar',
            citizen=self.citizen, assigned_officer=self.officer, department=self.dept
        )
        Complaint.objects.filter(pk=self.overdue.id).update(created_at=now - timedelta(days=7))

        ComplaintUpdate.objects.create(
            complaint=self.approaching, from_status='SUBMITTED', to_status='SUBMITTED',
            remark='Complaint submitted by citizen.', by_user_id=self.citizen.id,
            by_name=self.citizen.full_name, by_role='CITIZEN'
        )
        ComplaintUpdate.objects.create(
            complaint=self.approaching, from_status='ASSIGNED', to_status='IN_PROGRESS',
            remark='Officer inspecting feeder box.', by_user_id=self.officer.id,
            by_name=self.officer.full_name, by_role='OFFICER'
        )

    def test_citizen_receives_status_updates_and_can_mark_read(self):
        self.client.force_authenticate(user=self.citizen)
        res = self.client.get('/api/notifications')
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['unreadCount'], 1)
        self.assertEqual(data['items'][0]['type'], 'STATUS_UPDATE')

        res_read = self.client.post('/api/notifications/read', {'key': data['items'][0]['key']}, format='json')
        self.assertEqual(res_read.status_code, 200)
        self.assertEqual(res_read.json()['unreadCount'], 0)

    def test_officer_receives_sla_warning_and_breach_alerts(self):
        self.client.force_authenticate(user=self.officer)
        res = self.client.get('/api/notifications')
        self.assertEqual(res.status_code, 200)
        types = {item['complaintId']: item['type'] for item in res.json()['items']}
        self.assertEqual(types.get(self.overdue.id), 'SLA_BREACH')
        self.assertEqual(types.get(self.approaching.id), 'SLA_WARNING')

    def test_admin_flags_overdue_tickets_and_mark_all_read(self):
        self.client.force_authenticate(user=self.admin)
        res = self.client.get('/api/notifications')
        self.assertEqual(res.status_code, 200)
        items = res.json()['items']
        self.assertTrue(any(i['complaintId'] == self.overdue.id and i['type'] == 'SLA_BREACH' for i in items))

        res_all = self.client.post('/api/notifications/read', {'all': True}, format='json')
        self.assertEqual(res_all.status_code, 200)
        self.assertEqual(res_all.json()['unreadCount'], 0)


class CitizenCommentAndReopenTests(TestCase):
    def setUp(self):
        from rest_framework.test import APIClient
        from .models import Department, User, Complaint
        from django.utils import timezone

        self.client = APIClient()

        self.dept = Department.objects.create(name='Roads & Bridges', code='ROADS')
        self.citizen = User.objects.create_user(
            email='reporter@example.com', password='pw', full_name='Reporter Citizen', role='CITIZEN'
        )
        self.other_citizen = User.objects.create_user(
            email='bystander@example.com', password='pw', full_name='Other Citizen', role='CITIZEN'
        )
        self.officer = User.objects.create_user(
            email='field@example.com', password='pw', full_name='Field Officer', role='OFFICER', department=self.dept
        )
        self.admin = User.objects.create_user(
            email='chief@example.com', password='pw', full_name='Chief Admin', role='ADMIN'
        )
        self.open_complaint = Complaint.objects.create(
            title='Broken culvert',
            description='Drain culvert collapsed near bus stop',
            category='ROADS',
            status='IN_PROGRESS',
            priority='MEDIUM',
            ward='Ward 4',
            citizen=self.citizen,
            assigned_officer=self.officer,
            department=self.dept,
        )
        self.resolved_complaint = Complaint.objects.create(
            title='Streetlight flickering',
            description='Pole 14 lamp shuts off every night',
            category='STREETLIGHT',
            status='RESOLVED',
            priority='HIGH',
            ward='Ward 4',
            citizen=self.citizen,
            assigned_officer=self.officer,
            department=self.dept,
            resolved_at=timezone.now(),
        )
        self.closed_complaint = Complaint.objects.create(
            title='Archived pothole',
            description='Already repaired and verified',
            category='POTHOLE',
            status='CLOSED',
            priority='LOW',
            ward='Ward 4',
            citizen=self.citizen,
            assigned_officer=self.officer,
            department=self.dept,
            resolved_at=timezone.now(),
        )

    def test_citizen_followup_comment_and_photo_notifies_officer(self):
        from django.core.files.uploadedfile import SimpleUploadedFile

        png_bytes = (
            b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01'
            b'\x08\x06\x00\x00\x00\x1f\x15c4\x00\x00\x00\nIDATx\x9cc\x00\x01\x00'
            b'\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82'
        )
        upload = SimpleUploadedFile('followup.png', png_bytes, content_type='image/png')

        self.client.force_authenticate(user=self.citizen)
        res = self.client.post(
            f'/api/complaints/{self.open_complaint.id}/comment',
            {'remark': 'Water is pooling faster after rain.', 'files': upload},
            format='multipart',
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body['status'], 'IN_PROGRESS')
        self.assertTrue(any(u['remark'] == 'Water is pooling faster after rain.' for u in body['timeline']))
        self.assertTrue(
            any('followup.png' in (a.get('fileName') or '') and not a.get('resolution') for a in body['attachments']),
            msg=f"Unexpected attachments: {body.get('attachments')}",
        )

        self.client.force_authenticate(user=self.officer)
        notif_res = self.client.get('/api/notifications')
        self.assertEqual(notif_res.status_code, 200)
        self.assertTrue(
            any(
                i['complaintId'] == self.open_complaint.id and i['type'] == 'CITIZEN_COMMENT'
                for i in notif_res.json()['items']
            )
        )

    def test_followup_comment_permission_and_closed_guard(self):
        self.client.force_authenticate(user=self.other_citizen)
        res_forbidden = self.client.post(
            f'/api/complaints/{self.open_complaint.id}/comment',
            {'remark': 'Not my ticket'},
            format='json',
        )
        self.assertEqual(res_forbidden.status_code, 403)

        self.client.force_authenticate(user=self.citizen)
        res_closed = self.client.post(
            f'/api/complaints/{self.closed_complaint.id}/comment',
            {'remark': 'Trying on closed ticket'},
            format='json',
        )
        self.assertEqual(res_closed.status_code, 400)

    def test_citizen_reopen_resolved_complaint_notifies_officer_and_admin(self):
        self.client.force_authenticate(user=self.citizen)
        res_bad = self.client.post(
            f'/api/complaints/{self.open_complaint.id}/reopen',
            {'remark': 'Not resolved yet'},
            format='json',
        )
        self.assertEqual(res_bad.status_code, 400)

        res = self.client.post(
            f'/api/complaints/{self.resolved_complaint.id}/reopen',
            {'remark': 'Lamp turned off again after 2 days.'},
            format='json',
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body['status'], 'IN_PROGRESS')
        self.assertIsNone(body['resolvedAt'])
        self.assertTrue(
            any(
                u['fromStatus'] == 'RESOLVED' and u['toStatus'] == 'IN_PROGRESS'
                and u['remark'] == 'Reopened by citizen: Lamp turned off again after 2 days.'
                for u in body['timeline']
            ),
            msg=f"Unexpected timeline: {body.get('timeline')}",
        )

        self.resolved_complaint.refresh_from_db()
        self.assertEqual(self.resolved_complaint.status, 'IN_PROGRESS')
        self.assertIsNone(self.resolved_complaint.resolved_at)

        for actor in (self.officer, self.admin):
            self.client.force_authenticate(user=actor)
            notif_res = self.client.get('/api/notifications')
            self.assertEqual(notif_res.status_code, 200)
            self.assertTrue(
                any(
                    i['complaintId'] == self.resolved_complaint.id and i['type'] == 'REOPENED'
                    for i in notif_res.json()['items']
                )
            )


class AutoDispatchAndBulkActionTests(TestCase):
    def setUp(self):
        from rest_framework.test import APIClient
        from .models import Department, User, Complaint

        self.client = APIClient()
        self.pwd = Department.objects.create(name='Public Works', code='PWD')
        self.san = Department.objects.create(name='Sanitation', code='SAN')

        self.admin = User.objects.create_user(
            email='dispatch_admin@example.com', password='pw', full_name='Dispatch Admin', role='ADMIN'
        )
        self.citizen = User.objects.create_user(
            email='dispatch_citizen@example.com', password='pw', full_name='Dispatch Citizen', role='CITIZEN'
        )
        self.off_busy = User.objects.create_user(
            email='off_busy@example.com', password='pw', full_name='Busy Officer', role='OFFICER', department=self.pwd
        )
        self.off_light = User.objects.create_user(
            email='off_light@example.com', password='pw', full_name='Light Officer', role='OFFICER', department=self.pwd
        )
        self.off_inactive = User.objects.create_user(
            email='off_inactive@example.com', password='pw', full_name='Inactive Officer', role='OFFICER', department=self.pwd, is_active=False
        )
        self.off_other_dept = User.objects.create_user(
            email='off_san@example.com', password='pw', full_name='Sanitation Officer', role='OFFICER', department=self.san
        )

        # Busy Officer: 2 open tickets; Light Officer: 1 open + 1 closed ticket.
        for i in range(2):
            Complaint.objects.create(
                title=f'Existing Busy {i}', description='desc', category='POTHOLE',
                status='ASSIGNED', priority='MEDIUM', citizen=self.citizen,
                department=self.pwd, assigned_officer=self.off_busy,
            )
        Complaint.objects.create(
            title='Existing Light Open', description='desc', category='POTHOLE',
            status='IN_PROGRESS', priority='MEDIUM', citizen=self.citizen,
            department=self.pwd, assigned_officer=self.off_light,
        )
        Complaint.objects.create(
            title='Existing Light Closed', description='desc', category='POTHOLE',
            status='CLOSED', priority='LOW', citizen=self.citizen,
            department=self.pwd, assigned_officer=self.off_light,
        )

        self.unassigned_1 = Complaint.objects.create(
            title='Pothole 1', description='desc', category='POTHOLE',
            status='SUBMITTED', priority='MEDIUM', citizen=self.citizen, department=self.pwd,
        )
        self.unassigned_2 = Complaint.objects.create(
            title='Pothole 2', description='desc', category='POTHOLE',
            status='SUBMITTED', priority='LOW', citizen=self.citizen, department=self.pwd,
        )
        self.unassigned_3 = Complaint.objects.create(
            title='Pothole 3', description='desc', category='POTHOLE',
            status='UNDER_REVIEW', priority='HIGH', citizen=self.citizen, department=self.pwd,
        )
        self.closed_ticket = Complaint.objects.create(
            title='Closed Pothole', description='desc', category='POTHOLE',
            status='CLOSED', priority='LOW', citizen=self.citizen, department=self.pwd,
        )

    def test_auto_assign_picks_least_loaded_active_department_officer(self):
        self.client.force_authenticate(user=self.citizen)
        res_forbid = self.client.post(f'/api/complaints/{self.unassigned_1.id}/auto-assign', {}, format='json')
        self.assertEqual(res_forbid.status_code, 403)

        self.client.force_authenticate(user=self.admin)
        res_closed = self.client.post(f'/api/complaints/{self.closed_ticket.id}/auto-assign', {}, format='json')
        self.assertEqual(res_closed.status_code, 400)

        res = self.client.post(f'/api/complaints/{self.unassigned_1.id}/auto-assign', {}, format='json')
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['assignedOfficerId'], self.off_light.id)
        self.assertEqual(data['status'], 'ASSIGNED')

        # Light Officer now has an ASSIGNED notification
        self.client.force_authenticate(user=self.off_light)
        notif = self.client.get('/api/notifications').json()
        self.assertTrue(
            any(i['complaintId'] == self.unassigned_1.id and i['type'] == 'ASSIGNED' for i in notif['items'])
        )

    def test_bulk_auto_assign_balances_across_officers_and_skips_closed(self):
        self.client.force_authenticate(user=self.admin)
        res = self.client.post(
            '/api/complaints/bulk-action',
            {
                'ids': [self.unassigned_1.id, self.unassigned_2.id, self.unassigned_3.id, self.closed_ticket.id],
                'action': 'AUTO_ASSIGN',
            },
            format='json',
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body['updatedCount'], 3)
        self.assertEqual(body['skippedCount'], 1)
        self.assertEqual(body['skippedIds'], [self.closed_ticket.id])

        # Initial loads were busy=2, light=1.
        # Assigning 3 tickets should balance to busy=3 and light=3 (light gets 2, busy gets 1).
        for t in (self.unassigned_1, self.unassigned_2, self.unassigned_3):
            t.refresh_from_db()
        assigned_ids = [self.unassigned_1.assigned_officer_id, self.unassigned_2.assigned_officer_id, self.unassigned_3.assigned_officer_id]
        self.assertEqual(assigned_ids.count(self.off_light.id), 2)
        self.assertEqual(assigned_ids.count(self.off_busy.id), 1)

    def test_bulk_assign_and_bulk_priority(self):
        self.client.force_authenticate(user=self.admin)
        res_pri = self.client.post(
            '/api/complaints/bulk-action',
            {'ids': [self.unassigned_1.id, self.unassigned_2.id], 'action': 'PRIORITY', 'priority': 'CRITICAL'},
            format='json',
        )
        self.assertEqual(res_pri.status_code, 200)
        self.assertEqual(res_pri.json()['updatedCount'], 2)
        self.unassigned_1.refresh_from_db()
        self.assertEqual(self.unassigned_1.priority, 'CRITICAL')

        res_assign = self.client.post(
            '/api/complaints/bulk-action',
            {'ids': [self.unassigned_1.id, self.unassigned_2.id], 'action': 'ASSIGN', 'officerId': self.off_busy.id},
            format='json',
        )
        self.assertEqual(res_assign.status_code, 200)
        for t in (self.unassigned_1, self.unassigned_2):
            t.refresh_from_db()
            self.assertEqual(t.assigned_officer_id, self.off_busy.id)
            self.assertEqual(t.status, 'ASSIGNED')

    def test_auto_dispatch_toggle_routes_new_complaints_when_enabled(self):
        self.client.force_authenticate(user=self.admin)
        res_get = self.client.get('/api/system/dispatch-settings')
        self.assertEqual(res_get.status_code, 200)
        self.assertFalse(res_get.json()['autoDispatchEnabled'])

        res_patch = self.client.patch('/api/system/dispatch-settings', {'autoDispatchEnabled': True}, format='json')
        self.assertEqual(res_patch.status_code, 200)
        self.assertTrue(res_patch.json()['autoDispatchEnabled'])

        # Citizen files a PWD pothole -> auto-assigned to Light Officer (1 open vs Busy Officer's 2 open)
        self.client.force_authenticate(user=self.citizen)
        res_create = self.client.post(
            '/api/complaints',
            {'title': 'Auto routed pothole', 'description': 'Deep crater', 'category': 'POTHOLE', 'priority': 'HIGH', 'ward': 'Ward 2'},
            format='json',
        )
        self.assertEqual(res_create.status_code, 201)
        created = res_create.json()
        self.assertEqual(created['status'], 'ASSIGNED')
        self.assertEqual(created['assignedOfficerId'], self.off_light.id)
        self.assertTrue(any(u['toStatus'] == 'ASSIGNED' and u['byRole'] == 'SYSTEM' for u in created['timeline']))

        # Admin officer list reflects updated openComplaintCount (busy=2, light=2)
        self.client.force_authenticate(user=self.admin)
        officers_res = self.client.get('/api/users', {'role': 'OFFICER'})
        counts = {o['id']: o['openComplaintCount'] for o in officers_res.json()}
        self.assertEqual(counts[self.off_busy.id], 2)
        self.assertEqual(counts[self.off_light.id], 2)


class PublicTransparencyPortalTests(TestCase):
    def setUp(self):
        from datetime import timedelta
        from rest_framework.test import APIClient
        from django.utils import timezone
        from .models import Department, User, Complaint, Attachment, ComplaintUpdate, ComplaintUpvote, Feedback

        self.client = APIClient()
        self.pwd = Department.objects.create(name='Public Works', code='PWD')
        self.san = Department.objects.create(name='Sanitation', code='SAN')
        self.citizen = User.objects.create_user(
            email='secret_citizen@example.com', password='pw', full_name='Private Citizen Name', role='CITIZEN'
        )
        self.supporter = User.objects.create_user(
            email='supporter@example.com', password='pw', full_name='Voter Citizen', role='CITIZEN'
        )
        now = timezone.now()

        # On-time HIGH resolution (SLA 5d, fixed in 2d) with before/after proof + feedback + upvote
        self.fast_res = Complaint.objects.create(
            title='Patched sinkhole', description='Sinkhole fixed', category='POTHOLE',
            status='RESOLVED', priority='HIGH', ward='Ward 1 — Kothrud',
            citizen=self.citizen, department=self.pwd, resolved_at=now,
        )
        Complaint.objects.filter(pk=self.fast_res.id).update(created_at=now - timedelta(days=2))
        Attachment.objects.create(
            complaint=self.fast_res, file_name='before.jpg', content_type='image/jpeg',
            size=1024, url='/api/files/before.jpg', resolution=None,
        )
        Attachment.objects.create(
            complaint=self.fast_res, file_name='after.jpg', content_type='image/jpeg',
            size=1024, url='/api/files/after.jpg', resolution='RESOLUTION',
        )
        ComplaintUpdate.objects.create(
            complaint=self.fast_res, from_status='IN_PROGRESS', to_status='RESOLVED',
            remark='Asphalt laid and compacted.', by_name='Officer PWD', by_role='OFFICER',
        )
        Feedback.objects.create(
            complaint=self.fast_res, citizen=self.citizen, citizen_name='Private Citizen Name',
            rating=5, comment='Quick fix!',
        )
        ComplaintUpvote.objects.create(complaint=self.fast_res, user=self.supporter)

        # Overdue CRITICAL resolution (SLA 2d, resolved in 5d) in Sanitation
        self.slow_res = Complaint.objects.create(
            title='Cleared dump', description='Garbage removed', category='GARBAGE',
            status='CLOSED', priority='CRITICAL', ward='Ward 7 — Hadapsar',
            citizen=self.citizen, department=self.san, resolved_at=now,
        )
        Complaint.objects.filter(pk=self.slow_res.id).update(created_at=now - timedelta(days=5))

        # Open complaint in Ward 7 (gives Ward 7 two tickets vs Ward 1's one)
        self.open_ward7 = Complaint.objects.create(
            title='Overflowing bin', description='Still waiting', category='GARBAGE',
            status='SUBMITTED', priority='CRITICAL', ward='Ward 7 — Hadapsar',
            citizen=self.citizen, department=self.san,
        )

    def test_public_transparency_endpoint_is_accessible_without_login_and_hides_pii(self):
        # Intentionally unauthenticated request
        res = self.client.get('/api/analytics/transparency')
        self.assertEqual(res.status_code, 200)
        body = res.json()

        # Verify no citizen PII appears anywhere in payload
        raw_text = str(body)
        self.assertNotIn('secret_citizen@example.com', raw_text)
        self.assertNotIn('Private Citizen Name', raw_text)

        # Totals check: 2 resolved out of 3 (67%), 1 of 2 met SLA (50%), 1 total upvote
        self.assertEqual(body['totals']['total'], 3)
        self.assertEqual(body['totals']['resolved'], 2)
        self.assertEqual(body['totals']['slaComplianceRate'], 50)
        self.assertEqual(body['totals']['totalUpvotes'], 1)

        # Department scorecards: PWD should have 100% SLA met, SAN 0%
        depts = {d['code']: d for d in body['departmentScorecard']}
        self.assertEqual(depts['PWD']['slaComplianceRate'], 100)
        self.assertEqual(depts['PWD']['avgRating'], '5.0')
        self.assertEqual(depts['SAN']['slaComplianceRate'], 0)
        self.assertEqual(depts['SAN']['open'], 1)

        # Ward heat rankings: Ward 7 leads (1 open, 2 total) over Ward 1 (0 open, 1 total)
        wards = body['wardRankings']
        self.assertEqual(wards[0]['ward'], 'Ward 7 — Hadapsar')
        self.assertEqual(wards[0]['open'], 1)
        self.assertEqual(wards[0]['critical'], 1)

        # Before/After showcase puts fast_res with photos & resolution note
        fast_card = next(r for r in body['recentResolutions'] if r['id'] == self.fast_res.id)
        self.assertEqual(len(fast_card['beforePhotos']), 1)
        self.assertEqual(len(fast_card['afterPhotos']), 1)
        self.assertEqual(fast_card['resolutionNote'], 'Asphalt laid and compacted.')
        self.assertEqual(fast_card['rating'], 5)


class EmailAlertsAndSystemHealthTests(TestCase):
    def setUp(self):
        from datetime import timedelta
        from rest_framework.test import APIClient
        from django.utils import timezone
        from .models import Department, User, Complaint

        self.client = APIClient()
        self.dept = Department.objects.create(name='Electrical', code='ELE')
        self.admin = User.objects.create_user(
            email='sysadmin@example.com', password='pw', full_name='Sys Admin', role='ADMIN'
        )
        self.officer = User.objects.create_user(
            email='eleofficer@example.com', password='pw', full_name='Ele Officer', role='OFFICER', department=self.dept
        )
        self.citizen = User.objects.create_user(
            email='citizen_mail@example.com', password='pw', full_name='Citizen Mail', role='CITIZEN'
        )
        self.active_ticket = Complaint.objects.create(
            title='Faulty junction box', description='Sparking box', category='ELECTRICITY',
            status='IN_PROGRESS', priority='HIGH', ward='Ward 3',
            citizen=self.citizen, department=self.dept, assigned_officer=self.officer,
        )
        self.overdue_ticket = Complaint.objects.create(
            title='Dark main road', description='Lights off 6 days', category='STREETLIGHT',
            status='ASSIGNED', priority='CRITICAL', ward='Ward 3',
            citizen=self.citizen, department=self.dept, assigned_officer=self.officer,
        )
        Complaint.objects.filter(pk=self.overdue_ticket.id).update(
            created_at=timezone.now() - timedelta(days=5)
        )

    def test_resolution_sends_email_notification_to_citizen(self):
        from django.core import mail

        mail.outbox.clear()
        self.client.force_authenticate(user=self.officer)
        res = self.client.patch(
            f'/api/complaints/{self.active_ticket.id}/status',
            {'toStatus': 'RESOLVED', 'resolutionNote': 'Replaced circuit breaker cleanly.'},
            format='json',
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(mail.outbox), 1)
        sent = mail.outbox[0]
        self.assertIn(self.citizen.email, sent.to)
        self.assertIn('Resolved', sent.subject)
        self.assertIn('Replaced circuit breaker cleanly.', sent.body)

    def test_sla_breach_email_dispatch_deduplicates_and_system_health_reports_live_status(self):
        from django.core import mail

        self.client.force_authenticate(user=self.citizen)
        self.assertEqual(self.client.get('/api/system/health').status_code, 403)
        self.assertEqual(self.client.post('/api/system/sla-alerts/send', {}, format='json').status_code, 403)

        self.client.force_authenticate(user=self.admin)
        health_res = self.client.get('/api/system/health')
        self.assertEqual(health_res.status_code, 200)
        health = health_res.json()
        self.assertEqual(health['status'], 'healthy')
        self.assertEqual(health['django']['status'], 'online')
        self.assertEqual(health['database']['status'], 'connected')
        self.assertIn(health['database']['engine'], ('SQLite', 'PostgreSQL'))
        self.assertIn('model', health['gemini'])
        self.assertIn('provider', health['storage'])
        self.assertEqual(health['email']['pendingSlaBreaches'], 1)

        mail.outbox.clear()
        res_send = self.client.post('/api/system/sla-alerts/send', {}, format='json')
        self.assertEqual(res_send.status_code, 200)
        send_body = res_send.json()
        self.assertEqual(send_body['breachedCount'], 1)
        self.assertEqual(send_body['emailsSent'], 1)
        self.assertEqual(send_body['skippedCount'], 0)
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(sorted(mail.outbox[0].to), sorted([self.admin.email, self.officer.email]))
        self.assertIn('SLA BREACH', mail.outbox[0].subject)

        # Second call skips duplicate alert unless force=True
        mail.outbox.clear()
        res_again = self.client.post('/api/system/sla-alerts/send', {}, format='json')
        self.assertEqual(res_again.json()['emailsSent'], 0)
        self.assertEqual(res_again.json()['skippedCount'], 1)
        self.assertEqual(len(mail.outbox), 0)
