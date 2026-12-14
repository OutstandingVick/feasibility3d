import type { SpillSource } from "@/lib/types";

const LABEL: Record<SpillSource, string> = {
  simulated: "Simulated test",
  reconstruction: "Reconstruction (modelled from NOSDRA data)",
  nosdra: "NOSDRA record",
};
const SHORT: Record<SpillSource, string> = { simulated: "Simulated test", reconstruction: "Reconstruction", nosdra: "NOSDRA record" };
const TONE: Record<SpillSource, string> = {
  simulated: "bg-surface2 text-muted",
  reconstruction: "bg-info/10 text-info",
  nosdra: "bg-primary text-text",
};

/** Where a spill's data came from, with the NOSDRA ID when there is one. */
export function SourceBadge({ source = "simulated", nosdraId, short = false }: { source?: SpillSource; nosdraId?: string | null; short?: boolean }) {
  return (
    <span
      title={LABEL[source] + (nosdraId ? ` · NOSDRA ${nosdraId}` : "")}
      data-source={source}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[source]}`}
    >
      {short ? SHORT[source] : LABEL[source]}
      {nosdraId && <span className="font-mono opacity-80">#{nosdraId}</span>}
    </span>
  );
}
