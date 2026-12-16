import React from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { Drawer } from '@/shared/antd-imports';
import { useMobileNavVars } from './useMobileNavVars';
import './mobile-nav.css';

interface MobileSheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

/** Phones only: a list that slides up from the bottom. Its rows are `mobile-nav-sheet__row`. */
const MobileSheet: React.FC<MobileSheetProps> = ({ open, title, onClose, children }) => {
  const { t } = useTranslation('mobile-nav');
  const vars = useMobileNavVars();

  return (
    <Drawer
      open={open}
      placement="bottom"
      height="auto"
      closable={false}
      rootClassName="mobile-nav-sheet"
      styles={{ body: { padding: 0 } }}
      onClose={onClose}
    >
      <div style={vars}>
        <div className="mobile-nav-sheet__header">
          <h2>{title}</h2>
          <button
            type="button"
            className="mobile-nav-sheet__close"
            aria-label={t('close', { defaultValue: 'Close' })}
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </Drawer>
  );
};

export default MobileSheet;
