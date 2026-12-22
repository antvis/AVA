import assert from 'node:assert/strict';

// Both questions run on the same loaded snapshot. The reference SQL is compared
// with the model-generated result and is never passed to the model.
export const cases = [
  {
    id: 'model-pipeline-breakdown',
    question:
      'Using all rows of the models table in this snapshot, summarize model count, total downloads, and total likes for each pipeline_tag (replace null pipeline_tag with \'unspecified\'). Return columns pipeline_tag (as text), model_count (integer), total_downloads (integer), and total_likes (integer), ordered by total_downloads descending and pipeline_tag ascending.',
    reference: `SELECT COALESCE(pipeline_tag, 'unspecified') AS pipeline_tag,
      COUNT(*)::INTEGER AS model_count,
      SUM(downloads)::INTEGER AS total_downloads,
      SUM(likes)::INTEGER AS total_likes
      FROM models
      GROUP BY COALESCE(pipeline_tag, 'unspecified')
      ORDER BY total_downloads DESC, pipeline_tag ASC`,
  },
  {
    id: 'ecosystem-comparison',
    question:
      'Compare the models table and the datasets table in this snapshot. Return exactly two rows with columns asset_type (text: \'models\' or \'datasets\'), repo_count (integer), total_downloads (integer), total_likes (integer), and avg_likes (average likes rounded to 2 decimals), ordered by asset_type ascending.',
    reference: `SELECT 'datasets' AS asset_type,
      COUNT(*)::INTEGER AS repo_count,
      COALESCE(SUM(downloads), 0)::INTEGER AS total_downloads,
      COALESCE(SUM(likes), 0)::INTEGER AS total_likes,
      ROUND(AVG(likes), 2) AS avg_likes
      FROM datasets
      UNION ALL
      SELECT 'models' AS asset_type,
      COUNT(*)::INTEGER AS repo_count,
      COALESCE(SUM(downloads), 0)::INTEGER AS total_downloads,
      COALESCE(SUM(likes), 0)::INTEGER AS total_likes,
      ROUND(AVG(likes), 2) AS avg_likes
      FROM models
      ORDER BY asset_type ASC`,
  },
];

export function verify(result, expected) {
  assert.ok(!result.truncated, 'Result truncated. Narrow the snapshot before comparing results.');
  assert.ok(result.data.length > 0, 'The snapshot returned no rows.');
  assert.deepEqual(result.data, expected, 'Unexpected columns, values or ordering.');
}
