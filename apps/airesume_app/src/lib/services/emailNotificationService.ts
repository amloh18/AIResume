import type { INotification } from '@/models/Notification';
import { enqueueCommunicationEmailIntent } from '@/lib/worker-email-client';

class EmailNotificationService {
  /**
   * Public web app never renders proprietary templates or connects to SMTP directly;
   * enqueue notification email intent for private resumebuilder-worker rendering & tracking.
   */
  async sendEmailNotification(
    notification: INotification,
    userEmail: string,
    firstName: string
  ): Promise<{ success: boolean; error?: string }> {
    const priority =
      notification.priority === 'urgent' || notification.priority === 'critical' ? 1 : 2;

    return enqueueCommunicationEmailIntent({
      category: 'notification',
      sourceType: 'notification',
      templateKey: 'notification',
      priority,
      toEmail: userEmail,
      userId: notification.userId ? String(notification.userId) : undefined,
      subjectOverride: notification.title,
      payload: {
        firstName,
        title: notification.title,
        message: notification.message,
        actionType: notification.actionType,
        actionUrl: notification.actionData?.url || notification.actionUrl || '/dashboard',
        interactive: Boolean(notification.interactive),
        priority: notification.priority,
      },
    });
  }
}

export default new EmailNotificationService();
