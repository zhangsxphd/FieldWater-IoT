import { useData } from "../api/requests.js";
import { useScope } from "../layouts/Scope.jsx";

export function useFieldSnapshot() {
  const { change, filters, catalog } = useScope();
  // A plot in an older bookmark selects the map detail only.
  const scope = new URLSearchParams(filters);
  const plot = filters.plot_id && catalog.data?.plots.find(p=>p.id===filters.plot_id);
  if (plot && (!filters.experiment_id || filters.experiment_id===plot.experiment_id)) {
    scope.delete("plot_id");
    scope.set("experiment_id",plot.experiment_id);
  }
  const search = scope.toString();
  const data = useData("/dashboard/field?overview=1&" + search, 5000, true, true);
  return { ...data, initialPlot:filters.plot_id, select: experiment_id => change({ site_id: filters.site_id, experiment_id }) };
}
