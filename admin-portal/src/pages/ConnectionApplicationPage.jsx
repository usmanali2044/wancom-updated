import { PhoneInput } from '../components/PhoneInput.jsx';
import { CnicInput } from '../components/CnicInput.jsx';
import { ConnectionPlanPrice } from '../components/ConnectionPlanPrice.jsx';
import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Check, CircleAlert, Clock3, Copy, LocateFixed, MapPin, WalletCards } from 'lucide-react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { ConnectionLayout } from '../components/ConnectionLayout.jsx';
import { CoverageMap, isPinInCoverage, pinFromFields } from '../components/CoverageMap.jsx';
import { api } from '../lib/api.js';
import { connectionPath, firstBill, rupees, speed, useConnectionOptions } from '../lib/publicConnections.js';

function PriceSummary({ plan, compareLink }) {
  return <aside className="connection-summary" aria-labelledby="connection-summary-heading">
    <h2 id="connection-summary-heading"><WalletCards size={20} aria-hidden="true"/> Your plan</h2>
    {plan ? <>
      <strong className="connection-summary-speed">{speed(plan.downloadKbps)} <small>Mbps</small></strong>
      <p>{plan.name} · {speed(plan.uploadKbps)} Mbps upload</p>
      <dl>
        <ConnectionPlanPrice plan={plan}/>
        <div><dt>Installation</dt><dd>{rupees(plan.installationFeePkr)}</dd></div>
      </dl>
      <div className="connection-total">
        <span>First invoice total<small>Plan + installation</small></span><strong>{rupees(firstBill(plan))}</strong>
      </div>
      <p className="connection-summary-note">Your branch reviews the application and arranges installation. Service starts after you pay the first invoice in full.</p>
    </> : <p>Select an available plan to see its price and first invoice total.</p>}
    <a className="connection-about-link" href={compareLink}>Compare internet plans <ArrowRight size={16} aria-hidden="true"/></a>
  </aside>;
}

export function ConnectionApplicationPage() {
  const { packageId } = useParams();
  const [search] = useSearchParams();
  const options = useConnectionOptions();
  const [form, setForm] = useState({
    fullName: '', email: '', phone: '', cnic: '', address: '', packageId: '', latitude: '', longitude: '', notes: '',
  });
  const [copyStatus, setCopyStatus] = useState('');
  const [locationStatus, setLocationStatus] = useState('');
  const heading = useRef(null);
  const receipt = useRef(null);
  const previousSubmission = useRef(null);
  const sending = useRef(false);
  const packages = options.data?.packages ?? [];
  const areas = options.data?.areas ?? [];
  const plan = packages.find((item) => String(item.id) === (packageId ?? form.packageId));
  const area = areas.find((item) => String(item.id) === search.get('area'));
  const center = area ? [area.coverageLatitude, area.coverageLongitude] : null;
  const pin = pinFromFields(form.latitude, form.longitude);
  const covered = Boolean(center && pin && isPinInCoverage(center, pin, area.coverageRadiusMeters));
  const invalidPhone = form.phone !== '' && !/^03[0-9]{9}$/.test(form.phone);
  const complete = form.fullName.trim().length >= 2 && /^[a-z0-9._+-]{1,64}@[^\s@]+\.[^\s@]+$/i.test(form.email)
    && /^03[0-9]{9}$/.test(form.phone) && /^[0-9]{5}-[0-9]{7}-[0-9]$/.test(form.cnic)
    && form.address.trim().length >= 8 && Boolean(plan && area && covered);
  const compareLink = area ? `/?area=${area.id}#packages` : '/#packages';
  const unavailable = options.isPending ? 'Loading internet plans and coverage…'
    : options.isError && !options.data ? 'We couldn’t load internet plans and coverage. Please try again.'
    : packageId && !plan ? 'This plan is no longer available for new connections.'
    : !packages.length ? 'No internet plans are open for new connections right now.'
    : !areas.length ? 'No service areas are listed for new connections right now.' : '';

  const submission = useMutation({
    mutationFn: async (data) => (await api.post('/public/connections', data)).data,
  });
  const submitted = submission.isSuccess;
  useEffect(() => { heading.current?.focus(); }, [packageId]);
  useEffect(() => { if (submitted) receipt.current?.focus(); }, [submitted]);
  const coverageLink = connectionPath({ packageId, areaId: area?.id });

  if (options.data && !area && !submitted) return <Navigate replace to={coverageLink}/>;

  function edit(field, value) {
    if (submission.isError) submission.reset();
    setForm((old) => ({ ...old, [field]: value }));
  }

  function submit(event) {
    event.preventDefault();
    if (sending.current || unavailable || !complete || !window.isSecureContext || !event.currentTarget.reportValidity()) return;
    const data = {
      fullName: form.fullName.trim(), email: form.email.toLowerCase(), phone: form.phone,
      cnic: form.cnic, address: form.address.trim(), latitude: pin.latitude, longitude: pin.longitude,
      notes: form.notes.trim(), packageId: plan.id, areaId: area.id,
    };
    const signature = JSON.stringify(data);
    if (previousSubmission.current?.signature !== signature) {
      previousSubmission.current = { signature, key: crypto.randomUUID() };
    }
    sending.current = true;
    submission.mutate({ ...data, submissionKey: previousSubmission.current.key }, {
      onSettled: () => { sending.current = false; },
    });
  }

  function setPin({ latitude, longitude }) {
    if (sending.current) return;
    if (submission.isError) submission.reset();
    setLocationStatus('');
    setForm((old) => ({ ...old, latitude, longitude }));
  }

  function useCurrentLocation() {
    if (!navigator.geolocation) {
      setLocationStatus('Location access is unavailable. Pick your installation location on the map.');
      return;
    }
    setLocationStatus('Finding your current location…');
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => setPin({ latitude: Number(coords.latitude.toFixed(6)), longitude: Number(coords.longitude.toFixed(6)) }),
      () => setLocationStatus('Couldn’t get your current location. Pick the installation location on the map.'),
      { enableHighAccuracy: true, timeout: 12000 },
    );
  }

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(submission.data.reference);
      setCopyStatus('Reference copied.');
    } catch {
      setCopyStatus('Select and copy the reference above.');
    }
  }

  return <ConnectionLayout>
    <section className="connection-apply-page">
      <Link className="connection-apply-back" to={coverageLink}><ArrowLeft size={17} aria-hidden="true"/> Back to coverage</Link>
      <ol className="connection-steps" aria-label="Application progress">
        <li><span><Check size={14} aria-hidden="true"/></span> Coverage</li>
        <li aria-current="step"><span>2</span> Application details</li>
      </ol>
      <h1 ref={heading} tabIndex={-1}>Apply for a connection</h1>
      <div className="connection-application">
        <PriceSummary plan={plan} compareLink={compareLink}/>
        {submitted ? <div className="connection-form">
          <div className="connection-success">
            <Check size={20} aria-hidden="true"/><h2 ref={receipt} tabIndex={-1}>Application received</h2>
          </div>
          <p className="connection-area-confirmed"><Clock3 size={17} aria-hidden="true"/>
            {submission.data.status === 'approved' ? 'Approved by your branch' : submission.data.status === 'rejected' ? 'Application declined' : 'Pending branch review'}
          </p>
          <p>Keep this reference. Your branch will contact you about the next steps.</p>
          <div className="connection-reference">
            <output>{submission.data.reference}</output>
            <button type="button" onClick={copyReference}><Copy size={16} aria-hidden="true"/> Copy reference</button>
          </div>
          <span role="status">{copyStatus}</span>
          {submission.data.receiptSent ? <p>A copy was sent to your email.</p> : null}
          {submission.data.receiptSent === false ? <p>Your application was saved. Keep the reference above in case the confirmation email does not arrive.</p> : null}
        </div> : <form className="connection-form" onSubmit={submit}>
          {unavailable ? <div className="connection-notice connection-form-notice" role="status">
            <CircleAlert size={20} aria-hidden="true"/>
            <div>{unavailable}{options.isError && !options.data ? <button className="connection-text-button"
              type="button" onClick={() => options.refetch()}>Try again</button> : null}</div>
          </div> : null}
          <fieldset disabled={Boolean(unavailable) || submission.isPending} className="connection-inputs" aria-label="Connection application details">
            {area ? <div className="connection-selected-area connection-wide">
              <MapPin size={20} aria-hidden="true"/>
              <div><strong>Installation area</strong><p>{area.name}, {area.city}</p></div>
              <Link className="connection-inline-link" to={coverageLink}>Change area</Link>
            </div> : null}
            {!packageId ? <label className="connection-wide">Desired package
              <select className="connection-control" value={plan ? form.packageId : ''} onChange={(event) => edit('packageId', event.target.value)} required>
                <option value="">Select a plan</option>
                {packages.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label> : null}
            <label>Full name<input className="connection-control" autoComplete="name" required minLength={2} maxLength={120} value={form.fullName} onChange={(event) => edit('fullName', event.target.value)}/></label>
            <label>Primary mobile number<PhoneInput className="connection-control" mobile required value={form.phone}
              aria-invalid={invalidPhone} aria-describedby={invalidPhone ? 'application-phone-error' : undefined}
              onChange={(event) => edit('phone', event.target.value)}/>
              {invalidPhone && <small id="application-phone-error" className="connection-error">Enter 11 digits starting with 03.</small>}
            </label>
            <label className="connection-wide">Email<input className="connection-control" type="email" autoComplete="email" required maxLength={120} value={form.email} onChange={(event) => edit('email', event.target.value)}/></label>
            <label className="connection-wide">CNIC number<CnicInput className="connection-control" required value={form.cnic} onChange={(value) => edit('cnic', value)}/></label>
            <label className="connection-wide">Complete installation address<textarea className="connection-control" required autoComplete="street-address" minLength={8} maxLength={400} rows={3} value={form.address} onChange={(event) => edit('address', event.target.value)}/></label>
            {center ? <section className="connection-pin connection-wide" aria-labelledby="installation-pin-title">
              <h2 id="installation-pin-title">Installation location pin</h2>
              <p>Tap the installation address inside the highlighted coverage area, or enter its coordinates.</p>
              <CoverageMap center={center} radiusMeters={area.coverageRadiusMeters} pin={pin} onChange={setPin} label="Pick the installation location"/>
              <button className="connection-text-button" type="button" onClick={useCurrentLocation}><LocateFixed size={15} aria-hidden="true"/> Use my current location</button>
              <div className="coverage-coordinate-fields">
                <label>Latitude<input className="connection-control" type="number" min="-90" max="90" step="any" required value={form.latitude} onChange={(event) => edit('latitude', event.target.value)}/></label>
                <label>Longitude<input className="connection-control" type="number" min="-180" max="180" step="any" required value={form.longitude} onChange={(event) => edit('longitude', event.target.value)}/></label>
              </div>
              {locationStatus ? <p role="status">{locationStatus}</p> : null}
              {pin ? <p className={covered ? 'connection-area-confirmed' : 'connection-error'} role="status">{covered ? 'Pin is inside the coverage area.' : 'Pin is outside the coverage area. Move it inside or change your area.'}</p> : null}
            </section> : null}
            <label className="connection-wide">Additional notes (optional)<textarea className="connection-control" maxLength={600} rows={2} value={form.notes} onChange={(event) => edit('notes', event.target.value)}/></label>
          </fieldset>
          {!window.isSecureContext ? <p className="connection-error" role="alert">Open this form over HTTPS to submit your details securely.</p> : null}
          {submission.isError ? <p className="connection-error" role="alert">{submission.error.response?.data?.errors?.[0]?.message || submission.error.response?.data?.message || 'Could not confirm submission. Try again with the same details.'}</p> : null}
          <button type="submit" className="connection-button connection-submit" disabled={Boolean(unavailable) || !complete || submission.isPending || !window.isSecureContext}>
            {submission.isPending ? 'Submitting…' : 'Submit application'} <ArrowRight size={17} aria-hidden="true"/>
          </button>
        </form>}
      </div>
    </section>
  </ConnectionLayout>;
}
