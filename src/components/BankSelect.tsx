import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { BANK_OPTIONS } from '../constants/defaultData';
import { getRuntimePreferences } from '../lib/preferences';
import { advanceBankTypeahead, type BankTypeaheadState } from '../utils/bankTypeahead';

interface BankSelectProps {
  value: string;
  onValueChange: (code: string) => void;
  className?: string;
  required?: boolean;
}

/** App-owned listbox: native select popups can swallow typeahead key events. */
export function BankSelect({ value, onValueChange, className, required = false }: BankSelectProps) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState('');
  const [position, setPosition] = useState({ top: 0, left: 0, width: 0, maxHeight: 280 });
  const search = useRef<BankTypeaheadState>({ query: '', typedAt: 0 });
  const resetSearch = () => { search.current = { query: '', typedAt: 0 }; };
  const isEnglish = getRuntimePreferences().language === 'en';
  const placeholder = isEnglish ? 'Select a bank' : 'Chọn ngân hàng';
  const options = [{ code: '', shortName: placeholder }, ...BANK_OPTIONS];
  const selected = BANK_OPTIONS.find(bank => bank.code === value);
  const close = () => { setOpen(false); resetSearch(); };
  const show = () => { resetSearch(); setActive(value); setOpen(true); };
  const choose = (code: string) => {
    if (code !== '' && !BANK_OPTIONS.some(bank => bank.code === code)) return;
    onValueChange(code);
    close();
    trigger.current?.focus();
  };

  useLayoutEffect(() => {
    if (!open) return;
    const reposition = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const below = window.innerHeight - rect.bottom - 8;
      const above = rect.top - 8;
      const upwards = below < 180 && above > below;
      const maxHeight = Math.max(0, Math.min(280, window.innerHeight - 16, upwards ? above - 4 : below - 4));
      const width = Math.min(rect.width, window.innerWidth - 16);
      const desiredTop = upwards ? rect.top - maxHeight - 4 : rect.bottom + 4;
      setPosition({ top: Math.max(8, Math.min(desiredTop, window.innerHeight - maxHeight - 8)),
        left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), width, maxHeight });
    };
    reposition();
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!trigger.current?.contains(target) && !list.current?.contains(target)) close();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !list.current) return;
    const option = list.current.querySelector<HTMLElement>('[data-active="true"]');
    if (!option) return;
    const top = option.offsetTop;
    const bottom = top + option.offsetHeight;
    if (top < list.current.scrollTop) list.current.scrollTop = top;
    else if (bottom > list.current.scrollTop + list.current.clientHeight) list.current.scrollTop = bottom - list.current.clientHeight;
  }, [active, open, position.maxHeight]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      if (open) { event.preventDefault(); event.stopPropagation(); close(); }
      return;
    }
    if (event.key === 'Tab') { close(); return; }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (open) choose(active); else show();
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      resetSearch();
      const currentIndex = options.findIndex(bank => bank.code === (open ? active : value));
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
        : event.key === 'ArrowDown' ? (currentIndex + 1) % options.length
        : (currentIndex <= 0 ? options.length : currentIndex) - 1;
      setActive(options[index].code);
      setOpen(true);
      return;
    }
    if (event.key.length === 1 && /^[\p{L}\p{N}]$/u.test(event.key)) {
      event.preventDefault();
      const result = advanceBankTypeahead(search.current, event.key, open ? active : value, Date.now());
      search.current = result.state;
      if (result.code) {
        setActive(result.code);
        if (!open) onValueChange(result.code);
      }
    }
  };

  return <>
    <button ref={trigger} type="button" role="combobox" aria-haspopup="listbox"
      aria-required={required}
      aria-label={isEnglish ? 'Bank' : 'Ngân hàng'} aria-expanded={open}
      aria-controls={open ? id : undefined} aria-activedescendant={open ? `${id}-${active || 'empty'}` : undefined}
      className={`${className || ''} bank-select-trigger`} onKeyDown={handleKeyDown}
      onBlur={() => { close(); }}
      onClick={() => {
        resetSearch();
        if (open) close(); else show();
      }}>
      <span className="min-w-0 truncate">{selected?.shortName || placeholder}</span>
      <ChevronDown size={16} aria-hidden="true" className="shrink-0" />
    </button>
    {open && createPortal(<ul ref={list} id={id} role="listbox" aria-label={isEnglish ? 'Banks' : 'Danh sách ngân hàng'}
      className="bank-select-list" style={position} onMouseDown={event => event.preventDefault()}>
      {options.map(bank => <li key={bank.code} id={`${id}-${bank.code || 'empty'}`} role="option"
        aria-selected={value === bank.code} data-active={active === bank.code} data-bank-code={bank.code}
        className="bank-select-option" onClick={() => choose(bank.code)}>
        <span>{bank.shortName}</span>{value === bank.code && <Check size={16} aria-hidden="true" />}
      </li>)}
    </ul>, document.body)}
  </>;
}
