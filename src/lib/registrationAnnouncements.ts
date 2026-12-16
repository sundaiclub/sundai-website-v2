import { notifyEventDecision } from '@/lib/eventDecisionNotifications';
import { scheduleLumaStatusPush } from '@/lib/lumaStatusPush';

/**
 * Tells an applicant about a decision. Sundai sends its email and SMS when the
 * member's notification settings allow it. For a Luma registration, the Luma
 * guest status is updated too, and Luma sends its own email only when Sundai
 * did not, so the applicant gets one email.
 */
export async function announceRegistrationDecision(input: {
  eventId: string;
  registrationId: string;
  status: 'APPROVED' | 'WAITLISTED' | 'DECLINED';
}) {
  const result = await notifyEventDecision(input);
  const sundaiEmailed = result.email === 'sent' || result.email === 'queued';
  scheduleLumaStatusPush(input.registrationId, { sendEmail: !sundaiEmailed });
  return result;
}
