"""Run a DuckDB model template on a local feature or observation CSV."""

import argparse
from functools import wraps
from hashlib import sha256
from importlib.metadata import version
from io import BytesIO
import json
from pathlib import Path
from platform import python_version
import sys

import duckdb
import numpy as np
from duckdb.sqltypes import BIGINT, DOUBLE

CONFIDENCE_LEVEL = .95
KMEANS_RESTARTS = 10


def welch(control, treatment):
    from scipy.stats import ttest_ind

    control, treatment = np.asarray(control), np.asarray(treatment)
    if not np.isfinite(control).all() or not np.isfinite(treatment).all():
        raise ValueError("use finite scores in the Welch test")
    effect = float(treatment.mean() - control.mean()) if control.size and treatment.size else None
    result = dict(effect=effect, statistic=None, p_value=None, ci_low=None, ci_high=None)
    if min(control.size, treatment.size) < 2:
        return result
    if np.ptp(control) == 0 and np.ptp(treatment) == 0:
        return result

    test = ttest_ind(treatment, control, equal_var=False)
    interval = test.confidence_interval(confidence_level=CONFIDENCE_LEVEL)
    return dict(effect=effect, statistic=float(test.statistic), p_value=float(test.pvalue),
                ci_low=float(interval.low), ci_high=float(interval.high))


def standardized(matrix):
    from sklearn.preprocessing import StandardScaler

    values = np.asarray(matrix, dtype=np.float64)
    if values.ndim != 2 or not np.isfinite(values).all():
        raise ValueError("use complete, finite numeric features for every entity")
    return StandardScaler().fit_transform(values)


def kmeans(matrix, clusters, seed):
    from sklearn.cluster import KMeans

    values = standardized(matrix)
    return KMeans(n_clusters=clusters, random_state=seed, n_init=KMEANS_RESTARTS).fit_predict(values).tolist()


def dbscan(matrix, radius, min_samples):
    from sklearn.cluster import DBSCAN

    values = standardized(matrix)
    return DBSCAN(eps=radius, min_samples=min_samples).fit_predict(values).tolist()


def pca(matrix, components):
    from sklearn.decomposition import PCA

    values = standardized(matrix)
    if not values.any():
        raise ValueError("PCA requires nonzero feature variance")
    model = PCA(n_components=components, svd_solver="full")
    points = model.fit_transform(values)
    return dict(points=points.tolist(), explained=model.explained_variance_ratio_.tolist(),
                loadings=model.components_.tolist())


def tsne(matrix, perplexity, seed):
    from sklearn.manifold import TSNE

    values = standardized(matrix)
    if not values.any():
        raise ValueError("t-SNE requires nonzero feature variance")
    model = TSNE(n_components=2, perplexity=perplexity, random_state=seed,
                 init="pca", learning_rate="auto")
    return model.fit_transform(values).tolist()


def register_models(connection, calls=None):
    def register(function, inputs, output, *parameter_names, **settings):
        name = f"ava_{function.__name__}"
        parameter_start = len(inputs) - len(parameter_names)

        @wraps(function)
        def observed(*args):
            result = function(*args)
            if calls is not None:
                parameters = {**settings, **dict(zip(parameter_names, args[parameter_start:]))}
                calls.append({"function": name, "parameters": parameters})
            return result

        connection.create_function(name, observed if calls is not None else function, inputs, output)

    vector = duckdb.list_type(DOUBLE)
    matrix = duckdb.list_type(vector)
    effect = duckdb.struct_type({
        name: DOUBLE for name in ("effect", "statistic", "p_value", "ci_low", "ci_high")
    })
    projection = duckdb.struct_type({"points": matrix, "explained": vector, "loadings": matrix})
    labels = duckdb.list_type(BIGINT)
    register(welch, [vector, vector], effect, confidence_level=CONFIDENCE_LEVEL, equal_variance=False)
    register(kmeans, [matrix, BIGINT, BIGINT], labels, "clusters", "seed", n_init=KMEANS_RESTARTS)
    register(dbscan, [matrix, DOUBLE, BIGINT], labels, "radius", "min_samples")
    register(pca, [matrix, BIGINT], projection, "components")
    register(tsne, [matrix, DOUBLE, BIGINT], matrix, "perplexity", "seed")


def main():
    import pandas as pd

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path, help="local CSV to expose as model_input")
    parser.add_argument("sql", help="SQL template containing one SELECT, or - for stdin")
    args = parser.parse_args()

    sql = sys.stdin.read() if args.sql == "-" else Path(args.sql).read_text(encoding="utf-8")
    calls = []
    with duckdb.connect(config={"enable_external_access": "false"}) as connection:
        statements = connection.extract_statements(sql)
        if len(statements) != 1 or statements[0].type != duckdb.StatementType.SELECT:
            parser.error("the SQL file must contain one SELECT statement")
        source = args.csv.read_bytes()
        input_data = pd.read_csv(BytesIO(source), keep_default_na=False, na_values=[""], float_precision="round_trip",
                                 dtype={"entity_id": "string", "observation_id": "string", "group_name": "string"})
        connection.register("model_input", input_data)
        register_models(connection, calls)
        query = connection.execute(sql)
        schema = [{"name": column[0], "type": str(column[1])} for column in query.description]
        fields = [column["name"] for column in schema]
        rows = [dict(zip(fields, row)) for row in query.fetchall()]
    versions = {"python": python_version(), "duckdb": duckdb.__version__,
                "numpy": np.__version__, "pandas": pd.__version__}
    for call in calls:
        package = "scipy" if call["function"] == "ava_welch" else "scikit-learn"
        if package not in versions:
            versions[package] = version(package)
    model = {
        "inputSha256": sha256(source).hexdigest(),
        "inputRows": len(input_data),
        "inputColumns": list(input_data.columns),
        "versions": versions,
        "calls": calls,
    }
    print(json.dumps({"schema": schema, "data": rows, "rowCount": len(rows), "model": model},
                     default=str, allow_nan=False))


if __name__ == "__main__":
    main()
