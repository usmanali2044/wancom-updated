import { ExternalLink, Facebook, Instagram, Linkedin, LogIn, Mail, MapPin, Phone } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ConnectionOrbits } from './ConnectionOrbits.jsx';
import '../connection-home.css';

const officeMap = 'https://maps.google.com/maps?q=24.89749,67.07776&z=18&output=embed';
const officeDirections = 'https://www.google.com/maps/search/?api=1&query=24.89749,67.07776';

function reducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function SectionLink({ id, children }) {
  const navigate = useNavigate();
  const { pathname, hash } = useLocation();
  const onHome = pathname === '/';
  return <a href={onHome ? `#${id}` : `/#${id}`} onClick={(event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (!onHome) {
      navigate({ pathname: '/', hash: `#${id}` });
      return;
    }
    if (hash !== `#${id}`) navigate({ hash: `#${id}` }, { preventScrollReset: true });
    else document.getElementById(id)?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  }}>{children}</a>;
}

function HomeLink() {
  return <Link to="/" aria-label="WANCOM home" className="connection-logo">
    <img src="/assets/wancom-logo.png" alt="WANCOM" width="122" height="44"/>
  </Link>;
}

function OfficeMap() {
  return <section className="connection-office-map" aria-label="WANCOM office on Google Maps">
    <iframe
      title="Google Map of WANCOM at Mashriq Center, Stadium Road, Karachi"
      src={officeMap}
      loading="lazy"
      allowFullScreen
      referrerPolicy="no-referrer-when-downgrade"
    />
    <a className="connection-open-maps" href={officeDirections} target="_blank" rel="noreferrer">
      Open in Maps <ExternalLink size={15} aria-hidden="true"/>
    </a>
    <div className="connection-office-pin" aria-hidden="true">
      <img src="/assets/wancom-logo.png" alt=""/>
      <span/>
    </div>
  </section>;
}

export function ConnectionLayout({ children, home = false, title }) {
  useEffect(() => {
    const portalTitle = document.title;
    document.title = title ?? (home ? 'WANCOM | Home Internet & Coverage' : 'Apply for a Connection | WANCOM');
    return () => { document.title = portalTitle; };
  }, [home, title]);
  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.scrollBehavior;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => { root.style.scrollBehavior = motion.matches ? 'auto' : 'smooth'; };
    apply();
    motion.addEventListener('change', apply);
    return () => {
      motion.removeEventListener('change', apply);
      root.style.scrollBehavior = previous;
    };
  }, []);
  return <div className={home ? 'connection-site' : 'connection-site connection-site--application'}>
    {!home && <ConnectionOrbits/>}
    <header className="connection-header connection-wrap">
      <HomeLink/>
      <nav aria-label="Main navigation">
        <SectionLink id="coverage">Coverage</SectionLink>
        <SectionLink id="packages">Internet plans</SectionLink>
        <SectionLink id="about">Services</SectionLink>
        <SectionLink id="app">Android app</SectionLink>
      </nav>
      <div className="connection-header-actions">
        <Link className="connection-sign-in" to="/login"><LogIn size={17} aria-hidden="true"/> Staff sign in</Link>
      </div>
    </header>
    <main className="connection-wrap">{children}</main>
    {home && <OfficeMap/>}
    <footer className="connection-footer">
      <div className="connection-footer-inner">
        <div className="connection-footer-brand">
          <HomeLink/>
          <p>Follow us</p>
          <div className="connection-socials">
            <a href="https://www.facebook.com/people/Wancom-Pvtltd/61560376287414/" target="_blank" rel="noreferrer" aria-label="WANCOM on Facebook"><Facebook size={18} aria-hidden="true"/></a>
            <a href="https://www.instagram.com/wancompvtltd/" target="_blank" rel="noreferrer" aria-label="WANCOM on Instagram"><Instagram size={18} aria-hidden="true"/></a>
            <a href="https://pk.linkedin.com/company/wancom-pvt-ltd" target="_blank" rel="noreferrer" aria-label="WANCOM on LinkedIn"><Linkedin size={18} aria-hidden="true"/></a>
          </div>
        </div>
        <nav aria-label="Useful links">
          <p>Useful links</p>
          <SectionLink id="about">About</SectionLink>
          <SectionLink id="about">Our service</SectionLink>
          <Link to="/apply">Order Now</Link>
        </nav>
        <nav aria-label="Support">
          <p>Support</p>
          <a href="https://www.wancom.net.pk/faqs/" target="_blank" rel="noreferrer">FAQs</a>
          <a href="https://www.wancom.net.pk/contact-us/" target="_blank" rel="noreferrer">Contact Us</a>
        </nav>
        <address>
          <p>Newsletter</p>
          <a href="mailto:info@wancom.net.pk"><Mail size={16} aria-hidden="true"/> info@wancom.net.pk</a>
          <a href="tel:+922134891373"><Phone size={16} aria-hidden="true"/> (021) 34891373</a>
          <a href="tel:+9221111000926"><Phone size={16} aria-hidden="true"/> (021) 111-000-926 (WAN)</a>
          <a href={officeDirections} target="_blank" rel="noreferrer"><MapPin size={16} aria-hidden="true"/> Mashriq Center 2nd Floor Office No. 205 Stadium Road Karachi.</a>
        </address>
      </div>
      <div className="connection-footer-bar">COPYRIGHT 2026 Wancom PVT LTD. ALL RIGHTS RESERVED.</div>
    </footer>
  </div>;
}
