'use client';

import type {
  HealthLevel,
  MessagingHealth,
  SubscriberStats,
} from '@/types/delivery-stats';
import {
  ManagementAlert,
  ManagementBadge,
  ManagementSection,
  useManagementClasses,
} from '../../components/ManagementSurface';
import { percent } from '../../components/DeliveryStatsSummary';

const tone = (level: HealthLevel) =>
  level === 'critical' ? 'danger' : level === 'warning' ? 'warning' : 'success';

const precise = (value: number) => `${(value * 100).toFixed(2)}%`;

const signedCount = (value: number) =>
  value > 0
    ? `+${value.toLocaleString()}`
    : value < 0
      ? `−${Math.abs(value).toLocaleString()}`
      : '0';

export default function MessagingHealthPanel({
  health,
  subscribers,
}: {
  health: MessagingHealth;
  subscribers?: SubscriberStats;
}) {
  const classes = useManagementClasses();
  const { email, sms } = health;
  const subWindow = subscribers?.window;
  const netTone =
    !subWindow || subWindow.netChange === 0
      ? 'default'
      : subWindow.netChange > 0
        ? 'success'
        : 'danger';

  return (
    <ManagementSection
      title={`Sending health · last ${health.windowDays} days`}
      description="SES reviews the account at a 5% hard bounce rate or a 0.1% complaint rate and can pause all email."
    >
      {!health.emailEventsConfigured && (
        <div className="mb-4">
          <ManagementAlert tone="warning">
            SES delivery events are not configured for this deployment. Email
            bounces and complaints are not recorded.
          </ManagementAlert>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-lg font-bold">
              {precise(email.bounceRate)}
            </span>
            <ManagementBadge tone={tone(email.bounceLevel)}>
              {email.bounceLevel}
            </ManagementBadge>
          </div>
          <div className={`text-xs ${classes.mutedText}`}>
            Email hard bounce rate · {email.hardBounces} of {email.sent}
          </div>
        </div>
        <div>
          <div className="flex items-center gap-2">
            <span className="text-lg font-bold">
              {precise(email.complaintRate)}
            </span>
            <ManagementBadge tone={tone(email.complaintLevel)}>
              {email.complaintLevel}
            </ManagementBadge>
          </div>
          <div className={`text-xs ${classes.mutedText}`}>
            Email complaint rate · {email.complaints} of {email.sent}
          </div>
        </div>
        <div>
          <div className="text-lg font-bold">
            {percent(sms.failed, sms.sent)}
          </div>
          <div className={`text-xs ${classes.mutedText}`}>
            SMS failure rate · {sms.failed} of {sms.sent}
          </div>
        </div>
      </div>

      {subscribers && subWindow && (
        <div
          className={`mt-4 grid gap-4 border-t pt-4 sm:grid-cols-3 ${classes.border}`}
        >
          <div>
            <div
              className={`text-lg font-bold ${
                classes.isDarkMode ? 'text-emerald-400' : 'text-emerald-600'
              }`}
            >
              +{subWindow.added.toLocaleString()}
            </div>
            <div className={`text-xs ${classes.mutedText}`}>
              Subscriber growth ·{' '}
              {subscribers.currentSubscribers.toLocaleString()} active total
            </div>
          </div>
          <div>
            <div
              className={`text-lg font-bold ${
                subWindow.unsubscribed > 0
                  ? classes.isDarkMode
                    ? 'text-rose-400'
                    : 'text-rose-600'
                  : ''
              }`}
            >
              {subWindow.unsubscribed > 0
                ? `−${subWindow.unsubscribed.toLocaleString()}`
                : '0'}
            </div>
            <div className={`text-xs ${classes.mutedText}`}>
              Unsubscribes · {subWindow.emailUnsubscribed} email ·{' '}
              {subWindow.smsUnsubscribed} SMS STOP
              {subWindow.preferenceClicks > 0 &&
                ` · ${subWindow.preferenceClicks} pref clicks`}
            </div>
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-lg font-bold">
                {signedCount(subWindow.netChange)}
              </span>
              <ManagementBadge tone={netTone}>
                {subWindow.netChange > 0
                  ? 'growing'
                  : subWindow.netChange < 0
                    ? 'shrinking'
                    : 'flat'}
              </ManagementBadge>
            </div>
            <div className={`text-xs ${classes.mutedText}`}>
              Net subscriber change · email unsub rate{' '}
              {precise(
                email.sent ? subWindow.emailUnsubscribed / email.sent : 0
              )}
            </div>
          </div>
        </div>
      )}
    </ManagementSection>
  );
}
