import { ConnectionPlanPrice } from '../components/ConnectionPlanPrice.jsx';
import { useEffect, useRef } from 'react';
import { ArrowDown, ArrowRight, CircleAlert, MapPin, Router } from 'lucide-react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { CityMark } from '../components/CityMark.jsx';
import { ConnectionAppShowcase } from '../components/ConnectionAppShowcase.jsx';
import { ConnectionLayout } from '../components/ConnectionLayout.jsx';
import { ConnectionServices } from '../components/ConnectionServices.jsx';
import '../components/connection-showcase.css';
import { connectionPath, coverageCities, firstBill, rupees, speed, useConnectionOptions } from '../lib/publicConnections.js';

export function ConnectionHome() {
  const options = useConnectionOptions();
  const [search] = useSearchParams();
  const { hash } = useLocation();
  const content = useRef(null);
  const packages = options.data?.packages ?? [];
  const areas = options.data?.areas ?? [];
  const area = areas.find((item) => String(item.id) === search.get('area'));
  const applyPath = connectionPath({ areaId: area?.id });

  useEffect(() => {
    if (!hash) return;
    const target = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (!target) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }, [hash]);

  useEffect(() => {
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        target.classList.add('connection-revealed');
        observer.unobserve(target);
      }
    }, { threshold: 0.12 });
    content.current?.querySelectorAll('[data-connection-reveal]').forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [options.data]);

  return <ConnectionLayout home>
    <div ref={content}>
      <section className="connection-hero">
        <div className="connection-hero-copy">
          <h1>Fibre internet for<br/><em>everyday life.</em></h1>
          <p>Find an internet plan, check coverage in your area and apply for a WANCOM connection online.</p>
          <div className="connection-hero-actions">
            <Link className="connection-button" to={applyPath}>Check availability <ArrowRight size={19} aria-hidden="true"/></Link>
            <a className="connection-compare" href="#packages">Explore plans <ArrowDown size={16} aria-hidden="true"/></a>
          </div>
        </div>
      </section>

      <section id="coverage" className="connection-section connection-coverage-band" data-connection-reveal>
        <div className="connection-section-heading">
          <div className="connection-section-icon"><MapPin size={21} aria-hidden="true"/></div>
          <h2>Is WANCOM available near you?</h2>
          <p>Choose your city to see the areas currently accepting applications.</p>
        </div>
        <div className="connection-coverage-links">
          {coverageCities.map((city) => {
            const count = areas.filter((item) => item.city === city).length;
            const availability = options.isPending ? 'Checking availability'
              : !options.data ? 'Check coverage'
              : count ? `${count} ${count === 1 ? 'area' : 'areas'} available` : 'No listed areas';
            return <Link to={connectionPath({ city })} className="connection-coverage-link" key={city}>
              <CityMark city={city} plain />
              <span><strong>{city}</strong><small>{availability}</small></span>
              <ArrowRight size={17} aria-hidden="true"/>
            </Link>;
          })}
        </div>
      </section>

      <section id="packages" className="connection-section" data-connection-reveal>
        <div className="connection-section-heading"><h2>Find your internet plan</h2><p>Compare speeds, recurring prices and one-time installation costs.</p></div>
        {options.isPending ? <p role="status">Loading internet plans…</p> : null}
        {options.isError && !options.data ? <div className="connection-notice" role="alert">
          <CircleAlert size={21} aria-hidden="true"/><div><strong>Plans couldn’t be loaded.</strong>
            <button className="connection-text-button" type="button" onClick={() => options.refetch()}>Try again</button></div>
        </div> : null}
        {options.data && !packages.length ? <div className="connection-notice">
          <Router size={23} aria-hidden="true"/><div><strong>No plans available yet</strong><p>Check back for currently available WANCOM plans.</p></div>
        </div> : null}
        {packages.length ? <div className="connection-plans">{packages.map((plan) => <Link className="connection-plan"
          to={connectionPath({ packageId: plan.id, areaId: area?.id })} aria-label={`Apply for ${plan.name}`} key={plan.id}>
          <div className="connection-plan-title"><h3>{speed(plan.downloadKbps)} <small>Mbps</small></h3></div>
          <p>{plan.name} · {speed(plan.uploadKbps)} Mbps upload</p>
          <dl>
            <ConnectionPlanPrice plan={plan}/>
            <div><dt>Installation</dt><dd>{rupees(plan.installationFeePkr)}</dd></div>
            <div className="connection-first-invoice"><dt>First invoice</dt><dd>{rupees(firstBill(plan))}</dd></div>
          </dl>
          <span className="connection-plan-action">Apply for this plan <ArrowRight size={17} aria-hidden="true"/></span>
        </Link>)}</div> : null}
      </section>

      <ConnectionServices/>
      <ConnectionAppShowcase/>
    </div>
  </ConnectionLayout>;
}
