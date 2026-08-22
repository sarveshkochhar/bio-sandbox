#!/usr/bin/env python3
"""
Convert the official FlyWire FAFB v783 release files into the compact CSV form
that the BIO sandbox imports.

This script performs NO scientific transformation beyond selection and column
renaming. Synapse counts are copied through unchanged; the model weight is
computed later, inside the application, where it is labelled as a model
assumption.

Inputs (download them yourself, from the official sources):

  datasets/flywire/Supplemental_file1_neuron_annotations.tsv
      Schlegel et al. 2024, Nature 634:139-152, supplemental file 1.
      https://github.com/flyconnectome/flywire_annotations  (CC BY 4.0)

  datasets/flywire/proofread_connections_783.feather
      FlyWire Whole-brain Connectome Connectivity Data, v783.
      https://doi.org/10.5281/zenodo.10676866  (CC BY 4.0)

Output (git-ignored; served same-origin by the dev server):

  public/datasets/flywire-fafb-783/neurons.csv.gz
  public/datasets/flywire-fafb-783/connections_min{T}.csv.gz
  public/datasets/flywire-fafb-783/manifest.json

Usage:
  python scripts/prepare_flywire.py --min-syn 5
  python scripts/prepare_flywire.py --min-syn 5 --super-class central
"""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import io
import json
import os
import sys
import time

IN_DIR = os.path.join("datasets", "flywire")
OUT_DIR = os.path.join("public", "datasets", "flywire-fafb-783")
ANN = os.path.join(IN_DIR, "Supplemental_file1_neuron_annotations.tsv")
CONN = os.path.join(IN_DIR, "proofread_connections_783.feather")

PROVENANCE = {
    "kind": "MEASURED",
    "label": "FlyWire FAFB whole-brain connectome (v783)",
    "species": "Drosophila melanogaster",
    "sex": "female",
    "coverage": "Whole brain (central brain + optic lobes), FAFB EM volume",
    "version": "783",
    "sourceName": "FlyWire consortium",
    "sourceUrl": "https://doi.org/10.5281/zenodo.10676866",
    "license": "CC BY 4.0",
    "citation": (
        "Dorkenwald S. et al. Neuronal wiring diagram of an adult brain. Nature 634, 124-138 (2024). "
        "Schlegel P. et al. Whole-brain annotation and multi-connectome cell typing of Drosophila. "
        "Nature 634, 139-152 (2024). Zheng Z. et al. Cell 174, 730-743 (2018). "
        "Connectivity release: Zenodo doi:10.5281/zenodo.10676866 (v783)."
    ),
    "notes": (
        "Structural data only. Neuron dynamics, conduction delays, excitatory/inhibitory sign, "
        "plasticity, sensory encoding and motor decoding are supplied by the simulator and are "
        "MODEL ASSUMPTIONS, not measurements."
    ),
}


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_neurons(super_class_filter: str | None):
    """Read the annotation TSV. Keeps every column in `extra` for provenance."""
    rows = []
    with open(ANN, encoding="utf-8", newline="") as f:
        r = csv.DictReader(f, delimiter="\t")
        for row in r:
            if super_class_filter and row.get("super_class") != super_class_filter:
                continue
            rid = row.get("root_id", "").strip()
            if not rid:
                continue
            # soma coordinates where a nucleus was found, otherwise the
            # representative point of the neuron. Units: FAFB voxels.
            x = row.get("soma_x") or row.get("pos_x") or ""
            y = row.get("soma_y") or row.get("pos_y") or ""
            z = row.get("soma_z") or row.get("pos_z") or ""
            cell_type = (
                row.get("cell_type")
                or row.get("hemibrain_type")
                or row.get("cell_sub_class")
                or row.get("cell_class")
                or row.get("super_class")
                or "unannotated"
            )
            rows.append(
                {
                    "id": rid,
                    "type": cell_type,
                    "region": row.get("super_class") or "unassigned",
                    "x": x,
                    "y": y,
                    "z": z,
                    "nt_type": row.get("top_nt", ""),
                    "side": row.get("side", ""),
                    "cell_class": row.get("cell_class", ""),
                    "super_class": row.get("super_class", ""),
                    "hemilineage": row.get("ito_lee_hemilineage", ""),
                    "nerve": row.get("nerve", ""),
                    "flow": row.get("flow", ""),
                }
            )
    return rows


def write_csv_gz(path: str, fieldnames, rows_iter) -> int:
    n = 0
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with gzip.open(path, "wt", encoding="utf-8", newline="") as gz:
        w = csv.DictWriter(gz, fieldnames=fieldnames)
        w.writeheader()
        for row in rows_iter:
            w.writerow(row)
            n += 1
    return n


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--min-syn", type=int, default=5,
                    help="drop connections with fewer synapses than this (default 5)")
    ap.add_argument("--super-class", default=None,
                    help="keep only neurons of this super_class (e.g. central, optic, sensory)")
    ap.add_argument("--out", default=OUT_DIR)
    args = ap.parse_args()

    for p in (ANN, CONN):
        if not os.path.exists(p):
            print(f"missing input: {p}\nDownload it first — see the docstring.", file=sys.stderr)
            return 1

    try:
        import pyarrow.feather as feather
    except ImportError:
        print("pyarrow is required:  pip install pyarrow", file=sys.stderr)
        return 1

    t0 = time.time()
    print("reading annotations ...")
    neurons = load_neurons(args.super_class)
    keep_ids = {n["id"] for n in neurons}
    print(f"  {len(neurons):,} neurons"
          + (f" (super_class={args.super_class})" if args.super_class else ""))

    print("reading connections (this loads a large Arrow table) ...")
    table = feather.read_table(CONN)
    cols = {c.lower(): c for c in table.column_names}
    print("  columns:", table.column_names)

    def col(*cands):
        for c in cands:
            if c in cols:
                return table.column(cols[c])
        raise SystemExit(f"none of {cands} found in {table.column_names}")

    pre = col("pre_pt_root_id", "pre_root_id", "pre").to_pylist()
    post = col("post_pt_root_id", "post_root_id", "post").to_pylist()
    syn = col("syn_count", "synapse_count", "count", "weight").to_pylist()
    # The v783 connection table carries per-transmitter prediction averages
    # rather than a single label. Take the argmax as the connection's predicted
    # transmitter, preserving the underlying probabilities is out of scope here
    # but the label is still a PREDICTION, not a measurement.
    nt_cols = [
        ("acetylcholine", "ach_avg"), ("glutamate", "glut_avg"), ("gaba", "gaba_avg"),
        ("dopamine", "da_avg"), ("serotonin", "ser_avg"), ("octopamine", "oct_avg"),
    ]
    present = [(name, cols[c]) for name, c in nt_cols if c in cols]
    if present:
        series = [(name, table.column(c).to_pylist()) for name, c in present]
        nt = []
        for i in range(len(pre)):
            best_name, best_val = "", -1.0
            for name, vals in series:
                v = vals[i]
                if v is not None and v > best_val:
                    best_val, best_name = v, name
            nt.append(best_name if best_val > 0 else "")
    else:
        try:
            nt = col("nt_type", "neurotransmitter").to_pylist()
        except SystemExit:
            nt = [""] * len(pre)
    try:
        npil = col("neuropil", "region").to_pylist()
    except SystemExit:
        npil = [""] * len(pre)

    print(f"  {len(pre):,} raw connection rows")

    def conn_rows():
        for i in range(len(pre)):
            c = syn[i]
            if c is None or c < args.min_syn:
                continue
            a = str(pre[i])
            b = str(post[i])
            if a not in keep_ids or b not in keep_ids:
                continue
            yield {
                "source": a,
                "target": b,
                "syn_count": c,
                "nt_type": nt[i] or "",
                "neuropil": npil[i] or "",
            }

    out = args.out
    conn_name = f"connections_min{args.min_syn}.csv.gz"
    n_conn = write_csv_gz(
        os.path.join(out, conn_name),
        ["source", "target", "syn_count", "nt_type", "neuropil"],
        conn_rows(),
    )
    print(f"  {n_conn:,} connections kept (min_syn={args.min_syn})")

    # only emit neurons that actually take part in a kept connection plus all
    # annotated neurons — keeping isolated cells is honest, so we keep them all
    n_neu = write_csv_gz(
        os.path.join(out, "neurons.csv.gz"),
        ["id", "type", "region", "x", "y", "z", "nt_type", "side",
         "cell_class", "super_class", "hemilineage", "nerve", "flow"],
        neurons,
    )

    manifest = {
        "datasetId": "flywire-fafb-783",
        "name": "FlyWire FAFB v783",
        "provenance": PROVENANCE,
        "preparedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "preparedBy": "scripts/prepare_flywire.py",
        "filters": {
            "minSynapseCount": args.min_syn,
            "superClass": args.super_class,
        },
        "counts": {"neurons": n_neu, "connections": n_conn, "rawConnectionRows": len(pre)},
        "files": {
            "neurons": {"path": "neurons.csv.gz", "format": "csv.gz"},
            "connections": {"path": conn_name, "format": "csv.gz"},
        },
        "sourceFiles": [
            {
                "name": os.path.basename(ANN),
                "sha256": sha256_file(ANN),
                "bytes": os.path.getsize(ANN),
                "origin": "https://github.com/flyconnectome/flywire_annotations",
            },
            {
                "name": os.path.basename(CONN),
                "sha256": sha256_file(CONN),
                "bytes": os.path.getsize(CONN),
                "origin": "https://doi.org/10.5281/zenodo.10676866",
            },
        ],
        "modelAssumptions": [
            "Synapse counts are measured; the scalar synaptic weight used by the simulation is "
            "derived from them by a transfer function chosen in the application.",
            "Excitatory/inhibitory sign is inferred from the predicted transmitter (argmax of the "
            "per-connection transmitter prediction averages, falling back to the presynaptic "
            "neuron's top_nt), "
            "which is itself a prediction, and the receptor identity is unknown.",
            "Conduction delays are not measured in this dataset and are assigned by the simulator.",
            "Positions are FAFB volume coordinates (soma where available), rescaled for layout.",
        ],
    }
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    print(f"wrote {out}/ in {time.time() - t0:.1f}s")
    print(json.dumps(manifest["counts"], indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
