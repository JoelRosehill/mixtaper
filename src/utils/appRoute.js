export const isPhoneRoute = location => location.pathname.replace(/\/+$/, '') === '/phone'
  || new URLSearchParams(location.search).get('phone') === '1';
