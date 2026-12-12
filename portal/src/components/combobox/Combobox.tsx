import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Check, ChevronDown } from "lucide-react";
import "./Combobox.css";

export interface ComboboxOption {
  description?: string;
  value: string;
}

export interface ComboboxProps {
  disabled?: boolean;
  id: string;
  maxLength?: number;
  noMatchLabel: string;
  onChange: (value: string) => void;
  options: readonly ComboboxOption[];
  placeholder?: string;
  required?: boolean;
  toggleLabel: string;
  value: string;
}

export function Combobox({
  disabled = false,
  id,
  maxLength,
  noMatchLabel,
  onChange,
  options,
  placeholder,
  required = false,
  toggleLabel,
  value,
}: ComboboxProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [isFiltering, setIsFiltering] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const normalizedQuery = value.trim().toLowerCase();

  const filteredOptions = useMemo(() => {
    if (!isFiltering || !normalizedQuery) {
      return options;
    }
    return options.filter((option) => {
      const optionValue = option.value.toLowerCase();
      const description = (option.description ?? "").toLowerCase();
      return (
        optionValue.includes(normalizedQuery) ||
        description.includes(normalizedQuery)
      );
    });
  }, [isFiltering, normalizedQuery, options]);

  const closeMenu = () => {
    setOpen(false);
    setIsFiltering(false);
    setActiveIndex(-1);
  };

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        closeMenu();
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [open]);

  useEffect(() => {
    setActiveIndex(-1);
  }, [filteredOptions]);

  useEffect(() => {
    if (!open || activeIndex < 0 || !listboxRef.current) {
      return;
    }
    const optionElement = listboxRef.current.querySelector<HTMLElement>(
      `[data-option-index="${activeIndex}"]`,
    );
    optionElement?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  const hasOptions = options.length > 0 && !disabled;
  const listboxId = `${id}-listbox`;
  const activeOptionId =
    hasOptions && open && activeIndex >= 0
      ? `${id}-option-${activeIndex}`
      : undefined;

  const selectOption = (nextValue: string) => {
    onChange(nextValue);
    closeMenu();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!hasOptions) {
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(0);
      } else if (filteredOptions.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filteredOptions.length);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIndex(filteredOptions.length - 1);
      } else if (filteredOptions.length > 0) {
        setActiveIndex((prev) =>
          prev <= 0 ? filteredOptions.length - 1 : prev - 1,
        );
      }
    } else if (event.key === "Enter" && open && activeIndex >= 0) {
      const selected = filteredOptions[activeIndex];
      if (selected) {
        event.preventDefault();
        selectOption(selected.value);
      }
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      closeMenu();
    }
  };

  return (
    <div className="combobox" ref={containerRef}>
      <div className="combobox-input-wrapper">
        <input
          aria-activedescendant={activeOptionId}
          aria-autocomplete="list"
          aria-controls={hasOptions && open ? listboxId : undefined}
          aria-expanded={hasOptions ? open : undefined}
          autoComplete="off"
          className={
            hasOptions ? "combobox-input has-toggle" : "combobox-input"
          }
          disabled={disabled}
          id={id}
          maxLength={maxLength}
          onChange={(event) => {
            onChange(event.target.value);
            if (hasOptions) {
              setIsFiltering(true);
              setOpen(true);
            }
          }}
          onFocus={() => {
            if (hasOptions) {
              setIsFiltering(false);
              setOpen(true);
            }
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          required={required}
          role="combobox"
          type="text"
          value={value}
        />
        {hasOptions && (
          <button
            aria-label={toggleLabel}
            className="combobox-toggle"
            onClick={() => {
              if (open) {
                closeMenu();
              } else {
                setIsFiltering(false);
                setOpen(true);
              }
            }}
            tabIndex={-1}
            type="button"
          >
            <ChevronDown
              aria-hidden="true"
              className={
                open ? "combobox-chevron is-open" : "combobox-chevron"
              }
              size={15}
            />
          </button>
        )}
      </div>

      {hasOptions && open && (
        <ul
          className="combobox-menu"
          id={listboxId}
          ref={listboxRef}
          role="listbox"
        >
          {filteredOptions.length === 0 ? (
            <li className="combobox-empty">{noMatchLabel}</li>
          ) : (
            filteredOptions.map((option, index) => {
              const isSelected = option.value === value.trim();
              const isActive = index === activeIndex;
              return (
                <li
                  aria-selected={isSelected}
                  className={`combobox-option${isActive ? " is-active" : ""}${isSelected ? " is-selected" : ""}`}
                  data-option-index={index}
                  id={`${id}-option-${index}`}
                  key={option.value}
                  onMouseDown={(event) => {
                    // Prevent input blur before selection completes.
                    event.preventDefault();
                    selectOption(option.value);
                  }}
                  onMouseEnter={() => setActiveIndex(index)}
                  role="option"
                >
                  <div className="combobox-option-text">
                    <span className="combobox-option-value">
                      {option.value}
                    </span>
                    {option.description &&
                      option.description !== option.value && (
                        <span className="combobox-option-description">
                          {option.description}
                        </span>
                      )}
                  </div>
                  {isSelected && (
                    <Check
                      aria-hidden="true"
                      className="combobox-check"
                      size={14}
                    />
                  )}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
