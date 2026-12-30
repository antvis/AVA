function computeDurationMinutes(startIso, endIso) {
  if (!startIso || !endIso) return null;
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return null;
  return (endMs - startMs) / 60_000;
}

function utcYearMonth(iso) {
  return new Date(Date.parse(iso)).toISOString().slice(0, 7);
}

// All questions run on the same loaded snapshot. Reference SQL and independent
// raw-JSON expectations are verified against each other and against ava.analyze().
export const cases = [
  {
    id: 'incident-sla-mttr-by-impact',
    question:
      'Using all rows of the incidents table in this snapshot, summarize incident SLA and MTTR metrics for each impact level. Return columns: impact (as text), incident_count (integer total rows), resolved_count (integer rows where status = \'resolved\'), total_updates (BIGINT sum of update_count), total_affected_components (BIGINT sum of affected_component_count), avg_duration_minutes (unrounded average of non-null duration_minutes), and max_duration_minutes (maximum of non-null duration_minutes). Order by incident_count descending and impact ascending.',
    reference: `SELECT
      CAST(impact AS VARCHAR) AS impact,
      CAST(COUNT(*) AS INTEGER) AS incident_count,
      CAST(SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS INTEGER) AS resolved_count,
      CAST(SUM(update_count) AS BIGINT) AS total_updates,
      CAST(SUM(affected_component_count) AS BIGINT) AS total_affected_components,
      AVG(duration_minutes) AS avg_duration_minutes,
      MAX(duration_minutes) AS max_duration_minutes
    FROM incidents
    GROUP BY impact
    ORDER BY incident_count DESC, impact ASC`,
    integerColumns: ['incident_count', 'resolved_count', 'total_updates', 'total_affected_components'],
    floatColumns: ['avg_duration_minutes', 'max_duration_minutes'],
    expected(snapshot) {
      const groups = new Map();
      for (const raw of snapshot.incidents.incidents) {
        const entry = groups.get(raw.impact) ?? {
          impact: raw.impact,
          incident_count: 0,
          resolved_count: 0,
          total_updates: 0n,
          total_affected_components: 0n,
          durations: [],
        };
        entry.incident_count += 1;
        if (raw.status === 'resolved') entry.resolved_count += 1;
        entry.total_updates += BigInt(raw.incident_updates.length);
        entry.total_affected_components += BigInt(raw.components.length);
        const dur = computeDurationMinutes(raw.started_at ?? raw.created_at, raw.resolved_at);
        if (dur !== null) entry.durations.push(dur);
        groups.set(raw.impact, entry);
      }
      return [...groups.values()]
        .sort((a, b) => b.incident_count - a.incident_count || (a.impact < b.impact ? -1 : a.impact > b.impact ? 1 : 0))
        .map((entry) => ({
          impact: entry.impact,
          incident_count: entry.incident_count,
          resolved_count: entry.resolved_count,
          total_updates: entry.total_updates.toString(),
          total_affected_components: entry.total_affected_components.toString(),
          avg_duration_minutes:
            entry.durations.length > 0
              ? entry.durations.reduce((sum, value) => sum + value, 0) / entry.durations.length
              : null,
          max_duration_minutes: entry.durations.length > 0 ? Math.max(...entry.durations) : null,
        }));
    },
  },
  {
    id: 'scheduled-maintenance-monthly-trend',
    question:
      'Using rows of the scheduled_maintenances table where scheduled_for is not null, group scheduled maintenances by UTC month formatted as YYYY-MM (column name month). Return the top 5 busiest months with columns: month (text YYYY-MM), maintenance_count (integer), total_updates (BIGINT sum of update_count), and avg_planned_duration_minutes (unrounded average of non-null planned_duration_minutes). Order by maintenance_count descending and month descending, limit 5.',
    reference: `SELECT
      strftime(scheduled_for, '%Y-%m') AS month,
      CAST(COUNT(*) AS INTEGER) AS maintenance_count,
      CAST(SUM(update_count) AS BIGINT) AS total_updates,
      AVG(planned_duration_minutes) AS avg_planned_duration_minutes
    FROM scheduled_maintenances
    WHERE scheduled_for IS NOT NULL
    GROUP BY strftime(scheduled_for, '%Y-%m')
    ORDER BY maintenance_count DESC, month DESC
    LIMIT 5`,
    integerColumns: ['maintenance_count', 'total_updates'],
    floatColumns: ['avg_planned_duration_minutes'],
    expected(snapshot) {
      const groups = new Map();
      for (const raw of snapshot.scheduled_maintenances.scheduled_maintenances) {
        if (!raw.scheduled_for) continue;
        const month = utcYearMonth(raw.scheduled_for);
        const entry = groups.get(month) ?? {
          month,
          maintenance_count: 0,
          total_updates: 0n,
          durations: [],
        };
        entry.maintenance_count += 1;
        entry.total_updates += BigInt(raw.incident_updates.length);
        const dur = computeDurationMinutes(raw.scheduled_for, raw.scheduled_until);
        if (dur !== null) entry.durations.push(dur);
        groups.set(month, entry);
      }
      return [...groups.values()]
        .sort((a, b) => b.maintenance_count - a.maintenance_count || (a.month < b.month ? 1 : a.month > b.month ? -1 : 0))
        .slice(0, 5)
        .map((entry) => ({
          month: entry.month,
          maintenance_count: entry.maintenance_count,
          total_updates: entry.total_updates.toString(),
          avg_planned_duration_minutes:
            entry.durations.length > 0
              ? entry.durations.reduce((sum, value) => sum + value, 0) / entry.durations.length
              : null,
        }));
    },
  },
  {
    id: 'component-status-health',
    question:
      'Using all rows of the components table in this snapshot, summarize component health by status. Return columns: status (as text), component_count (integer total components), group_count (integer count where is_group = true), and degraded_only_count (integer count where only_show_if_degraded = true). Order by component_count descending and status ascending.',
    reference: `SELECT
      CAST(status AS VARCHAR) AS status,
      CAST(COUNT(*) AS INTEGER) AS component_count,
      CAST(SUM(CASE WHEN is_group THEN 1 ELSE 0 END) AS INTEGER) AS group_count,
      CAST(SUM(CASE WHEN only_show_if_degraded THEN 1 ELSE 0 END) AS INTEGER) AS degraded_only_count
    FROM components
    GROUP BY status
    ORDER BY component_count DESC, status ASC`,
    integerColumns: ['component_count', 'group_count', 'degraded_only_count'],
    floatColumns: [],
    expected(snapshot) {
      const groups = new Map();
      for (const raw of snapshot.components.components) {
        const entry = groups.get(raw.status) ?? {
          status: raw.status,
          component_count: 0,
          group_count: 0,
          degraded_only_count: 0,
        };
        entry.component_count += 1;
        if (raw.group === true) entry.group_count += 1;
        if (raw.only_show_if_degraded === true) entry.degraded_only_count += 1;
        groups.set(raw.status, entry);
      }
      return [...groups.values()].sort(
        (a, b) => b.component_count - a.component_count || (a.status < b.status ? -1 : a.status > b.status ? 1 : 0)
      );
    },
  },
];
