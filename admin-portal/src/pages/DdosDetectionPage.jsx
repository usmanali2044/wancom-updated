import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Activity, RotateCcw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import { ErrorState, LoadingState } from '../components/LoadingState.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import './ddos-detection.css';

const primaryIds = ['f0', 'f1', 'f2', 'f8', 'f9', 'f21'];
const groups = [
  { name: 'Benign', includes: (label) => label === 'Benign' },
  { name: 'DrDoS attack types', includes: (label) => label.startsWith('DrDoS_') },
  { name: 'Other attack types', includes: (label) => label !== 'Benign' && !label.startsWith('DrDoS_') },
];
const groupProfiles = (profiles) => groups.map((group) => ({
  ...group, profiles: profiles.filter((profile) => group.includes(profile.datasetLabel)),
}));

function PredictionResult({ result, profile }) {
  if (!result) return <div className="ddos-idle">
    <Activity size={24} aria-hidden="true"/>
    <p>Run detection to classify this flow as attack or benign and see its predicted type.</p>
  </div>;

  const detected = result.classification === 'attack';
  const Icon = detected ? ShieldAlert : ShieldCheck;
  const expected = result.datasetLabel;
  return <div className="ddos-output" role="status">
    <div className="ddos-verdict" data-detected={detected}>
      <Icon size={20} aria-hidden="true"/>
      <span>{detected ? 'Attack' : 'Benign'}</span>
    </div>
    <p className="ddos-result-label">{detected ? result.attackType : 'Benign traffic'}</p>
    <dl className="ddos-result-details">
      <div><dt>{detected ? 'Detected attack type' : 'Predicted label'}</dt><dd>{result.predictedLabel}</dd></div>
      <div><dt>Input</dt><dd>{expected ? profile.name + ' preset' : 'Custom measurements'}</dd></div>
      {expected && <div><dt>Preset dataset label</dt><dd>{expected}</dd></div>}
    </dl>
    {expected && expected !== result.predictedLabel && <p className="ddos-error">The prediction differs from the dataset label for this sample.</p>}
  </div>;
}

export function DdosDetectionPage() {
  const [profileId, setProfileId] = useState('');
  const [edits, setEdits] = useState({});
  const config = useQuery({ queryKey: ['ddos-profiles'], queryFn: async () => (await api.get('/ddos/profiles')).data });
  const run = useMutation({ mutationFn: async (body) => (await api.post('/ddos/predict', body)).data });
  const profile = config.data?.profiles.find((item) => item.id === profileId) || config.data?.profiles[0];

  function reset(nextProfile = profile?.id || '') {
    setProfileId(nextProfile);
    setEdits({});
    run.reset();
  }

  function edit(id, value) {
    setEdits((current) => ({ ...current, [id]: value }));
    run.reset();
  }

  function submit(event) {
    event.preventDefault();
    if (!profile || run.isPending) return;
    const values = Object.fromEntries(Object.entries(edits).map(([id, value]) => [id, Number(value)]));
    run.mutate({ profileId: profile.id, values });
  }

  const field = ({ id, label }) => {
    const integer = ['f0', 'f1', 'f2'].includes(id);
    return <label key={id} className="ddos-field">
      <span>{label}</span>
      <input type="number" value={edits[id] ?? profile.values[id]} onChange={(event) => edit(id, event.target.value)}
        step={integer ? '1' : 'any'} min={integer ? 0 : -1e15} max={id === 'f0' ? 255 : 1e15}
        disabled={run.isPending} required/>
    </label>;
  };

  const grouped = config.data ? groupProfiles(config.data.profiles) : [];
  const attackTypes = config.data?.labels.filter((label) => label !== 'Benign').length;
  return <div className="ddos-page">
    <PageHeader title="DDoS detection" description="Identify benign traffic and named attack types from network flow measurements."/>
    {config.isPending ? <LoadingState label="Loading traffic profiles"/> : config.isError || !profile ? <div className="ddos-load-error">
      <ErrorState error={config.error || new Error('No traffic profiles are available')}/>
      <button type="button" className="ghost" onClick={() => config.refetch()}>Retry profiles</button>
    </div> : <>
      <div className="ddos-overview" aria-label="Classifier coverage">
        <div><span>Model</span><strong>{config.data.model}</strong></div>
        <div><span>Dataset</span><strong>{config.data.dataset}</strong></div>
        <div><span>Supported labels</span><strong>{attackTypes} attack types + Benign</strong></div>
      </div>
      <div className="ddos-layout">
        <form className="panel ddos-panel" onSubmit={submit}>
          <h2>Traffic sample</h2>
          <label className="ddos-field ddos-select">
            <span>Traffic profile</span>
            <select value={profile.id} onChange={(event) => reset(event.target.value)} disabled={run.isPending}>
              {grouped.map((group) => <optgroup key={group.name} label={group.name}>
                {group.profiles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </optgroup>)}
            </select>
          </label>
          <div className="ddos-fields">{primaryIds.map((id) => config.data.features.find((feature) => feature.id === id)).filter(Boolean).map(field)}</div>
          <details className="ddos-details">
            <summary>Additional flow measurements</summary>
            <div className="ddos-fields">{config.data.features.filter(({ id }) => !primaryIds.includes(id)).map(field)}</div>
          </details>
          {run.isError && <p className="ddos-error" role="alert">{run.error?.response?.data?.message || 'Could not classify the traffic sample. Try again.'}</p>}
          <div className="ddos-actions">
            <button type="submit" className="primary" disabled={run.isPending || Object.values(edits).some((value) => value.trim() === '')}>
              <Activity size={17} aria-hidden="true"/>{run.isPending ? 'Running detection…' : 'Run detection'}
            </button>
            <button type="button" className="ghost" onClick={() => reset()} disabled={run.isPending || !Object.keys(edits).length}>
              <RotateCcw size={16} aria-hidden="true"/>Reset values
            </button>
          </div>
        </form>
        <section className="panel ddos-panel ddos-result" aria-labelledby="ddos-result-title">
          <h2 id="ddos-result-title">Detection result</h2>
          {run.isPending ? <LoadingState label="Classifying sample"/> : <PredictionResult result={run.data} profile={profile}/>}
          <p className="ddos-note muted">The result describes the selected flow. Edit its measurements to classify a custom sample.</p>
        </section>
      </div>
      <section className="panel ddos-panel ddos-catalog" aria-labelledby="ddos-coverage-title">
        <h2 id="ddos-coverage-title">Attack coverage</h2>
        <p className="muted">Select a label to load its held-out traffic preset. Run detection to see what the model predicts.</p>
        <div className="ddos-catalog-groups">
          {grouped.map((group) => <div key={group.name}>
            <h3>{group.name}</h3>
            <div className="ddos-profile-buttons">
              {group.profiles.map((item) => <button type="button" key={item.id} className="ghost"
                aria-pressed={profile.id === item.id} disabled={run.isPending} onClick={() => reset(item.id)}>{item.name}</button>)}
            </div>
          </div>)}
        </div>
      </section>
    </>}
  </div>;
}
