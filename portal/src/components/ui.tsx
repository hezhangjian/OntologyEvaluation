import {
  Button,
  Card,
  Chip,
  Input,
  Label,
  Table,
  TextArea,
  TextField,
} from "@heroui/react";

export {
  Button,
  Card,
  Chip,
  Input,
  Label,
  Table,
  TextArea,
  TextField,
};

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h2 className="font-serif text-3xl tracking-tight text-zinc-900">
          {title}
        </h2>
        <p className="mt-1 max-w-2xl text-sm leading-relaxed text-zinc-600">
          {description}
        </p>
      </div>
      {action}
    </div>
  );
}

export function GradeChip({ grade }: { grade: string }) {
  const tone: Record<string, string> = {
    correct: "bg-emerald-100 text-emerald-900",
    partial: "bg-amber-100 text-amber-900",
    wrong: "bg-rose-100 text-rose-900",
    unanswered: "bg-zinc-200 text-zinc-700",
    pending_human: "bg-sky-100 text-sky-900",
  };
  return (
    <span
      className={[
        "inline-flex rounded-md px-2 py-0.5 text-xs font-medium",
        tone[grade] ?? "bg-zinc-100 text-zinc-700",
      ].join(" ")}
    >
      {grade}
    </span>
  );
}

export function StatusChip({ status }: { status: string }) {
  return (
    <Chip size="sm" variant="soft">
      <Chip.Label>{status}</Chip.Label>
    </Chip>
  );
}
