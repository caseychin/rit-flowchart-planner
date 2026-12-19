import type { ProgramSummary } from "@/lib/catalog/queries";
import { createFlowchart } from "./actions";

export function NewFlowchartForm({ programs }: { programs: ProgramSummary[] }) {
  return (
    <form action={createFlowchart} className="flex flex-wrap gap-2">
      <input
        type="text"
        name="name"
        required
        placeholder="Flowchart name"
        aria-label="Flowchart name"
        className="rounded border border-black/10 px-3 py-2 text-sm dark:border-white/20"
      />
      <select
        name="programId"
        defaultValue=""
        aria-label="Start from program"
        className="rounded border border-black/10 bg-background px-3 py-2 text-sm dark:border-white/20"
      >
        <option value="">Start blank</option>
        {programs.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.catalogYear})
          </option>
        ))}
      </select>
      <button
        type="submit"
        className="rounded bg-foreground px-4 py-2 text-sm text-background"
      >
        Create
      </button>
    </form>
  );
}
