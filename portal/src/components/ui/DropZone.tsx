import { useRef, useState, type DragEvent } from "react";
import { Upload } from "lucide-react";

export function DropZone({
  accept,
  multiple = false,
  disabled = false,
  label,
  hint,
  onFiles,
}: {
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  label: string;
  hint?: string;
  onFiles: (files: File[]) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!disabled) setDragging(true);
  };

  const handleDragLeave = () => {
    setDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (disabled) return;
    const dropped = Array.from(e.dataTransfer.files ?? []);
    if (dropped.length > 0 && dropped[0]) {
      onFiles(multiple ? dropped : [dropped[0]]);
    }
  };

  return (
    <div
      aria-disabled={disabled}
      className={dragging ? "oe-dropzone is-dragging" : "oe-dropzone"}
      onClick={() => !disabled && inputRef.current?.click()}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      onKeyDown={(e) => {
        if (!disabled && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      role="button"
      tabIndex={disabled ? -1 : 0}
    >
      <input
        accept={accept}
        disabled={disabled}
        hidden
        multiple={multiple}
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (picked.length > 0) {
            onFiles(picked);
          }
        }}
        ref={inputRef}
        type="file"
      />
      <Upload aria-hidden="true" className="oe-dropzone-icon" size={18} />
      <div className="oe-dropzone-label">{label}</div>
      {hint && <div className="oe-dropzone-hint">{hint}</div>}
    </div>
  );
}
