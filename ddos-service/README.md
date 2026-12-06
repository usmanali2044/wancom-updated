# DDoS sample detection

Open **Admin portal → Network and support → DDoS detection** as Admin or Super Admin. Choose a preset, optionally edit its measurements, and run detection. One preset per label comes from the held-out portion of the supplied CIC-DDoS2019 CSV. The catalog lists Benign and all 17 attack labels.

The classifier returns an Attack or Benign verdict and the model’s specific predicted label. The portal shows the dataset label separately for an unedited preset. The result applies to the submitted flow measurements. This demo does not ingest a live traffic stream or configure network devices.

## Local setup

From the FYP.V3 root:

```sh
python3 -m venv ddos-service/.venv
ddos-service/.venv/bin/python -m pip install -r ddos-service/requirements.txt
bash scripts/start-local.sh
```

The launcher binds the classifier to loopback on port 8002 and scopes access through Admin Service. Docker Compose starts it on the private service network. The portal never receives the internal service credential.

## Retrain using the supplied dataset

```sh
ddos-service/.venv/bin/python ddos-service/train.py '/Users/usmanali/Desktop/peakNetworkDedection/CIC-DDoS2019 Dataset/cicddos2019_dataset.csv'
```

The original notebook's saved feature list included `Class`, which already distinguishes benign and attack traffic in this CSV. The portal uses a multiclass XGBoost model trained on supplied measurements without `Class`, `Label` or `Label_enc` in its inputs. It adds the notebook's forward/backward packet ratio from raw packet counts. Duplicate vectors and vectors with conflicting labels are removed before the seeded 70/15/15 stratified split. The scaler is fitted on training flows. Validation selects the stopping point, and the test set records per-label support and the confusion matrix. `artifacts/model.ubj` is the native XGBoost model. `artifacts/profiles.json` stores the ordered input fields, class labels, scaler, presets and internal evaluation. The presets are selected from correctly classified test examples where available and do not measure generalized performance.

The split is internal to a single dataset without usable capture timestamps. The results do not establish performance on WANCOM live traffic.

Run the artifact checks with `ddos-service/.venv/bin/python ddos-service/test_model_artifacts.py`.
