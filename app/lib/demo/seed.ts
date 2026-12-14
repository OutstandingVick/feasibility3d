/** Record the demo spills (SPL-0001…0005) into an empty spills table. */
import { DEMO_SPILLS } from "./spills";
import {
  createFieldEntry, fileFormA, listFieldEntries, saveAnalysis, setSpillSource, setSpillVolume, setStatus, withClient,
} from "../server/db";
import { methodResults } from "../quantify/results";
import { reconcile } from "../quantify/reconcile";
import { toFieldData } from "../quantify/entries";

export async function seedDemoSpills(): Promise<string[]> {
  const out: string[] = [];
  const FLOW = ["detected", "jiv", "cleanup", "closed"];
  for (const d of DEMO_SPILLS) {
    await withClient(async (client) => {
      const response = d.analysis();
      const id = await saveAnalysis(client, response, "demo-regulator", d.inputs ?? undefined);
      if (id !== d.expectedId) throw new Error(`expected ${d.expectedId}, got ${id}`);
      await setSpillSource(client, id, d.source, d.nosdra);
      if (d.nosdra) {
        // NOSDRA holds the report, so notification happened; the exact filing time is not in the record,
        // so it is recorded at the incident time with the NOSDRA ID as the reference.
        await fileFormA(client, id, "demo-regulator", `NOSDRA ${d.nosdra.nosdra_id}`, response.leak?.detected_at ?? null);
      }
      for (const e of d.entries) await createFieldEntry(client, id, e, "regulator");
      for (const s of FLOW.slice(1, FLOW.indexOf(d.status) + 1)) await setStatus(client, id, s, "demo-regulator");
      if (!response.quantification) {
        // No meter data: the headline volume is the field method's estimate.
        const entries = await listFieldEntries(client, id);
        const best = reconcile(methodResults(null, toFieldData(entries))).combined;
        if (best) {
          const u = Math.round(((best.range.high_m3 - best.range.best_m3) / best.range.best_m3) * 1000) / 10;
          await setSpillVolume(client, id, best.range.best_m3, u);
        }
      }
      out.push(`seeded ${id} (${d.source})`);
    });
  }
  return out;
}
