import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../lib/utils';

export interface DropdownOption {
  value: string;
  label: string;
  sublabel?: string;
  icon?: React.ReactNode;
}

interface CustomDropdownProps {
  options: DropdownOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  isBright?: boolean;
  className?: string;
  id?: string;
}

export default function CustomDropdown({
  options,
  value,
  onChange,
  placeholder = 'Select an option',
  disabled = false,
  compact = false,
  isBright = true,
  className,
  id
}: CustomDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedOption = options.find((opt) => opt.value === value);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className={cn("relative w-full", className)} id={id}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setIsOpen(!isOpen)}
        className={cn(
          "w-full text-left flex items-center justify-between transition-colors cursor-pointer select-none border",
          compact ? "min-h-[34px] px-2.5 py-1.5 rounded-lg gap-2" : "min-h-[48px] px-3.5 py-2.5 rounded-xl gap-3",
          isBright
            ? isOpen
              ? "bg-white border-[#5B2E91]/40 ring-1 ring-[#5B2E91]/30 shadow-xs"
              : "bg-[#FAF8FD] border-[#EAE5F3] hover:bg-[#F5F1FC]"
            : isOpen
              ? "bg-[#25242E] border-[#A78BFA]/50 ring-1 ring-[#A78BFA]/30 text-white shadow-xs"
              : "bg-[#25242E] border-white/10 hover:bg-[#2E2D38] text-white",
          disabled && "opacity-50 cursor-not-allowed"
        )}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {selectedOption?.icon && (
            <span className={cn("shrink-0", isBright ? "text-[#6E677D]" : "text-white/60")}>{selectedOption.icon}</span>
          )}
          <div className="min-w-0 flex-1">
            <span className={cn("block text-sm font-medium truncate", isBright ? "text-[#1E1A2B]" : "text-white")}>
              {selectedOption?.label || placeholder}
            </span>
            {selectedOption?.sublabel && (
              <span className={cn("block text-xs truncate", isBright ? "text-[#6E677D]" : "text-white/55")}>
                {selectedOption.sublabel}
              </span>
            )}
          </div>
        </div>
        <ChevronDown
          size={18}
          className={cn(
            "shrink-0 transition-transform duration-150",
            isBright ? "text-[#6E677D]" : "text-white/60",
            isOpen && (isBright ? "rotate-180 text-[#5B2E91]" : "rotate-180 text-[#A78BFA]")
          )}
        />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            className={cn(
              "absolute left-0 right-0 top-full mt-1.5 rounded-xl shadow-xl border z-50 max-h-60 overflow-y-auto custom-scroll p-1",
              isBright ? "bg-white border-[#EAE5F3]" : "bg-[#25242E] border-white/10"
            )}
          >
            {options.length === 0 ? (
              <div className={cn("px-3.5 py-3 text-xs text-center", isBright ? "text-[#6E677D]" : "text-white/55")}>
                No options available
              </div>
            ) : (
              options.map((option) => {
                const isSelected = option.value === value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => {
                      onChange(option.value);
                      setIsOpen(false);
                    }}
                    className={cn(
                      "w-full text-left px-3 py-2.5 rounded-xl text-sm flex items-center justify-between gap-2.5 transition-colors cursor-pointer",
                      isBright
                        ? isSelected
                          ? "bg-[#F5F1FC] text-[#5B2E91] font-medium"
                          : "text-[#1E1A2B] hover:bg-[#FAF8FD]"
                        : isSelected
                          ? "bg-[#5B2E91]/25 text-white font-medium"
                          : "text-white/85 hover:bg-white/10"
                    )}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      {option.icon && (
                        <span className={cn("shrink-0", isSelected ? (isBright ? "text-[#5B2E91]" : "text-[#A78BFA]") : (isBright ? "text-[#9890A8]" : "text-white/50"))}>
                          {option.icon}
                        </span>
                      )}
                      <div className="min-w-0 flex-1">
                        <span className="block truncate">{option.label}</span>
                        {option.sublabel && (
                          <span className={cn("block text-[11px] truncate", isBright ? "text-[#6E677D]" : "text-white/50")}>
                            {option.sublabel}
                          </span>
                        )}
                      </div>
                    </div>
                    {isSelected && (
                      <Check size={16} className={cn("shrink-0", isBright ? "text-[#5B2E91]" : "text-[#A78BFA]")} />
                    )}
                  </button>
                );
              })
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
