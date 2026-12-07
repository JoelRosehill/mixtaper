import { isPhoneRoute } from './appRoute';

test('both the phone path and the existing shared link open the phone deck', () => {
  expect(isPhoneRoute({ pathname: '/phone', search: '' })).toBe(true);
  expect(isPhoneRoute({ pathname: '/phone/', search: '' })).toBe(true);
  expect(isPhoneRoute({ pathname: '/', search: '?phone=1' })).toBe(true);
  expect(isPhoneRoute({ pathname: '/', search: '' })).toBe(false);
  expect(isPhoneRoute({ pathname: '/', search: '?notphone=1' })).toBe(false);
});
