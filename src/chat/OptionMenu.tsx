import { useRef, useState } from "react";
import { Icon, type IconName } from "../icons";
import { useDismiss } from "./useDismiss";

interface OptionMenuProps<T extends string> {
  icon: IconName;
  ariaLabel: string;
  value: T;
  options: { value: T; label: string; description?: string }[];
  onChange: (value: T) => void;
}

export function OptionMenu<T extends string>({
  icon,
  ariaLabel,
  value,
  options,
  onChange,
}: OptionMenuProps<T>) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useDismiss(open, root, () => setOpen(false));
  const current = options.find((option) => option.value === value);

  return (
    <div className="option-wrap" ref={root}>
      <button
        type="button"
        className="model-trigger option-trigger"
        title={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((next) => !next)}
      >
        <Icon name={icon} size={14} />
        <span className="trigger-label option-label">{current?.label}</span>
        <span className="chevron">
          <Icon name="chevronDown" size={14} />
        </span>
      </button>
      {open && (
        <div className="option-pop" role="listbox" aria-label={ariaLabel}>
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === value}
              className="model-row"
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
            >
              <span className="model-row-text">
                <span className="model-row-name">{option.label}</span>
                {option.description && <span className="model-row-desc">{option.description}</span>}
              </span>
              {option.value === value && (
                <span className="model-row-check">
                  <Icon name="check" size={15} />
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
