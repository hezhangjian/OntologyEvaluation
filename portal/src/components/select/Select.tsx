import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Check, ChevronDown } from "lucide-react";
import "./Select.css";

export interface SelectOption<T extends string = string> {
  label: string;
  muted?: boolean;
  value: T;
}

export interface SelectProps<T extends string = string> {
  disabled?: boolean;
  id?: string;
  onChange: (value: T) => void;
  options: readonly SelectOption<T>[];
  value: T;
}

export function Select<T extends string = string>({
  disabled = false,
  id,
  onChange,
  options,
  value,
}: SelectProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const selectedIndex = options.findIndex((option) => option.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : options[0];

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [open]);

  const openMenu = () => {
    if (disabled) {
      return;
    }
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  };

  const selectAt = (index: number) => {
    const option = options[index];
    if (!option) {
      return;
    }
    onChange(option.value);
    setOpen(false);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) {
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        openMenu();
        return;
      }
      setActiveIndex((prev) => (prev < options.length - 1 ? prev + 1 : 0));
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openMenu();
        return;
      }
      setActiveIndex((prev) => (prev > 0 ? prev - 1 : options.length - 1));
      return;
    }

    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!open) {
        openMenu();
      } else if (activeIndex >= 0) {
        selectAt(activeIndex);
      }
      return;
    }

    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="select" ref={containerRef}>
      <button
        aria-expanded={open}
        aria-haspopup="listbox"
        className={open ? "select-trigger is-open" : "select-trigger"}
        disabled={disabled}
        id={id}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleKeyDown}
        type="button"
      >
        <span
          className={
            selectedOption?.muted
              ? "select-trigger-label is-muted"
              : "select-trigger-label"
          }
        >
          {selectedOption?.label ?? ""}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={open ? "select-chevron is-open" : "select-chevron"}
          size={15}
        />
      </button>

      {open && (
        <ul className="select-menu" role="listbox">
          {options.map((option, index) => {
            const isSelected = option.value === value;
            const isActive = index === activeIndex;
            const itemClass = [
              "select-option",
              isActive ? "is-active" : "",
              isSelected ? "is-selected" : "",
              option.muted ? "is-muted" : "",
            ]
              .filter(Boolean)
              .join(" ");

            return (
              <li
                aria-selected={isSelected}
                className={itemClass}
                key={option.value || "__empty__"}
                onMouseDown={(event) => {
                  event.preventDefault();
                  selectAt(index);
                }}
                onMouseEnter={() => setActiveIndex(index)}
                role="option"
              >
                <span className="select-option-label">{option.label}</span>
                {isSelected && (
                  <Check
                    aria-hidden="true"
                    className="select-check"
                    size={14}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
