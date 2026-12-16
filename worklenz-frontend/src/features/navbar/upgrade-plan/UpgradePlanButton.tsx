import { Tooltip } from '@/shared/antd-imports';
import React, { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthService } from '@/hooks/useAuth';
import { ISUBSCRIPTION_TYPE } from '@/shared/constants';
import { getTrialDaysLeft } from '../trial-badge/getTrialDaysLeft';
import '../header.css';
import {
  ClockCircleOutlined,
  ThunderboltOutlined,
  RocketOutlined,
} from '@ant-design/icons';
// Removed PricingModal types as we now use the global UpgradePlans modal
import { fetchBillingInfo } from '@/features/admin-center/admin-center.slice';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useMixpanelTracking } from '@/hooks/useMixpanelTracking';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import {
  MixpanelBillingEvents,
  UpgradeButtonEventProps,
  PricingModalEventProps,
  UserType,
} from '@/types/mixpanel-events.types';

// PricingModal removed in favor of global UpgradePlans modal

interface UpgradePlanButtonProps {
  showModal?: boolean;
  redirectToBilling?: boolean;
}

const UpgradePlanButton: React.FC<UpgradePlanButtonProps> = ({
  showModal = false,
  redirectToBilling = true,
}) => {
  // localization
  const { t } = useTranslation('navbar');
  const { t: tCommon } = useTranslation('common');
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const authService = useAuthService();
  const [daysRemaining, setDaysRemaining] = useState<number | null>(null);
  // Local pricing modal state removed; using global UpgradePlans modal
  const [isAppSumoUser, setIsAppSumoUser] = useState(false);

  const { billingInfo } = useAppSelector(state => state.adminCenterReducer);
  const currentSession = authService.getCurrentSession();
  const { trackMixpanelEvent } = useMixpanelTracking();

  // Detect AppSumo user
  const checkAppSumoUser = useCallback(() => {
    const planName = billingInfo?.plan_name?.toLowerCase() || '';
    const subscriptionType = currentSession?.subscription_type?.toLowerCase() || '';

    // First check if user is on trial - trial users should never be considered AppSumo users
    if (currentSession?.subscription_type === 'TRIAL') {
      return false;
    }

    return (
      planName.includes('appsumo') ||
      subscriptionType.includes('appsumo') ||
      planName.includes('lifetime') ||
      subscriptionType.includes('lifetime')
    );
  }, [billingInfo, currentSession]);

  useEffect(() => {
    // Fetch billing info if not loaded
    if (!billingInfo) {
      dispatch(fetchBillingInfo());
    }
  }, [dispatch]);

  // Track upgrade button viewed
  useEffect(() => {
    if (!billingInfo) return;
    const eventProps: UpgradeButtonEventProps = {
      user_type: getUserType(),
      current_plan: billingInfo?.plan_name,
      trial_days_remaining: daysRemaining || undefined,
      is_appsumo_user: isAppSumoUser,
      team_size: billingInfo?.total_used,
      subscription_status: billingInfo?.status,
      source_location: 'navbar_button',
      badge_state: getBadgeState() as any,
      button_style: getButtonStyleType() as any,
    };
    trackMixpanelEvent(MixpanelBillingEvents.UPGRADE_BUTTON_VIEWED, eventProps);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [billingInfo, isAppSumoUser, daysRemaining]);

  useEffect(() => {
    // Check if AppSumo user
    setIsAppSumoUser(checkAppSumoUser());

    // Calculate days remaining for expirable subscription types
    const expirableTypes = [
      ISUBSCRIPTION_TYPE.TRIAL,
      ISUBSCRIPTION_TYPE.PADDLE,
      ISUBSCRIPTION_TYPE.CUSTOM,
    ];

    if (
      expirableTypes.includes(currentSession?.subscription_type as ISUBSCRIPTION_TYPE) &&
      (currentSession?.valid_till_date || currentSession?.trial_expire_date)
    ) {
      const today = new Date();
      const expireDateStr = currentSession.valid_till_date || currentSession.trial_expire_date;
      const expiryDate = new Date(expireDateStr!);
      const diffTime = expiryDate.getTime() - today.getTime();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      // Show badge if 7 days or less remaining
      if (diffDays <= 7 && diffDays >= 0) {
        setDaysRemaining(diffDays);
      } else {
        setDaysRemaining(null);
      }
    }
  }, [currentSession, billingInfo]);

  const getBadgeText = () => {
    if (daysRemaining === null) return '';
    if (daysRemaining === 0) return tCommon('license-badge-today');
    return tCommon('license-badge-days', { days: daysRemaining });
  };

  // Helper function to get user type for tracking
  const getUserType = useCallback((): UserType => {
    if (isAppSumoUser) return 'appsumo';
    if (currentSession?.subscription_type === ISUBSCRIPTION_TYPE.TRIAL) return 'trial';
    if (currentSession?.subscription_type === ISUBSCRIPTION_TYPE.FREE) return 'free';
    return 'paid';
  }, [isAppSumoUser, currentSession]);

  // Helper function to get badge state for tracking
  const getBadgeState = useCallback(() => {
    if (isAppSumoUser) return 'appsumo';
    if (daysRemaining === 0) return 'last_day';
    if (daysRemaining !== null && daysRemaining <= 7) return 'trial_expiring';
    return null;
  }, [isAppSumoUser, daysRemaining]);

  // Helper function to get button style type for tracking
  const getButtonStyleType = useCallback(() => {
    if (isAppSumoUser) return 'appsumo';
    if (daysRemaining === 0) return 'urgent';
    if (daysRemaining !== null && daysRemaining <= 3) return 'warning';
    return 'default';
  }, [isAppSumoUser, daysRemaining]);

  // Removed local PricingModal handlers; using global modal

  const trialDays = getTrialDaysLeft(currentSession);

  const button = (
    <button
      type="button"
      className={`header-trial${trialDays === 0 ? ' is-last' : trialDays !== null && trialDays <= 3 ? ' is-soon' : ''}`}
      onClick={() => {
        // Track upgrade button click
        const eventProps: UpgradeButtonEventProps = {
          user_type: getUserType(),
          current_plan: billingInfo?.plan_name,
          trial_days_remaining: daysRemaining || undefined,
          is_appsumo_user: isAppSumoUser,
          team_size: billingInfo?.total_used,
          subscription_status: billingInfo?.status,
          source_location: showModal ? 'navbar_modal' : 'navbar_redirect',
          badge_state: getBadgeState() as any,
          button_style: getButtonStyleType() as any,
        };
        trackMixpanelEvent(MixpanelBillingEvents.UPGRADE_BUTTON_CLICKED, eventProps);

        if (showModal) {
          // Open global UpgradePlans modal
          dispatch(toggleUpgradeModal());
          const modalProps: PricingModalEventProps = {
            user_type: getUserType(),
            current_plan: billingInfo?.plan_name,
            trial_days_remaining: daysRemaining || undefined,
            is_appsumo_user: isAppSumoUser,
            team_size: billingInfo?.total_used,
            subscription_status: billingInfo?.status,
            trigger_source: 'upgrade_button',
            initial_team_size: billingInfo?.total_used,
          };
          trackMixpanelEvent(MixpanelBillingEvents.PRICING_MODAL_OPENED, modalProps);
        } else if (redirectToBilling) {
          navigate('/worklenz/admin-center/billing');
        }
      }}
    >
      {trialDays !== null && (
        <span>
          {trialDays === 0
            ? tCommon('trial-badge-today')
            : tCommon('trial-badge-days', { days: trialDays })}
        </span>
      )}
      <strong>{t('upgradePlan')}</strong>
    </button>
  );

  const getTooltipContent = () => {
    if (isAppSumoUser) {
      return (
        <div style={{ textAlign: 'center' }}>
          <RocketOutlined style={{ fontSize: '16px', marginBottom: '4px' }} />
          <div>AppSumo Lifetime Deal Member</div>
          <div style={{ fontSize: '11px', opacity: 0.8, marginTop: '2px' }}>
            Upgrade to Business or Enterprise plans
          </div>
        </div>
      );
    }

    if (daysRemaining === 0) {
      return (
        <div style={{ textAlign: 'center' }}>
          <ThunderboltOutlined style={{ fontSize: '16px', marginBottom: '4px' }} />
          <div>{tCommon('license-badge-today')}</div>
          <div style={{ fontSize: '11px', opacity: 0.8, marginTop: '2px' }}>
            {t('upgradePlanTooltip')}
          </div>
        </div>
      );
    }

    if (daysRemaining !== null && daysRemaining <= 7) {
      return (
        <div style={{ textAlign: 'center' }}>
          <ClockCircleOutlined style={{ fontSize: '16px', marginBottom: '4px' }} />
          <div>{getBadgeText()}</div>
          <div style={{ fontSize: '11px', opacity: 0.8, marginTop: '2px' }}>
            {t('upgradePlanTooltip')}
          </div>
        </div>
      );
    }

    return t('upgradePlanTooltip');
  };

  return (
    <>
      {
        <Tooltip title={getTooltipContent()} placement="bottom">
          {button}
        </Tooltip>
      }

      {/* Global UpgradePlans modal is handled in layout; no local modal here */}
    </>
  );
};

export default UpgradePlanButton;

// Export types for external usage
export type { UpgradePlanButtonProps };
