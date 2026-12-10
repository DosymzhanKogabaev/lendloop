"use client";

import { useId, useState, type FormEvent } from "react";
import { errorMessage } from "@/lib/errors";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  CONDITIONS,
  CONDITION_LABELS,
  type ToolCategory,
  type ToolCondition,
} from "@/lib/labels";
import { Button, ErrorText, Field, inputClass } from "./ui";

export type ToolInput = {
  name: string;
  category: ToolCategory;
  condition: ToolCondition;
  description: string;
};

const EMPTY: ToolInput = { name: "", category: "power_tools", condition: "good", description: "" };

export function ToolForm({
  initial = EMPTY,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: ToolInput;
  submitLabel: string;
  onSubmit: (values: ToolInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const id = useId();
  const [values, setValues] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await onSubmit(values);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <Field label="Name" htmlFor={`${id}-name`}>
        <input
          id={`${id}-name`}
          className={inputClass}
          value={values.name}
          onChange={(e) => setValues((v) => ({ ...v, name: e.target.value }))}
          maxLength={80}
          placeholder="Cordless drill"
          required
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Category" htmlFor={`${id}-category`}>
          <select
            id={`${id}-category`}
            className={inputClass}
            value={values.category}
            onChange={(e) => setValues((v) => ({ ...v, category: e.target.value as ToolCategory }))}
          >
            {CATEGORIES.map((category) => (
              <option key={category} value={category}>
                {CATEGORY_LABELS[category]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Condition" htmlFor={`${id}-condition`}>
          <select
            id={`${id}-condition`}
            className={inputClass}
            value={values.condition}
            onChange={(e) => setValues((v) => ({ ...v, condition: e.target.value as ToolCondition }))}
          >
            {CONDITIONS.map((condition) => (
              <option key={condition} value={condition}>
                {CONDITION_LABELS[condition]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field
        label="Description"
        htmlFor={`${id}-description`}
        hint="Optional. What's included, and anything a borrower should know."
      >
        <textarea
          id={`${id}-description`}
          className={inputClass}
          rows={3}
          maxLength={500}
          value={values.description}
          onChange={(e) => setValues((v) => ({ ...v, description: e.target.value }))}
          placeholder="Two batteries and a charger. Bits not included."
        />
      </Field>
      {error && <ErrorText>{error}</ErrorText>}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
