import json
import math
import os
from hmac import compare_digest
from pathlib import Path

import numpy as np
import xgboost as xgb
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictFloat, StrictInt

from train import FEATURES, LABELS, model_features

ARTIFACTS = Path(__file__).resolve().parent / "artifacts"
metadata = json.loads((ARTIFACTS / "profiles.json").read_text())
if [entry["label"] for entry in metadata["features"]] != list(FEATURES):
    raise RuntimeError("Model feature metadata does not match the inference schema")
labels = metadata["labels"]
if labels != list(LABELS):
    raise RuntimeError("Model class labels do not match the inference schema")
profiles = {profile["id"]: profile for profile in metadata["profiles"]}
mean = np.array(metadata["scaler"]["mean"], dtype=np.float64)
scale = np.array(metadata["scaler"]["scale"], dtype=np.float64)
feature_ids = [entry["id"] for entry in metadata["features"]]
booster = xgb.Booster(params={"nthread": 2})
booster.load_model(ARTIFACTS / "model.ubj")
if booster.num_features() != len(feature_ids) or mean.shape != scale.shape or mean.shape != (booster.num_features(),):
    raise RuntimeError("Model feature count does not match the inference schema")
if not np.isfinite(mean).all() or not np.isfinite(scale).all() or np.any(scale <= 0):
    raise RuntimeError("Model scaler contains invalid parameters")

secret = os.environ.get("DDOS_SERVICE_SECRET", "")
if len(secret) < 16:
    raise RuntimeError("DDOS_SERVICE_SECRET must be configured")

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def authenticate(x_service_secret: str = Header(default="")):
    if not compare_digest(x_service_secret.encode(), secret.encode()):
        raise HTTPException(401, "Invalid service credentials")


class Prediction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    profileId: str = Field(min_length=1, max_length=40)
    values: dict[str, StrictInt | StrictFloat] = Field(default_factory=dict, max_length=len(FEATURES))


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/profiles", dependencies=[Depends(authenticate)])
def get_profiles():
    return {key: metadata[key] for key in ("model", "dataset", "labels", "features", "profiles")}


@app.post("/predict", dependencies=[Depends(authenticate)])
def predict(body: Prediction):
    profile = profiles.get(body.profileId)
    if not profile:
        raise HTTPException(422, "Select a valid traffic profile")
    for key, value in body.values.items():
        if key not in feature_ids or abs(value) > 1e15 or not math.isfinite(value):
            raise HTTPException(422, "Provide finite numeric values for known traffic measurements")
        if key in ("f0", "f1", "f2") and (value < 0 or int(value) != value):
            raise HTTPException(422, "Protocol and packet counts must be non-negative whole numbers")
        if key == "f0" and value > 255:
            raise HTTPException(422, "Protocol must be between 0 and 255")
    values = {**profile["values"], **body.values}
    raw = np.array([[values[key] for key in feature_ids]], dtype=np.float32)
    standardized = ((model_features(raw) - mean) / scale).astype(np.float32)
    probabilities = booster.inplace_predict(standardized)
    if probabilities.shape != (1, len(labels)) or not np.isfinite(probabilities).all():
        raise HTTPException(503, "Detection result unavailable")
    predicted = labels[int(probabilities[0].argmax())]
    edited = any(values[key] != profile["values"][key] for key in feature_ids)
    return {
        "profileId": body.profileId,
        "classification": "benign" if predicted == "Benign" else "attack",
        "predictedLabel": predicted,
        "attackType": None if predicted == "Benign" else predicted,
        "datasetLabel": None if edited else profile["datasetLabel"],
    }
