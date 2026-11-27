import React, { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '../lib/utils';

interface FocusTagsInputProps {
  tags: string[];
  onChange: (nextTags: string[]) => void;
  placeholder?: string;
  maxTags?: number;
  maxTagLength?: number;
  className?: string;
}

export default function FocusTagsInput({
  tags,
  onChange,
  placeholder = 'Type a focus area and press comma...',
  maxTags = 8,
  maxTagLength = 36,
  className,
}: FocusTagsInputProps) {
  const [inputValue, setInputValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const commitTags = (candidates: string[]) => {
    if (candidates.length === 0) return;
    const next = [...tags];
    const seen = new Set(next.map((t) => t.toLowerCase()));
    let changed = false;

    for (const raw of candidates) {
      if (next.length >= maxTags) break;
      const cleaned = raw.trim().slice(0, maxTagLength);
      if (!cleaned) continue;
      const lower = cleaned.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      next.push(cleaned);
      changed = true;
    }

    if (changed) {
      onChange(next);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    if (val.includes(',')) {
      const parts = val.split(',');
      const isMultiPaste = val.length - inputValue.length > 2 && parts.length >= 2;
      if (isMultiPaste) {
        commitTags(parts);
        setInputValue('');
      } else {
        const trailing = parts.pop() || '';
        commitTags(parts);
        setInputValue(trailing.trimStart());
      }
      return;
    }
    setInputValue(val);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      if (inputValue.trim()) {
        commitTags(inputValue.split(','));
        setInputValue('');
      }
    } else if (e.key === 'Backspace' && !inputValue && tags.length > 0) {
      e.preventDefault();
      onChange(tags.slice(0, -1));
    }
  };

  const handleBlur = () => {
    if (inputValue.trim()) {
      commitTags(inputValue.split(','));
      setInputValue('');
    }
  };

  const removeTag = (indexToRemove: number) => {
    onChange(tags.filter((_, idx) => idx !== indexToRemove));
  };

  return (
    <div
      onClick={() => inputRef.current?.focus()}
      className={cn(
        'min-h-[44px] w-full px-3 py-2 bg-white border border-neutral-200 rounded-xl flex flex-wrap items-center gap-1.5 cursor-text focus-within:ring-1 focus-within:ring-emerald-700/50 focus-within:border-emerald-700/50 transition-colors',
        className
      )}
    >
      {tags.map((tag, idx) => (
        <span
          key={`${tag.toLowerCase()}-${idx}`}
          className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full bg-stone-100 border border-neutral-200/80 text-xs font-medium text-slate-800 whitespace-nowrap max-w-full"
        >
          <span className="truncate">{tag}</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              removeTag(idx);
            }}
            aria-label={`Remove ${tag}`}
            className="w-4 h-4 rounded-full hover:bg-neutral-200/80 text-slate-500 hover:text-slate-900 flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X size={11} />
          </button>
        </span>
      ))}

      {tags.length < maxTags && (
        <input
          ref={inputRef}
          type="text"
          value={inputValue}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
          maxLength={maxTagLength + 20}
          placeholder={tags.length === 0 ? placeholder : 'Add another...'}
          className="flex-1 min-w-[130px] py-0.5 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
        />
      )}
    </div>
  );
}
