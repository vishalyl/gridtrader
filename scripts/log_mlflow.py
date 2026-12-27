"""Copy every run file in reports/runs into a local MLflow database (no server needed).

python scripts/log_mlflow.py   then optionally:  mlflow ui --backend-store-uri <printed URI>
"""
from __future__ import annotations

import json

import mlflow

from gridtrader.paths import DATA, REPORTS


def numbers(body: dict, prefix: str = "") -> dict[str, float]:
    """Flatten the numeric results; result tables become <model>.<metric>."""
    out: dict[str, float] = {}
    for key, value in body.items():
        if isinstance(value, dict):
            out |= numbers(value, f"{prefix}{key}.")
        elif key == "rows" and isinstance(value, list):
            for row in value:
                out |= numbers(row, f"{prefix}{row['model']}.")
        elif isinstance(value, (int, float)) and not isinstance(value, bool):
            out[f"{prefix}{key}"] = float(value)
    return out


def main() -> None:
    uri = f"sqlite:///{(DATA / 'mlflow.db').as_posix()}"
    mlflow.set_tracking_uri(uri)
    name = "gridtrader"
    if mlflow.get_experiment_by_name(name) is None:
        mlflow.create_experiment(name, artifact_location=(DATA / "mlartifacts").as_uri())
    mlflow.set_experiment(name)
    known = set(mlflow.search_runs(output_format="pandas").get("tags.run_id_file", []))
    added = 0
    for path in sorted((REPORTS / "runs").glob("*.json")):
        run = json.loads(path.read_text(encoding="utf-8"))
        if run["run_id"] in known:
            continue
        with mlflow.start_run(run_name=run["run_id"]):
            mlflow.set_tags({"run_id_file": run["run_id"], "git_commit": run["git_commit"],
                             "command": run["command"]})
            mlflow.log_param("seed", run["seed"])
            mlflow.log_metrics(numbers(run["results"]))
            mlflow.log_artifact(str(path))
        added += 1
    print(f"{added} run(s) added to {uri}")


if __name__ == "__main__":
    main()
