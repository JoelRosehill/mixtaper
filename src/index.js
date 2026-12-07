import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import PhoneDeck from './components/PhoneDeck';
import { isPhoneRoute } from './utils/appRoute';

const root = ReactDOM.createRoot(document.getElementById('root'));
// Removing StrictMode prevents Wavesurfer fetch/decode abort errors during dev
root.render(isPhoneRoute(window.location) ? <PhoneDeck /> : <App />);
