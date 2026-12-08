'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import Input, { type InputProps } from './input';
import styles from './auth-page.module.css';

export function AuthPasswordInput({ label, visibilityLabel = label.toLowerCase(), disabled, ...props }:
  Omit<InputProps, 'type' | 'error' | 'label'> & { label: string; visibilityLabel?: string }) {
  const [visible, setVisible] = useState(false);

  return (
    <div className={styles.passwordField}>
      <Input {...props} label={label} type={visible ? 'text' : 'password'} disabled={disabled} />
      <button type="button" className={styles.reveal} disabled={disabled}
        aria-label={`${visible ? 'Ocultar' : 'Mostrar'} ${visibilityLabel}`} onClick={() => setVisible(value => !value)}>
        {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </div>
  );
}
