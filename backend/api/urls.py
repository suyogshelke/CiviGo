from django.urls import path
from . import views

urlpatterns = [
    path('auth/login', views.login),
    path('auth/register', views.register),
    path('auth/me', views.get_me),
    
    path('departments', views.departments),
    path('departments/<int:pk>', views.update_department),
    
    path('users/me', views.update_me),
    path('users/me/password', views.update_password),
    path('users', views.users_list),
    path('users/<int:pk>/active', views.toggle_user_active),
    path('users/officers', views.create_officer),
    path('users/officers/<int:pk>', views.update_officer),
    
    path('complaints', views.complaints),
    path('complaints/nearby', views.nearby_complaints),
    path('complaints/bulk-action', views.bulk_complaint_action),
    path('complaints/<int:pk>', views.complaint_detail),
    path('complaints/<int:pk>/status', views.update_complaint_status),
    path('complaints/<int:pk>/priority', views.update_complaint_priority),
    path('complaints/<int:pk>/assign', views.assign_complaint),
    path('complaints/<int:pk>/auto-assign', views.auto_assign_complaint),
    path('complaints/<int:pk>/feedback', views.submit_feedback),
    path('complaints/<int:pk>/upvote', views.toggle_complaint_upvote),
    path('complaints/<int:pk>/comment', views.add_complaint_comment),
    path('complaints/<int:pk>/reopen', views.reopen_complaint),
    
    path('analytics/transparency', views.analytics_transparency),
    path('analytics/overview', views.analytics_overview),
    path('analytics/officer', views.analytics_officer),
    path('analytics/citizen', views.analytics_citizen),

    path('assistant/chat', views.assistant_chat),

    path('notifications', views.notifications_list),
    path('notifications/read', views.notifications_mark_read),
    path('system/dispatch-settings', views.dispatch_settings),
    path('system/health', views.system_health),
    path('system/sla-alerts/send', views.send_sla_alerts),
]
