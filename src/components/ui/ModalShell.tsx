import React from 'react';
import { AnimatePresence, motion } from 'motion/react';

export interface ModalShellProps {
  isOpen?: boolean;
  onClose?: () => void;
  children: React.ReactNode;
  zIndexClass?: string;
  backdropClassName?: string;
  align?: 'center' | 'right';
  animate?: boolean;
}

export const ModalShell: React.FC<ModalShellProps> = ({
  isOpen = true,
  onClose,
  children,
  zIndexClass = 'z-50',
  backdropClassName = 'bg-slate-900/60 backdrop-blur-sm',
  align = 'center',
  animate = true,
}) => {
  const containerClasses =
    align === 'right'
      ? `fixed inset-0 ${zIndexClass} flex justify-end ${backdropClassName}`
      : `fixed inset-0 ${zIndexClass} flex items-center justify-center p-4 overflow-y-auto ${backdropClassName}`;

  const content = isOpen ? (
    <div
      className={containerClasses}
      onClick={(e) => {
        if (onClose && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      {children}
    </div>
  ) : null;

  if (!animate) return content;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className={containerClasses}
          onClick={(e) => {
            if (onClose && e.target === e.currentTarget) {
              onClose();
            }
          }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default ModalShell;
