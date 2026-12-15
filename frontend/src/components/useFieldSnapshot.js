import { useData } from "../api/requests.js";
import { useScope } from "../layouts/Scope.jsx";

export function useFieldSnapshot() {
  const { search, change, filters } = useScope();
  const data = useData("/dashboard/field?overview=1&" + search, 5000, true, true);
  return { ...data, select: experiment_id => change({ site_id: filters.site_id, experiment_id }) };
}
