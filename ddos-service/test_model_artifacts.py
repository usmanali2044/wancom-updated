"""Check the production model, class schema and held-out portal presets."""
import os
import unittest

os.environ.setdefault("DDOS_SERVICE_SECRET", "local-artifact-check-only")

from server import Prediction, booster, feature_ids, labels, mean, predict, profiles, scale
from train import FEATURES


class ArtifactTests(unittest.TestCase):
    def test_model_schema_and_scaler(self):
        self.assertEqual(len(labels), 18)
        self.assertEqual(labels[0], "Benign")
        self.assertEqual(len(set(labels)), 18)
        self.assertFalse({"class", "label", "label_enc"} & {feature.lower() for feature in FEATURES})
        self.assertEqual(booster.num_features(), 32)
        self.assertEqual(mean.shape, scale.shape)
        self.assertEqual(len(mean), booster.num_features())

    def test_all_preset_labels_use_actual_model_predictions(self):
        self.assertEqual({profile["datasetLabel"] for profile in profiles.values()}, set(labels))
        for profile in profiles.values():
            with self.subTest(profile=profile["name"]):
                result = predict(Prediction(profileId=profile["id"]))
                expected = profile["datasetLabel"]
                self.assertEqual(result["predictedLabel"], expected)
                self.assertEqual(result["classification"], "benign" if expected == "Benign" else "attack")
                self.assertEqual(result["attackType"], None if expected == "Benign" else expected)
                self.assertNotIn("attackScore", result)

    def test_identical_custom_measurements_predict_identically_across_presets(self):
        benign, attack = list(profiles.values())[:2]
        result = predict(Prediction(profileId=attack["id"], values=benign["values"]))
        self.assertEqual(set(benign["values"]), set(feature_ids))
        self.assertEqual(result["predictedLabel"], "Benign")
        self.assertIsNone(result["datasetLabel"])


if __name__ == "__main__":
    unittest.main()
