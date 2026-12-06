"""Build the portal's multiclass traffic classifier from the supplied CIC-DDoS2019 CSV."""
import argparse
import csv
import json
import math
from pathlib import Path

import numpy as np
import xgboost as xgb

# Preserve the notebook's measurement set. Class and Label are ground truth,
# and cannot be features. Recompute the notebook's packet ratio from counts.
FEATURES = (
    "Protocol", "Total Fwd Packets", "Total Backward Packets",
    "Fwd Packet Length Min", "Fwd Packet Length Std", "Bwd Packet Length Max",
    "Bwd Packet Length Min", "Bwd Packet Length Mean", "Flow Bytes/s", "Flow Packets/s",
    "Flow IAT Mean", "Flow IAT Max", "Flow IAT Min", "Bwd IAT Total", "Bwd IAT Mean",
    "Bwd IAT Min", "Fwd PSH Flags", "Fwd Header Length", "Bwd Header Length",
    "Bwd Packets/s", "Packet Length Variance", "SYN Flag Count", "ACK Flag Count",
    "URG Flag Count", "CWE Flag Count", "Down/Up Ratio", "Init Fwd Win Bytes",
    "Init Bwd Win Bytes", "Fwd Act Data Packets", "Active Mean", "Active Std", "Idle Std",
)
LABELS = (
    "Benign", "DrDoS_DNS", "DrDoS_LDAP", "DrDoS_MSSQL", "DrDoS_NTP", "DrDoS_NetBIOS",
    "DrDoS_SNMP", "DrDoS_UDP", "LDAP", "MSSQL", "NetBIOS", "Portmap",
    "Syn", "TFTP", "UDP", "UDP-lag", "UDPLag", "WebDDoS",
)
CODE = {label.lower(): index for index, label in enumerate(LABELS)}
FWD = FEATURES.index("Total Fwd Packets")
BWD = FEATURES.index("Total Backward Packets")


def model_features(raw):
    ratio = np.divide(raw[:, FWD], raw[:, BWD], out=np.zeros(len(raw), dtype=np.float32), where=raw[:, BWD] != 0)
    return np.column_stack((np.delete(raw, FWD, axis=1), ratio))


def read_dataset(source):
    with source.open(encoding="utf-8-sig", newline="") as file:
        reader = csv.reader(file)
        names = [name.strip() for name in next(reader)]
        indexes = [names.index(name) for name in FEATURES]
        label = names.index("Label")
        values, targets = [], []
        for row in reader:
            if len(row) != len(names) or not row[label].strip():
                continue
            try:
                traffic = [float(row[index]) for index in indexes]
            except ValueError:
                continue
            if not all(math.isfinite(value) and abs(value) <= 1e15 for value in traffic):
                continue
            values.append(traffic)
            targets.append(CODE[row[label].strip().lower()])
    return np.array(values, dtype=np.float32), np.array(targets, dtype=np.int8)


def train(source, destination):
    raw, labels = read_dataset(source)
    # Keep identical vectors out of multiple splits. When a vector has conflicting
    # labels, its measurements alone cannot resolve the ground truth.
    unique, groups = np.unique(raw, axis=0, return_inverse=True)
    lowest = np.full(len(unique), len(LABELS), dtype=np.int8)
    highest = np.full(len(unique), -1, dtype=np.int8)
    np.minimum.at(lowest, groups, labels)
    np.maximum.at(highest, groups, labels)
    consistent = lowest == highest
    raw, labels = unique[consistent], lowest[consistent]
    del unique, groups, lowest, highest

    rng = np.random.default_rng(42)
    train_ids, validation_ids, test_ids = [], [], []
    for target, label in enumerate(LABELS):
        ids = rng.permutation(np.flatnonzero(labels == target))
        training_end, validation_end = int(len(ids) * 0.70), int(len(ids) * 0.85)
        if not 0 < training_end < validation_end < len(ids):
            raise ValueError(f"Insufficient unique samples for {label}: {len(ids)}")
        train_ids.extend(ids[:training_end])
        validation_ids.extend(ids[training_end:validation_end])
        test_ids.extend(ids[validation_end:])

    matrix = model_features(raw)
    training = matrix[train_ids]
    mean = training.mean(axis=0, dtype=np.float64)
    scale = training.std(axis=0, dtype=np.float64)
    scale[scale == 0] = 1
    scaled = ((matrix - mean) / scale).astype(np.float32)
    counts = np.bincount(labels[train_ids], minlength=len(LABELS))
    weights = np.minimum(12.0, np.sqrt(np.median(counts) / counts))
    train_x = xgb.DMatrix(scaled[train_ids], label=labels[train_ids], weight=weights[labels[train_ids]], nthread=4)
    validation_x = xgb.DMatrix(scaled[validation_ids], label=labels[validation_ids], nthread=4)
    print(f"Training {len(LABELS)} labels over {len(train_ids)} unique flows", flush=True)
    model = xgb.train(
        {"objective": "multi:softprob", "num_class": len(LABELS), "eval_metric": "mlogloss",
         "tree_method": "hist", "max_depth": 6, "eta": 0.22, "max_bin": 128, "seed": 42, "nthread": 6},
        train_x, num_boost_round=140, evals=[(validation_x, "validation")],
        early_stopping_rounds=15, verbose_eval=20,
    )
    model = model[:model.best_iteration + 1]
    probabilities = model.inplace_predict(scaled[test_ids])
    expected = labels[test_ids]
    predicted = probabilities.argmax(axis=1)
    confusion = np.zeros((len(LABELS), len(LABELS)), dtype=np.int32)
    np.add.at(confusion, (expected, predicted), 1)
    coverage = []
    profiles = []
    for target, label in enumerate(LABELS):
        cohort = np.flatnonzero(expected == target)
        correct = cohort[predicted[cohort] == target]
        # Demonstration presets illustrate a correctly classified held-out sample
        # where available. The report below still counts every held-out row.
        candidates = correct if len(correct) else cohort
        sample = raw[test_ids[candidates[len(candidates) // 2]]]
        profiles.append({
            "id": f"sample-{target}", "name": label, "datasetLabel": label,
            "values": {f"f{index}": float(value) for index, value in enumerate(sample)},
        })
        coverage.append({
            "label": label, "trainingFlows": int(counts[target]),
            "testFlows": len(cohort), "correct": len(correct),
        })

    destination.mkdir(parents=True, exist_ok=True)
    model.save_model(destination / "model.ubj")
    (destination / "profiles.json").write_text(json.dumps({
        "model": "XGBoost", "dataset": "CIC-DDoS2019", "labels": LABELS,
        "scaler": {"mean": mean.tolist(), "scale": scale.tolist()},
        "features": [{"id": f"f{index}", "label": name} for index, name in enumerate(FEATURES)],
        "profiles": profiles,
        "evaluation": {"trainingFlows": len(train_ids), "validationFlows": len(validation_ids),
                       "testFlows": len(test_ids), "coverage": coverage, "confusion": confusion.tolist()},
    }, indent=2) + "\n")
    print(json.dumps({"correct": int(np.trace(confusion)), "testFlows": len(test_ids),
                      "presetLabelsCorrectlyRepresented": sum(entry["correct"] > 0 for entry in coverage)}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("csv", type=Path)
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parent / "artifacts")
    args = parser.parse_args()
    train(args.csv, args.out)
