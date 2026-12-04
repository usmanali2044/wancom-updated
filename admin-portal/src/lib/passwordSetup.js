import axios from 'axios';

// A welcome link can be opened on a USB-connected phone. Only the portal's
// origin needs forwarding; the browser must not call its own localhost:3001.
export const passwordSetupClient = axios.create({ baseURL: '/api', timeout: 15000 });

export async function saveAppPassword(token, password, confirmPassword) {
  const { data } = await passwordSetupClient.post('/public/connections/password-setup', { token, password, confirmPassword });
  return data;
}
