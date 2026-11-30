'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Info } from 'lucide-react';
import styles from './page.module.css';

interface HintTooltipProps {
  label?: string;
  hint: string;
  htmlFor?: string;
  ariaLabel?: string;
}

interface OverflowChipTooltipProps {
  count: number;
  items: string[];
}

interface TooltipState {
  left: number;
  top: number;
  placement: 'top' | 'bottom';
  container: Element;
}

export default function HintTooltip({ label, hint, htmlFor, ariaLabel }: HintTooltipProps) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const tooltipId = useId();
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  const show = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const tooltipWidth = Math.min(304, window.innerWidth - 24);
    const left = Math.min(
      Math.max(12, rect.left),
      window.innerWidth - tooltipWidth - 12
    );
    const showAbove = rect.top > 96;
    const container = el.closest('dialog') ?? document.body;
    setTooltip({
      left,
      top: showAbove ? rect.top - 8 : rect.bottom + 8,
      placement: showAbove ? 'top' : 'bottom',
      container,
    });
  }, []);

  const hide = useCallback(() => {
    setTooltip(null);
  }, []);

  useEffect(() => {
    if (!tooltip) return;
    const handleDismiss = () => setTooltip(null);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTooltip(null);
    };
    window.addEventListener('scroll', handleDismiss, true);
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('scroll', handleDismiss, true);
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [tooltip]);

  return (
    <span
      ref={triggerRef}
      tabIndex={0}
      className={styles.tooltipTrigger}
      aria-label={!label ? ariaLabel : undefined}
      aria-describedby={tooltip ? tooltipId : undefined}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      {label ? (
        htmlFor ? (
          <label htmlFor={htmlFor} className={styles.tooltipLabel}>
            {label}
          </label>
        ) : (
          <span>{label}</span>
        )
      ) : null}
      <Info size={13} className={styles.tooltipIcon} aria-hidden="true" />
      {tooltip &&
        createPortal(
          <span
            id={tooltipId}
            role="tooltip"
            className={`${styles.tooltipBubble} ${
              tooltip.placement === 'top' ? styles.tooltipTop : styles.tooltipBottom
            }`}
            style={{ left: `${tooltip.left}px`, top: `${tooltip.top}px` }}
          >
            {hint}
          </span>,
          tooltip.container
        )}
    </span>
  );
}

export function OverflowChipTooltip({ count, items }: OverflowChipTooltipProps) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const tooltipId = useId();
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  const show = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const tooltipWidth = Math.min(260, window.innerWidth - 24);
    const left = Math.min(
      Math.max(12, rect.left),
      window.innerWidth - tooltipWidth - 12
    );
    const showAbove = rect.top > 120;
    const container = el.closest('dialog') ?? document.body;
    setTooltip({
      left,
      top: showAbove ? rect.top - 8 : rect.bottom + 8,
      placement: showAbove ? 'top' : 'bottom',
      container,
    });
  }, []);

  const hide = useCallback(() => {
    setTooltip(null);
  }, []);

  useEffect(() => {
    if (!tooltip) return;
    const handleDismiss = () => setTooltip(null);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTooltip(null);
    };
    window.addEventListener('scroll', handleDismiss, true);
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('scroll', handleDismiss, true);
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [tooltip]);

  return (
    <span
      ref={triggerRef}
      tabIndex={0}
      className={`${styles.codeChip} ${styles.codeChipMuted} ${styles.overflowChip}`}
      aria-describedby={tooltip ? tooltipId : undefined}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
    >
      +{count}
      {tooltip &&
        createPortal(
          <span
            id={tooltipId}
            role="tooltip"
            className={`${styles.tooltipBubble} ${styles.tooltipMonoList} ${
              tooltip.placement === 'top' ? styles.tooltipTop : styles.tooltipBottom
            }`}
            style={{ left: `${tooltip.left}px`, top: `${tooltip.top}px` }}
          >
            {items.map((item) => (
              <span key={item} className={styles.tooltipMonoItem}>
                {item}
              </span>
            ))}
          </span>,
          tooltip.container
        )}
    </span>
  );
}
