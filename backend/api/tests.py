import json
from unittest.mock import MagicMock, patch
from django.test import TestCase, override_settings
from rest_framework.test import APIClient
from api.models import Complaint, Department, User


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
