import React, { useEffect, useState } from 'react';
import { Radio, Smartphone } from 'lucide-react';
import { apiUrl } from '../utils/apiUrl';

export default function SharedStudioPanel({ status }) {
  const [addresses, setAddresses] = useState([]);
  useEffect(() => {
    fetch(apiUrl('/api/network')).then(response => response.json()).then(data => setAddresses(data.addresses || [])).catch(() => {});
  }, []);
  const port = window.location.port || '3000';
  const phoneAddress = addresses[0]?.address;
  const phoneUrl = phoneAddress ? `http://${phoneAddress}:${port}/phone` : '';

  return (
    <section className="shared-studio" aria-label="Shared mixer and phone deck">
      <div className="shared-studio-copy">
        <span className="shared-studio-icon"><Radio size={17} aria-hidden="true" /></span>
        <div><strong>One mixer on every screen</strong><span role="status">{status}</span></div>
      </div>
      <div className="shared-studio-phone">
        <Smartphone size={17} aria-hidden="true" />
        <div><strong>Phone deck</strong><span>On the same Wi‑Fi, open <a href={phoneUrl || '/phone'}>{phoneUrl || 'this device’s phone view'}</a></span></div>
      </div>
      <p>For cassette recording, connect the phone’s wired audio output to the deck’s line input. Keep the phone awake and use a trusted local network.</p>
    </section>
  );
}
