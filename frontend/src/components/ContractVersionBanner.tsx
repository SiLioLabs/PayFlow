import React from 'react';
import { useTranslation } from 'react-i18next';

export type ContractVersionCompatibility =
  | 'compatible'
  | 'minor-mismatch'
  | 'incompatible-major';

export interface ContractVersionBannerProps {
  compatibility: ContractVersionCompatibility;
  actualVersion: string;
  supportedVersion: string;
  onDismiss: () => void;
}

export const ContractVersionBanner: React.FC<ContractVersionBannerProps> = ({
  compatibility,
  actualVersion,
  supportedVersion,
  onDismiss,
}) => {
  const { t } = useTranslation();

  if (compatibility === 'compatible') {
    return null;
  }

  const isBlocking = compatibility === 'incompatible-major';

  const containerStyle: React.CSSProperties = isBlocking
    ? {
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(0, 0, 0, 0.5)',
      }
    : {
        position: 'relative',
        width: '100%',
      };

  const bannerStyle: React.CSSProperties = isBlocking
    ? {
        maxWidth: '32rem',
        margin: '1rem',
        padding: '1.5rem',
        borderRadius: '0.5rem',
        border: '2px solid #b91c1c',
        backgroundColor: '#fef2f2',
        color: '#7f1d1d',
        boxShadow: '0 10px 25px rgba(0, 0, 0, 0.25)',
      }
    : {
        margin: '0.5rem 0',
        padding: '0.75rem 1rem',
        borderRadius: '0.375rem',
        border: '1px solid #d97706',
        backgroundColor: '#fffbeb',
        color: '#78350f',
      };

  const title = isBlocking
    ? t('contractVersion.incompatibleMajorTitle', {
        defaultValue: 'Incompatible contract version',
      })
    : t('contractVersion.minorMismatchTitle', {
        defaultValue: 'Contract version mismatch',
      });

  const message = isBlocking
    ? t('contractVersion.incompatibleMajorMessage', {
        actualVersion,
        supportedVersion,
        defaultValue:
          'This UI supports contract version {{supportedVersion}}, but the connected contract reports version {{actualVersion}}. Major versions are incompatible; please use a matching UI build or contract.',
      })
    : t('contractVersion.minorMismatchMessage', {
        actualVersion,
        supportedVersion,
        defaultValue:
          'This UI supports contract version {{supportedVersion}}, but the connected contract reports version {{actualVersion}}. Some features may behave unexpectedly.',
      });

  const dismissLabel = t('contractVersion.dismiss', {
    defaultValue: 'Dismiss',
  });

  return (
    <div style={containerStyle}>
      <div
        role={isBlocking ? 'alert' : 'status'}
        aria-live={isBlocking ? 'assertive' : 'polite'}
        data-testid={
          isBlocking
            ? 'contract-version-banner-blocking'
            : 'contract-version-banner-warning'
        }
        style={bannerStyle}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '1rem',
          }}
        >
          <div>
            <strong style={{ display: 'block', marginBottom: '0.25rem' }}>
              {title}
            </strong>
            <span>{message}</span>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label={dismissLabel}
            data-testid="contract-version-banner-dismiss"
            style={{
              flexShrink: 0,
              padding: '0.25rem 0.5rem',
              borderRadius: '0.25rem',
              border: '1px solid currentColor',
              backgroundColor: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
            }}
          >
            {dismissLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ContractVersionBanner;